/**
 * A stand-in for Resend. It checks requests and remembers idempotency keys the way the
 * documentation says, and "sends" by keeping a list. Nothing leaves this computer.
 *
 *   https://resend.com/docs/api-reference/emails/send-email
 *   https://resend.com/docs/dashboard/emails/idempotency-keys
 *   https://resend.com/docs/api-reference/errors
 */
import type { Fetcher } from '../src/http';
import type { MailPayload } from '../src/mail';

export type Misbehavior =
  /** Sends the email, then the connection drops before the answer arrives. */
  | 'sent_but_no_answer'
  /** The connection drops and nothing was sent. */
  | 'not_sent_no_answer'
  | 'too_many_requests'
  | 'server_error'
  | 'domain_not_verified';

const KEY_LIFE_MS = 24 * 3_600_000;

export class FakeResend {
  /** Every email that really went out. */
  readonly sent: (MailPayload & { key: string })[] = [];
  /** Every request, including the ones that sent nothing. */
  requests = 0;
  /** How to treat the next requests, first one first. */
  readonly next: Misbehavior[] = [];
  private readonly keys = new Map<string, { body: string; id: string; at: number }>();

  constructor(
    private readonly apiKey: string,
    private readonly now: () => number,
  ) {}

  readonly fetch: Fetcher = async (input, init = {}) => {
    if (input !== 'https://api.resend.com/emails' || init.method !== 'POST') throw new Error(`Unexpected request in the demo: ${input}`);
    this.requests++;
    const refuse = (statusCode: number, name: string, message: string) => Response.json({ statusCode, name, message }, { status: statusCode });
    const headers = new Headers(init.headers);
    if (headers.get('Authorization') !== `Bearer ${this.apiKey}`) return refuse(401, 'validation_error', 'API key is invalid');
    const behavior = this.next.shift();
    if (behavior === 'not_sent_no_answer') throw new Error('connection lost');
    if (behavior === 'too_many_requests') return refuse(429, 'rate_limit_exceeded', 'Too many requests.');
    if (behavior === 'server_error') return refuse(500, 'application_error', 'An unexpected error occurred.');
    if (behavior === 'domain_not_verified') return refuse(403, 'validation_error', 'The example.com domain is not verified.');

    const key = headers.get('Idempotency-Key') ?? '';
    if (key.length < 1 || key.length > 256) return refuse(400, 'invalid_idempotency_key', 'Idempotency keys must have between 1 and 256 characters.');
    const body = String(init.body);
    const known = this.keys.get(key);
    if (known && this.now() - known.at < KEY_LIFE_MS) {
      return known.body === body ? Response.json({ id: known.id }) : refuse(409, 'invalid_idempotent_request', 'Same idempotency key used with a different request payload.');
    }
    const mail = JSON.parse(body) as MailPayload;
    const missing = (['from', 'to', 'subject'] as const).filter((field) => !mail[field]?.length);
    if (missing.length) return refuse(422, 'missing_required_field', `Missing ${missing.join(', ')}`);

    const id = `00000000-0000-4000-8000-${String(this.sent.length + 1).padStart(12, '0')}`;
    this.keys.set(key, { body, id, at: this.now() });
    this.sent.push({ ...mail, key });
    if (behavior === 'sent_but_no_answer') throw new Error('connection lost');
    return Response.json({ id });
  };
}
