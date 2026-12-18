/**
 * A stand-in for Cloudflare Turnstile's server check. A token works once, unless the same
 * idempotency key comes back with it.
 * https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
 */
import type { Fetcher } from '../src/http';

export class FakeTurnstile {
  /** Turnstile can't be reached. */
  down = false;
  private readonly used = new Map<string, string>();
  private nextToken = 1;

  constructor(private readonly secret: string) {}

  /** What the widget puts into the form of a visitor who passed. */
  token = (): string => `pass.${this.nextToken++}`;

  readonly fetch: Fetcher = async (_, init = {}) => {
    if (this.down) throw new Error('connection lost');
    const { secret, response, idempotency_key: key } = JSON.parse(String(init.body)) as Record<string, string>;
    const no = (code: string) => Response.json({ success: false, 'error-codes': [code] });
    if (secret !== this.secret) return no('invalid-input-secret');
    if (!response) return no('missing-input-response');
    if (!response.startsWith('pass.')) return no('invalid-input-response');
    if (this.used.has(response) && this.used.get(response) !== key) return no('timeout-or-duplicate');
    this.used.set(response, key ?? '');
    return Response.json({ success: true, challenge_ts: new Date().toISOString(), hostname: 'www.example.com', 'error-codes': [], action: '', cdata: '' });
  };
}
