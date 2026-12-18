/** Bindings, settings and secrets. Settings live in wrangler.jsonc, secrets are set with `wrangler secret put`. */
import type { LeadsObject } from './store/durable-object';

export interface Env {
  LEADS: DurableObjectNamespace<LeadsObject>;
  RATE_LIMITER?: RateLimit;

  /** Name, phone and the facts Claude may use. Checked in settings.ts. */
  BUSINESS?: unknown;
  TARGET_MINUTES?: string;
  /** Where this Worker answers, like https://leads.example.com. */
  PUBLIC_URL?: string;
  /** The address email goes out from. Used by this app only. */
  FROM_EMAIL?: string;
  /** The mailbox that gets the answers of your leads. */
  REPLY_TO?: string;
  /** Comma-separated Google accounts that may open the inbox. */
  STAFF_EMAILS?: string;
  /** Comma-separated addresses that get alerts and reminders. Empty: the same as STAFF_EMAILS. */
  ALERT_EMAILS?: string;
  /** Comma-separated addresses that website forms and lead services send their notifications from. */
  FORM_SENDERS?: string;
  TIME_ZONE?: string;
  CLAUDE_MODEL?: string;

  /** Secrets. */
  RESEND_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** 32 random bytes, base64url. Encrypts the short-lived sign-in cookie. */
  COOKIE_KEY?: string;
  /** Shared with gmail-webhook. Empty: no leads by email. */
  INTAKE_SIGNING_SECRET?: string;
}

export interface RateLimit {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}
