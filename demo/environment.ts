/** Run the real code on a laptop: SQLite in memory, a made-up heating company, no accounts and no keys. */
import { createHmac, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { randomToken } from '../src/crypto';
import type { Env } from '../src/env';
import type { Fetcher } from '../src/http';
import { everyMinute, handle, type World } from '../src/index';
import type { EmailEvent, EmailMessage } from '../src/intake/email-intake';
import { LeadStore, type Sql, type Store } from '../src/store/store';
import { createSession } from '../src/web/sign-in';
import business from './business.json';
import { FakeClaude } from './fake-claude';
import { FakeResend } from './fake-resend';
import { FakeTurnstile } from './fake-turnstile';

export const STAFF = 'office@example.com';
export const FROM = 'leads@mail.example.com';
export const MAILBOX = 'hello@example.com';

/** Node's SQLite behind the small interface the store needs. */
function nodeSql(): Sql {
  const db = new DatabaseSync(':memory:');
  return {
    exec(query, ...values) {
      if (/^\s*CREATE TABLE/.test(query)) {
        db.exec(query);
        return { toArray: () => [] };
      }
      const rows = db.prepare(query).all(...values) as Record<string, any>[];
      return { toArray: () => rows };
    },
  };
}

/** In production these calls cross into a Durable Object, so here they return promises too. */
export function memoryStore(): Store {
  const store = new LeadStore(nodeSql());
  return new Proxy({} as Store, {
    get: (_, method: keyof LeadStore) => (method in store ? async (...args: unknown[]) => (store[method] as (...a: unknown[]) => unknown)(...args) : undefined),
  });
}

export class Demo {
  readonly store = memoryStore();
  readonly claude = new FakeClaude();
  readonly resend: FakeResend;
  readonly turnstile: FakeTurnstile;
  readonly env: Env;
  /** Extra answers for other addresses, such as Google in the tests. */
  elsewhere: Fetcher = async (input) => {
    throw new Error(`Unexpected request in the demo: ${input}`);
  };
  now: () => number;
  private readonly intakeKey = randomBytes(32);
  private work: Promise<unknown>[] = [];
  private nextEmail = 1;

  constructor(
    readonly origin = 'https://leads.example.com',
    options: { now?: () => number; env?: Partial<Env> } = {},
  ) {
    this.now = options.now ?? Date.now;
    this.env = {
      LEADS: {} as Env['LEADS'],
      BUSINESS: business,
      TARGET_MINUTES: '15',
      PUBLIC_URL: origin,
      FROM_EMAIL: FROM,
      REPLY_TO: MAILBOX,
      STAFF_EMAILS: STAFF,
      FORM_SENDERS: 'forms@website.example',
      TIME_ZONE: 'America/Chicago',
      RESEND_API_KEY: randomToken(),
      ANTHROPIC_API_KEY: 'not-used',
      TURNSTILE_SECRET_KEY: randomToken(),
      GOOGLE_CLIENT_ID: 'not-used',
      GOOGLE_CLIENT_SECRET: 'not-used',
      COOKIE_KEY: randomToken(),
      INTAKE_SIGNING_SECRET: `whsec_${this.intakeKey.toString('base64')}`,
      ...options.env,
    };
    this.resend = new FakeResend(this.env.RESEND_API_KEY!, () => this.now());
    this.turnstile = new FakeTurnstile(this.env.TURNSTILE_SECRET_KEY!);
  }

  private readonly fetcher: Fetcher = async (input, init) => {
    if (input.startsWith('https://api.resend.com/')) return this.resend.fetch(input, init);
    if (input.startsWith('https://api.anthropic.com/')) return this.claude.fetch(input, init);
    if (input === 'https://challenges.cloudflare.com/turnstile/v0/siteverify') return this.turnstile.fetch(input, init);
    return this.elsewhere(input, init);
  };
  private readonly world: World = { store: this.store, fetcher: this.fetcher, now: () => this.now() };

  /** One request to the Worker. */
  request(request: Request): Promise<Response> {
    return handle(request, this.env, { waitUntil: (work: Promise<unknown>) => void this.work.push(work) }, this.world);
  }

  /** Wait for everything that goes on after a request was answered. */
  async settled(): Promise<void> {
    while (this.work.length) await this.work.shift();
  }

  /** The job Cloudflare starts every minute. */
  minute = (): Promise<void> => everyMinute(this.env, this.world);

  /** Someone fills in the form on the website. A visitor who passed the check has a token. */
  submitForm(fields: Record<string, string>): Promise<Response> {
    return this.request(new Request(`${this.origin}/lead`, { method: 'POST', body: new URLSearchParams({ 'cf-turnstile-response': this.turnstile.token(), ...fields }) }));
  }

  /** An email as gmail-webhook would deliver it, signed with Node's crypto and not with our own code. */
  async deliverEmail(message: Partial<EmailMessage> & { id?: string }, options: { secret?: Buffer } = {}): Promise<Response> {
    const id = `em_${message.id ?? `demo-${this.nextEmail++}`}`;
    const event: EmailEvent = {
      version: '1.0',
      type: 'email.received',
      id,
      route: 'leads',
      mailbox: MAILBOX,
      message: {
        id,
        threadId: id,
        internetMessageId: `<${id}@mail.example>`,
        from: null,
        replyTo: [],
        to: [{ name: '', address: MAILBOX }],
        cc: [],
        subject: '',
        receivedAt: new Date(this.now()).toISOString(),
        sentAt: null,
        text: '',
        htmlText: null,
        attachments: [],
        authentication: { checkedBy: 'mx.google.com', senderVerified: true, spf: null, dkim: [], dmarc: null },
        ...message,
      },
      warnings: [],
    };
    const body = JSON.stringify(event);
    const timestamp = Math.floor(this.now() / 1000);
    const signature = createHmac('sha256', options.secret ?? this.intakeKey).update(`${id}.${timestamp}.${body}`).digest('base64');
    return this.request(
      new Request(`${this.origin}/email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'webhook-id': id, 'webhook-timestamp': String(timestamp), 'webhook-signature': `v1,${signature}` },
        body,
      }),
    );
  }

  signIn = (): Promise<string> => createSession(this.store, STAFF, this.now());
}
