/**
 * Leads by email: `POST /email`, sent by gmail-webhook or anything else that follows its
 * contract (https://github.com/falconsg/gmail-webhook). This app never sees the mailbox.
 */
import type { Leads } from '../leads';
import type { Settings } from '../settings';
import type { NewLead, Note, Store } from '../store/store';
import { clean, isAddress, oneLine } from '../text';
import { type EmailAddress, type EmailMessage, IntakeError, readEmailEvent } from './email-intake';

const MAX_MESSAGE = 10_000;
/** Addresses that nobody reads. The customer is somewhere else in the message. */
const NOBODY = /^(no-?_?reply|do-?_?not-?_?reply|notifications?|mailer-daemon|postmaster)([+.-]|@)/i;

export interface EmailContext {
  settings: Settings;
  leads: Leads;
  store: Store;
  now: () => number;
  later: (work: Promise<void>) => void;
}

export async function handleEmail(request: Request, { settings, leads, store, now, later }: EmailContext): Promise<Response> {
  if (!settings.intakeSecret) return new Response('Leads by email are switched off', { status: 404 });
  try {
    const event = await readEmailEvent(request, settings.intakeSecret, now());
    const { message } = event;
    if (message.from?.address.toLowerCase() === settings.fromEmail) {
      // Our own alert, if the watched mailbox is also a staff mailbox. Taking it as a lead would raise another alert, for ever.
      await store.addActivity('email', 'ignored a message from our own sending address', now());
      return new Response(null, { status: 200 });
    }
    const { added, work } = await leads.receive({ event: `email:${event.id}`, ...readLead(message, event.warnings, settings, now(), event.mailbox) });
    if (added.isNew) later(work());
    return new Response(null, { status: added.isNew ? 204 : 200 });
  } catch (error) {
    if (error instanceof IntakeError) return new Response(error.message, { status: error.status });
    throw error; // a 500 answer: it will be sent again
  }
}

export function readLead(message: EmailMessage, warnings: string[], settings: Settings, now: number, mailbox: string): Omit<NewLead, 'event' | 'now' | 'alert'> {
  // Some senders put everything in the HTML and leave the plain text nearly empty.
  const [plain, html] = [message.text.trim(), (message.htmlText ?? '').trim()];
  const full = plain.length * 2 < html.length ? html : plain;
  const customer = findCustomer(message, full.slice(0, MAX_MESSAGE), settings, mailbox);
  const body = clean(full, MAX_MESSAGE);

  const notes: Note[] = [];
  if (!message.authentication.senderVerified) notes.push('sender_unverified');
  // Anyone can put someone else's address in Reply-To. Expected from a form or a colleague, worth knowing from anyone else.
  const sender = message.from?.address.toLowerCase();
  if (sender && customer && customer.address.toLowerCase() !== sender && ![...settings.formSenders, ...settings.staffEmails].includes(sender)) notes.push(`sent_by:${oneLine(sender, 254)}`);
  if (full.length > MAX_MESSAGE || warnings.some((w) => w.endsWith('text_truncated'))) notes.push('shortened');
  const files = message.attachments.filter((a) => !a.inline).length;
  if (files) notes.push(`files:${files}`);

  const { internetMessageId } = message;
  const receivedAt = Date.parse(message.receivedAt);
  return {
    source: 'email',
    name: (customer && oneLine(customer.name, 100)) || null,
    email: customer?.address.toLowerCase() ?? null,
    phone: null, // Claude looks for it
    subject: oneLine(message.subject, 200),
    body: body || '(The email had no text.)',
    messageId: internetMessageId && /^<[\x21-\x3b\x3d\x3f-\x7e]{1,250}>$/.test(internetMessageId) ? internetMessageId : null,
    notes,
    receivedAt: Number.isFinite(receivedAt) ? receivedAt : now,
    trapped: false,
  };
}

/**
 * Who to answer. Someone who writes directly is the sender. A website form or a lead
 * service puts the customer in Reply-To, or only in the text. Getting this wrong would
 * merge all customers of one form into one lead, so those senders are never the customer.
 */
function findCustomer(message: EmailMessage, text: string, settings: Settings, mailbox: string): EmailAddress | null {
  const relays = [...settings.formSenders, ...settings.staffEmails, settings.replyTo, mailbox.toLowerCase()];
  const usable = (a: EmailAddress | null | undefined): a is EmailAddress =>
    Boolean(a && isAddress(a.address) && !relays.includes(a.address.toLowerCase()) && a.address.toLowerCase() !== settings.fromEmail && !NOBODY.test(a.address));
  const direct = [...message.replyTo, message.from].find(usable);
  if (direct) return direct;
  // The sender's own support address in the footer is not the customer. A colleague may share the customer's mail provider, so there it could be.
  const sender = message.from?.address.toLowerCase() ?? '';
  const isSenders = (address: string) => !settings.staffEmails.includes(sender) && sameCompany(domainOf(sender), domainOf(address));
  const inText = (text.match(/[a-z0-9._%+'-]{1,64}@[a-z0-9.-]{1,180}\.[a-z]{2,24}/gi) ?? []).map((address) => ({ name: '', address })).find((a) => usable(a) && !isSenders(a.address));
  return inText ?? null;
}

const domainOf = (address: string): string => address.toLowerCase().split('@').at(-1)!;
/** mail.example.com and example.com */
const sameCompany = (a: string, b: string): boolean => a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
