/**
 * Leads from a form on the business's website: `POST /lead`, sent by the plain HTML
 * form in website/contact-form.html. No scripts of ours run on the website.
 */
import { sha256Hex } from '../crypto';
import type { RateLimit } from '../env';
import type { Fetcher } from '../http';
import type { Leads } from '../leads';
import type { Settings } from '../settings';
import type { Note, Store } from '../store/store';
import { clean, isAddress, oneLine, phoneKey } from '../text';
import { redirect } from '../web/cookies';
import { messagePage } from '../web/html';

const MAX_FORM_BYTES = 64 * 1024;
const MAX_MESSAGE = 5000;
/** A field people can't see. Programs that fill in everything give themselves away. */
const TRAP = 'company_website';

export interface FormContext {
  settings: Settings;
  leads: Leads;
  store: Store;
  fetcher: Fetcher;
  now: () => number;
  limiter?: RateLimit;
  /** Go on after the visitor has an answer. */
  later: (work: Promise<void>) => void;
}

export async function handleForm(request: Request, context: FormContext): Promise<Response> {
  const { settings, leads, store, limiter, now, later } = context;
  const callUs = settings.business.phone ? ` You can also call ${settings.business.phone}.` : '';
  const sorry = (title: string, message: string, status: number) => messagePage(title, `${message}${callUs}`, status);

  const visitor = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  if (limiter && !(await limiter.limit({ key: `form:${visitor}` })).success) {
    return sorry('Please wait a minute', 'Too many messages came from your connection. Go back and send it again in a minute.', 429);
  }
  const form = await readForm(request);
  if (!form) return sorry('That did not work', 'Your message was too long or could not be read. Go back and try again.', 400);
  const field = (name: string) => {
    const value = form.get(name);
    return typeof value === 'string' ? value : '';
  };

  const token = field('cf-turnstile-response');
  const event = `form:${await sha256Hex(token)}`;
  const thanks = redirect('/thanks');
  // A double click sends the same form twice. The second one is already here.
  if (token && (await store.leadOf(event)) !== null) return thanks;

  const name = oneLine(field('name'), 100);
  const email = oneLine(field('email'), 254);
  const phone = oneLine(field('phone'), 40);
  const body = clean(field('message'), MAX_MESSAGE);
  if (!body) return sorry('Something is missing', 'Go back and write a few words about what you need.', 400);
  if (email ? !isAddress(email) : !phoneKey(phone)) return sorry('Something is missing', 'Go back and check your email address, so we can answer you.', 400);

  const verdict = await checkVisitor(token, visitor, event, context);
  if (verdict === 'refused') return sorry('Please try again', 'We could not confirm that you are a person. Go back, wait for the check in the form to finish, and send it again.', 403);

  const notes: Note[] = [];
  if (verdict === 'unavailable') notes.push('not_checked');
  if (field('message').length > MAX_MESSAGE) notes.push('shortened');
  const { work } = await leads.receive({
    source: 'form',
    event,
    name: name || null,
    email: email.toLowerCase() || null,
    phone: phone || null,
    subject: '',
    body,
    messageId: null,
    notes,
    receivedAt: now(),
    trapped: field(TRAP).trim() !== '',
  });
  later(work());
  return thanks;
}

async function readForm(request: Request): Promise<FormData | null> {
  const type = request.headers.get('Content-Type') ?? '';
  if (!/^(application\/x-www-form-urlencoded|multipart\/form-data)\b/i.test(type) || !request.body) return null;
  const bytes = new Uint8Array(MAX_FORM_BYTES);
  const reader = request.body.getReader();
  let size = 0;
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    if (size + next.value.byteLength > MAX_FORM_BYTES) {
      await reader.cancel();
      return null;
    }
    bytes.set(next.value, size);
    size += next.value.byteLength;
  }
  return new Response(bytes.subarray(0, size), { headers: { 'Content-Type': type } }).formData().catch(() => null);
}

/** The visitor's fault: no token, a made-up one, or one that is used or older than five minutes. */
const VISITOR_ERRORS = ['missing-input-response', 'invalid-input-response', 'timeout-or-duplicate', 'bad-request'];

/**
 * Ask Cloudflare Turnstile about the visitor. If Turnstile itself is down or set up wrong,
 * the lead is taken and marked: a lost customer costs more than a piece of spam.
 * https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
 */
async function checkVisitor(token: string, visitor: string, event: string, { settings, fetcher }: FormContext): Promise<'ok' | 'refused' | 'unavailable'> {
  if (!token || token.length > 2048) return 'refused';
  let result: { success?: boolean; 'error-codes'?: string[] };
  try {
    const response = await fetcher('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        secret: settings.turnstileKey,
        response: token,
        // Made from the token, so a double click counts as one check and not as a used token.
        idempotency_key: event.replace(/^form:(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, '$1-$2-4$3-a$4-$5'),
        ...(visitor === 'unknown' ? {} : { remoteip: visitor }),
      }),
      redirect: 'manual',
      signal: AbortSignal.timeout(5_000),
    });
    result = await response.json();
  } catch {
    return 'unavailable';
  }
  if (result.success === true) return 'ok';
  const errors = result['error-codes'] ?? [];
  if (errors.some((code) => VISITOR_ERRORS.includes(code))) return 'refused';
  console.error(JSON.stringify({ event: 'turnstile_unavailable', errors: errors.slice(0, 5) }));
  return 'unavailable';
}
