/**
 * Routes for the inbox. Every request needs a session whose email is on the staff list
 * right now. Every change also needs the session's form token and must come from this site.
 */
import { sameSecret, sha256 } from '../crypto';
import type { Leads, ReplyOutcome } from '../leads';
import type { Settings } from '../settings';
import type { Message, Store } from '../store/store';
import { readCookie, redirect } from './cookies';
import { htmlResponse, messagePage } from './html';
import { leadPage, listPage } from './inbox-pages';
import { isStaff, SESSION_COOKIE } from './sign-in';

const MAX_FORM_BYTES = 65_536;
const REPORT_MS = 30 * 24 * 3_600_000;

const REPLY: Record<Exclude<ReplyOutcome, 'sent' | 'sending' | 'refused'>, string> = {
  empty: 'Write something first.',
  too_long: 'That is too long. The limit is 5,000 characters.',
  address: 'Nothing was sent. Check the email address.',
  changed: 'Nothing was sent just now. Something new came in, or this reply was already sent. Look at the messages below first.',
  closed: 'Nothing was sent. Someone marked this as not a lead.',
  unsettled: 'Nothing new was sent, because an earlier reply is still on its way or unclear.',
  gone: 'This lead does not exist.',
};
const MESSAGES: Record<string, string> = {
  sent: 'Sent.',
  sending: 'Resend did not confirm the reply. It is tried again every few minutes, and it cannot go out twice.',
  refused: 'Resend refused the reply, so nothing was sent.',
  phone: 'Marked as answered by phone.',
  set_aside: 'Marked as not a lead.',
  reopen: 'Back in the list of waiting leads.',
  changed: 'Nothing was changed. Something new came in, so look at the messages below first.',
};

interface Session {
  idHash: string;
  email: string;
  csrf: string;
}

export interface InboxContext {
  settings: Settings;
  store: Store;
  leads: Leads;
  now: () => number;
}

async function currentSession(request: Request, { settings, store, now }: InboxContext): Promise<Session | null> {
  const id = readCookie(request, SESSION_COOKIE);
  if (!id) return null;
  const idHash = await sha256(id);
  const session = await store.session(idHash, now());
  return session && isStaff(session.email, settings) ? { ...session, idHash } : null;
}

async function checkedForm(request: Request, session: Session, settings: Settings): Promise<URLSearchParams | null> {
  if (request.headers.get('Origin') !== settings.publicUrl) return null;
  if (!(Number(request.headers.get('Content-Length') ?? Number.NaN) <= MAX_FORM_BYTES)) return null;
  const form = new URLSearchParams(await request.text());
  return (await sameSecret(form.get('csrf') ?? '', session.csrf)) ? form : null;
}

export async function handleInbox(request: Request, context: InboxContext): Promise<Response> {
  const { settings, store, leads, now } = context;
  const url = new URL(request.url);
  const match = /^\/inbox\/(\d{1,15})(?:\/(reply|settle|state))?$/.exec(url.pathname);
  const id = Number(match?.[1]);
  const action = match?.[2];
  const session = await currentSession(request, context);
  if (!session) {
    if (request.method === 'GET') return redirect(match ? `/login?lead=${id}` : '/login');
    // Browsers silently refuse to follow a form to Google's sign-in page, so say what happened.
    return messagePage('You were signed out', 'Nothing was sent or changed. Sign in and try again.', 403, { href: '/login', label: 'Sign in' });
  }
  const m = url.searchParams.get('m') ?? '';
  const message = Object.hasOwn(MESSAGES, m) ? MESSAGES[m] : undefined;

  if (request.method === 'GET') {
    if (url.pathname === '/inbox') return showList(context, session, message);
    if (match && !action) return showLead(context, session, id, { message });
    return redirect('/inbox');
  }
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  const form = await checkedForm(request, session, settings);
  if (!form) {
    return messagePage('Please try again', 'This form has expired. Nothing was sent or changed.', 403, { href: '/inbox', label: 'Back to the inbox' });
  }
  if (url.pathname === '/logout') {
    await store.endSession(session.idHash);
    return messagePage('Signed out', 'You are signed out of the inbox.', 200, { href: '/login', label: 'Sign in' });
  }
  const lead = action ? await store.lead(id) : null;
  if (!lead) return redirect('/inbox');

  if (action === 'reply') {
    const [to, body] = [form.get('to') ?? '', form.get('body') ?? ''];
    const subject = subjectFor(await store.messages(id), settings);
    const outcome = await leads.sendReply({ lead: id, seen: Number(form.get('seen')), to, subject, body, who: session.email });
    if (outcome === 'sent' || outcome === 'sending' || outcome === 'refused') return redirect(`/inbox/${id}?m=${outcome}`);
    return showLead(context, session, id, { message: REPLY[outcome], draft: body, to }); // keep what they wrote
  }
  if (action === 'settle') {
    const sent = form.get('sent');
    if ((sent === 'yes' || sent === 'no') && (await store.settleReply(id, Number(form.get('message')), sent === 'yes'))) {
      await store.addActivity(session.email, `settled an unclear reply to lead ${id}: ${sent === 'yes' ? 'sent' : 'not sent'}`, now());
    }
    return redirect(`/inbox/${id}`);
  }
  const what = form.get('do');
  const done = what === 'reopen' ? await store.reopen(id, now()) : what === 'phone' || what === 'set_aside' ? await store.stopClock(id, what, Number(form.get('seen')), now()) : false;
  if (!done) return redirect(`/inbox/${id}${what === 'reopen' ? '' : '?m=changed'}`);
  const log = { phone: 'answered lead by phone:', set_aside: 'marked as not a lead:', reopen: 'reopened lead' }[what as 'phone' | 'set_aside' | 'reopen'];
  await store.addActivity(session.email, `${log} ${id}`, now());
  return redirect(what === 'reopen' ? `/inbox/${id}?m=reopen` : `/inbox?m=${what}`);
}

/** Keep the subject of an email. A website form has none. */
function subjectFor(messages: Message[], settings: Settings): string {
  const theirs = messages.findLast((m) => m.direction === 'in' && m.subject)?.subject.replace(/^(re:\s*)+/i, '');
  return theirs ? `Re: ${theirs}` : `Your message to ${settings.business.name}`;
}

async function showList({ settings, store, now }: InboxContext, session: Session, message?: string): Promise<Response> {
  const at = now();
  const [waiting, answered, setAside, trapped, times, trouble, activity] = await Promise.all([
    store.leads('waiting', 200),
    store.leads('answered', 30),
    store.leads('set_aside', 10),
    store.leads('trapped', 10),
    store.responseTimes(at - REPORT_MS, settings.targetMs, at),
    store.alertTrouble(at),
    store.activity(30),
  ]);
  return htmlResponse(listPage({ settings, email: session.email, csrf: session.csrf, now: at, waiting, answered, setAside, trapped, times, trouble, activity, message }));
}

async function showLead({ settings, store, now }: InboxContext, session: Session, id: number, options: { message?: string; draft?: string; to?: string }): Promise<Response> {
  const [lead, messages] = await Promise.all([store.lead(id), store.messages(id)]);
  if (!lead) return redirect('/inbox');
  // A refused reply goes back into the box, so nobody has to write it again.
  const last = messages.at(-1);
  const refused = last?.state === 'refused' ? last : null;
  const draft = options.draft ?? refused?.body ?? lead.reply ?? '';
  return htmlResponse(
    leadPage({
      settings,
      csrf: session.csrf,
      now: now(),
      lead,
      messages,
      draft,
      isClaudes: options.draft === undefined && !refused && lead.reply !== null,
      to: options.to ?? refused?.sentTo ?? lead.email ?? '',
      message: options.message,
      keepPage: options.draft !== undefined,
    }),
  );
}
