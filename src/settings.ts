/** Turn the Worker's settings into checked values, and name the ones that are missing or wrong. */
import { z } from 'zod';
import type { Env } from './env';
import { isAddress } from './text';

export const DEFAULT_MODEL = 'claude-opus-5-5';

const Business = z.object({
  name: z.string().trim().min(1).max(80),
  phone: z.string().trim().max(40),
  facts: z.array(z.string().trim().min(1).max(500)).min(1).max(100),
});
export type Business = z.infer<typeof Business>;

export interface Settings {
  business: Business;
  targetMs: number;
  /** Without a slash at the end. */
  publicUrl: string;
  fromEmail: string;
  replyTo: string;
  staffEmails: string[];
  alertEmails: string[];
  formSenders: string[];
  timeZone: string;
  model: string;
  resendKey: string;
  anthropicKey: string;
  turnstileKey: string;
  /** Null when leads by email are off. */
  intakeSecret: string | null;
}

const addresses = (value: string): string[] =>
  value
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);

/** As browsers write it, because forms are checked against it. */
const origin = (url: string): string => (url ? new URL(url).origin : '');

function isTimeZone(value: string): boolean {
  try {
    return Boolean(new Intl.DateTimeFormat('en-US', { timeZone: value }));
  } catch {
    return false;
  }
}

export function readSettings(env: Env): { settings: Settings; problems: string[] } {
  const problems: string[] = [];
  const read = (name: keyof Env, isValid: (value: string) => boolean, optional = false): string => {
    const value = String(env[name] ?? '').trim();
    if (value ? isValid(value) : optional) return value;
    problems.push(name);
    return '';
  };
  const list = (name: keyof Env, optional = false) => addresses(read(name, (v) => addresses(v).every(isAddress), optional));
  const secret = (value: string) => !/\s/.test(value); // catches a pasted command

  const business = Business.safeParse(env.BUSINESS);
  if (!business.success) problems.push(`BUSINESS (${[...new Set(business.error.issues.map((issue) => String(issue.path[0] ?? 'all of it')))].join(', ')})`);

  const staffEmails = list('STAFF_EMAILS');
  const alertEmails = list('ALERT_EMAILS', true);
  const settings: Settings = {
    business: business.data ?? { name: '', phone: '', facts: [] },
    targetMs: Number(read('TARGET_MINUTES', (v) => /^\d{1,4}$/.test(v) && Number(v) >= 1 && Number(v) <= 1440, true) || 15) * 60_000,
    publicUrl: origin(read('PUBLIC_URL', (v) => URL.canParse(v) && (/^https:\/\/[^\s/?#@]+\/?$/i.test(v) || /^http:\/\/localhost(:\d+)?\/?$/.test(v)))),
    fromEmail: read('FROM_EMAIL', isAddress).toLowerCase(),
    replyTo: read('REPLY_TO', isAddress).toLowerCase(),
    staffEmails,
    alertEmails: alertEmails.length ? alertEmails : staffEmails,
    formSenders: list('FORM_SENDERS', true),
    timeZone: read('TIME_ZONE', isTimeZone),
    model: read('CLAUDE_MODEL', (v) => /^[\w.-]+$/.test(v), true) || DEFAULT_MODEL,
    resendKey: read('RESEND_API_KEY', secret),
    anthropicKey: read('ANTHROPIC_API_KEY', secret),
    turnstileKey: read('TURNSTILE_SECRET_KEY', secret),
    intakeSecret: read('INTAKE_SIGNING_SECRET', (v) => /^whsec_[A-Za-z0-9+/]{32,}={0,2}$/.test(v), true) || null,
  };
  // Alerts must not come back in as leads, see intake/email.ts.
  if (settings.fromEmail && settings.fromEmail === settings.replyTo) problems.push('FROM_EMAIL (it must differ from REPLY_TO)');
  read('GOOGLE_CLIENT_ID', secret);
  read('GOOGLE_CLIENT_SECRET', secret);
  read('COOKIE_KEY', (v) => /^[\w-]{43}$/.test(v));
  return { settings, problems };
}
