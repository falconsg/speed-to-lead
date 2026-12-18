/**
 * The built Worker in Cloudflare's own runtime (workerd, through Miniflare), with a
 * real Durable Object. Only Resend, Turnstile, Claude and Google are replaced.
 *
 *   form and email -> alert -> draft -> staff sign in -> one reply -> reminder for the rest
 */
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';

const ORIGIN = 'https://leads.example.com';
const STAFF = 'office@example.com';
const INTAKE_KEY = randomBytes(32);
const business = JSON.parse(readFileSync('demo/business.json', 'utf8'));
const sent = new Map();
let mf;

async function outside(request) {
  const url = new URL(request.url);
  if (url.href === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'google' });
  if (url.href === 'https://openidconnect.googleapis.com/v1/userinfo') return Response.json({ email: STAFF, email_verified: true });
  if (url.href === 'https://challenges.cloudflare.com/turnstile/v0/siteverify') return Response.json({ success: true, 'error-codes': [] });
  if (url.href === 'https://api.resend.com/emails') {
    const key = request.headers.get('Idempotency-Key');
    assert.ok(key && !sent.has(key), 'every email has a key and is sent once');
    sent.set(key, await request.json());
    return Response.json({ id: `00000000-0000-4000-8000-${String(sent.size).padStart(12, '0')}` });
  }
  if (url.href === 'https://api.anthropic.com/v1/messages') {
    const { model } = await request.json();
    const notes = {
      name: 'Priya', phone: null, service: 'Furnace check', urgency: 'normal', summary: 'Wants a yearly check', probably_spam: false,
      questions: [{ question: 'What does it cost?', answered_by_facts: true }], reply: 'Hi Priya, a yearly furnace check costs $129.',
    };
    return Response.json({
      id: 'msg_1', type: 'message', role: 'assistant', model, content: [{ type: 'text', text: JSON.stringify(notes) }],
      stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 },
    });
  }
  return new Response('unexpected request in test', { status: 500 });
}

before(() => {
  assert.ok(readdirSync('dist').includes('index.js'), 'run npm run build:check first');
  mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      scriptPath: 'dist/index.js',
      compatibilityDate: '2026-12-01',
      durableObjects: { LEADS: { className: 'LeadsObject', useSQLite: true } },
      bindings: {
        BUSINESS: business,
        TARGET_MINUTES: '15',
        PUBLIC_URL: ORIGIN,
        FROM_EMAIL: 'leads@mail.example.com',
        REPLY_TO: 'hello@example.com',
        STAFF_EMAILS: STAFF,
        TIME_ZONE: 'America/Chicago',
        RESEND_API_KEY: 'r',
        ANTHROPIC_API_KEY: 'a',
        TURNSTILE_SECRET_KEY: 't',
        GOOGLE_CLIENT_ID: 'g',
        GOOGLE_CLIENT_SECRET: 'g',
        COOKIE_KEY: randomBytes(32).toString('base64url'),
        INTAKE_SIGNING_SECRET: `whsec_${INTAKE_KEY.toString('base64')}`,
      },
      outboundService: outside,
    }),
  );
});
after(() => mf.dispose());

const jar = new Map();
async function browse(path, form) {
  const response = await mf.dispatchFetch(ORIGIN + path, {
    redirect: 'manual',
    method: form ? 'POST' : 'GET',
    headers: {
      Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
      ...(form ? { Origin: ORIGIN, 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
    },
    ...(form ? { body: new URLSearchParams(form).toString() } : {}),
  });
  for (const cookie of response.headers.getSetCookie()) {
    const [name, value] = cookie.split(';')[0].split(/=(.*)/s);
    if (value) jar.set(name, value);
    else jar.delete(name);
  }
  return response;
}

/** An event as gmail-webhook sends it, signed with Node's crypto and not the Worker's own code. */
function email(id, receivedAt) {
  const body = JSON.stringify({
    version: '1.0', type: 'email.received', id, route: 'leads', mailbox: 'hello@example.com', warnings: [],
    message: {
      id, threadId: id, internetMessageId: `<${id}@mail.example>`, from: { name: 'Sam Sample', address: 'sam@home.example' }, replyTo: [], to: [], cc: [],
      subject: 'No heat', receivedAt, sentAt: null, text: 'Our heating stopped.', htmlText: null, attachments: [],
      authentication: { checkedBy: null, senderVerified: true, spf: null, dkim: [], dmarc: null },
    },
  });
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac('sha256', INTAKE_KEY).update(`${id}.${timestamp}.${body}`).digest('base64');
  return mf.dispatchFetch(`${ORIGIN}/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'webhook-id': id, 'webhook-timestamp': String(timestamp), 'webhook-signature': `v1,${signature}` },
    body,
  });
}

/** Work that goes on after a request was answered needs a moment. */
async function until(check) {
  for (let i = 0; i < 100; i++) {
    const result = await check();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('Timed out');
}
const subjects = () => [...sent.values()].map((mail) => mail.subject);

test('from two leads to one reply and one reminder', async () => {
  // One visitor presses Send twice, and one email is delivered twice.
  const lead = { name: 'Priya Sample', email: 'priya@home.example', phone: '', message: 'How much is a yearly check?', 'cf-turnstile-response': 'token-1' };
  for (const response of await Promise.all([browse('/lead', lead), browse('/lead', lead)])) assert.equal(response.headers.get('Location'), '/thanks');
  const halfAnHourAgo = new Date(Date.now() - 30 * 60_000).toISOString();
  for (const response of await Promise.all([email('em_1', halfAnHourAgo), email('em_1', halfAnHourAgo)])) assert.ok(response.ok);
  await until(() => sent.size === 2);
  assert.deepEqual(subjects().sort(), ['New lead: Priya Sample', 'New lead: Sam Sample']);

  // Staff open the link in the alert, sign in, and land on the lead.
  const link = /\/inbox\/\d+/.exec([...sent.values()].find((mail) => mail.subject.includes('Priya')).text)[0];
  const signIn = (await browse(link)).headers.get('Location');
  const state = new URL((await browse(signIn)).headers.get('Location')).searchParams.get('state');
  assert.equal((await browse(`/login/callback?code=c&state=${encodeURIComponent(state)}`)).headers.get('Location'), link);
  const page = await until(async () => {
    const html = await (await browse(link)).text();
    return html.includes('a yearly furnace check costs $129.</textarea>') && html;
  });

  // One person, two clicks, one email.
  const field = (name) => new RegExp(`name="${name}" value="([^"]+)"`).exec(page)[1];
  const reply = { csrf: field('csrf'), seen: field('seen'), to: field('to'), body: 'It costs $129.' };
  const answers = await Promise.all([browse(`${link}/reply`, reply), browse(`${link}/reply`, reply)]);
  assert.deepEqual(answers.map((r) => r.status).sort(), [200, 303]);
  assert.deepEqual([...sent.values()].filter((mail) => mail.to[0] === lead.email).map((mail) => mail.text), ['It costs $129.']);

  // The job that runs every minute reminds staff about the other lead, once.
  const worker = await mf.getWorker();
  await worker.scheduled({ cron: '* * * * *' });
  await worker.scheduled({ cron: '* * * * *' });
  assert.deepEqual(subjects().filter((subject) => subject.startsWith('Still no reply')), ['Still no reply: Sam Sample']);
  assert.match(await (await browse('/inbox')).text(), /1, 1 late/);
});
