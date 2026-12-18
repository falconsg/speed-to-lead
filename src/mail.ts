/**
 * Sending email with Resend.
 *
 * Every email has its own key. If Resend gets the same key again within 24 hours it
 * answers as before and sends nothing, so trying again after a lost connection is safe.
 * https://resend.com/docs/dashboard/emails/idempotency-keys
 */
import { type Fetcher, limitedJson } from './http';

/** Exactly what is sent to https://resend.com/docs/api-reference/emails/send-email */
export interface MailPayload {
  from: string;
  to: string[];
  reply_to?: string;
  subject: string;
  text: string;
  headers?: Record<string, string>;
}

export type MailResult =
  | { outcome: 'sent' }
  /** Resend said no. Nothing was sent, and trying again won't help. */
  | { outcome: 'refused'; reason: string }
  /** Try again with the same key. `maybeSent`: nobody can say whether it went out. */
  | { outcome: 'later'; reason: string; maybeSent: boolean };

/** `Name <address>`, without characters that mean something in a header. */
export const sender = (name: string, address: string): string => `${name.replace(/["<>()[\]\\,;:@\r\n]/g, ' ').replace(/\s+/g, ' ').trim()} <${address}>`;

export async function sendMail(key: string, payload: MailPayload, apiKey: string, fetcher: Fetcher): Promise<MailResult> {
  let response: Response;
  let body: { id?: unknown; name?: unknown; message?: unknown };
  try {
    response = await fetcher('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify(payload),
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });
    body = (await limitedJson(response).catch(() => null)) ?? {};
  } catch {
    return { outcome: 'later', reason: 'Resend did not answer', maybeSent: true };
  }
  if (response.ok && typeof body.id === 'string') return { outcome: 'sent' };
  const reason = `Resend answered ${response.status}${typeof body.message === 'string' ? `: ${body.message.slice(0, 200)}` : ''}`;
  if (response.status === 429) return { outcome: 'later', reason, maybeSent: false };
  // 409: the same key is being handled right now, or was used before.
  if (response.ok || response.status === 409 || response.status >= 500) return { outcome: 'later', reason, maybeSent: true };
  return { outcome: 'refused', reason };
}
