/** The inbox: a list of leads, and one page per lead. */
import type { Urgency } from '../draft';
import type { Settings } from '../settings';
import type { ActivityRow, Lead, Message, Note, ResponseTimes } from '../store/store';
import { duration } from '../text';
import { escapeHtml as e, page } from './html';

const URGENCY: Partial<Record<Urgency, string>> = { emergency: 'Emergency', soon: 'Soon' };

const NOTE: Record<Exclude<Note, `files:${number}` | `sent_by:${string}`>, string> = {
  sender_unverified: 'We could not confirm that this email really came from that address. For many small senders that is normal.',
  shortened: 'This message was shortened. The whole text is in your mailbox, if it came by email.',
  not_checked: 'The spam check of the website form was not available for this message.',
};
function note(n: Note): string {
  if (n.startsWith('sent_by:')) return `This email was sent by ${n.slice(8)}, which is not the address you would answer. If you do not know that sender, be careful.`;
  if (n.startsWith('files:')) return `It had ${n.slice(6)} attached file${n === 'files:1' ? '' : 's'}. Open the email in your mailbox to see ${n === 'files:1' ? 'it' : 'them'}.`;
  return NOTE[n as keyof typeof NOTE];
}

type Clock = (at: number) => string;
const clock =
  (timeZone: string): Clock =>
  (at) =>
    new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(at);

const notice = (message?: string) => (message ? `<div class="done" role="status"><p>${e(message)}</p></div>` : '');
const form = (action: string, csrf: string, fields: string, className = '') =>
  `<form method="post" action="${action}"${className ? ` class="${className}"` : ''}><input type="hidden" name="csrf" value="${e(csrf)}">${fields}</form>`;

const nameOf = (lead: Lead) => lead.name ?? lead.email ?? lead.phone ?? 'No name';

function tags(lead: Lead): string {
  const list: string[] = [];
  if (lead.spam) list.push('<span class="tag">Probably spam</span>');
  else if (lead.urgency && URGENCY[lead.urgency]) list.push(`<span class="tag ${lead.urgency}">${URGENCY[lead.urgency]}</span>`);
  if (lead.messages > 1) list.push(`<span class="tag">${lead.messages} messages</span>`);
  return list.join('');
}

/** The timer. /timer.js keeps it moving. */
function timer(askedAt: number, now: number, target: number, big = false): string {
  const left = askedAt + target - now;
  const state = left < 0 ? ' late' : left < target / 3 ? ' close' : '';
  const width = Math.min(100, Math.max(0, 100 - (left / target) * 100)).toFixed(1);
  return `<span class="timer${big ? ' big' : ''}${state}" data-asked="${askedAt}"><b>${duration(Math.abs(left))}</b> <span>${left < 0 ? 'over the target' : 'left to reply'}</span><em><i style="width:${width}%"></i></em></span>`;
}

function times({ waits, byPhone, waiting, late }: ResponseTimes, target: number): string {
  const middle = waits.length ? (waits[(waits.length - 1) >> 1] + waits[waits.length >> 1]) / 2 : null;
  const within = waits.filter((ms) => ms <= target).length;
  const figure = (value: string, label: string, isLate = false) => `<div><b${isLate ? ' class="late"' : ''}>${value}</b><span class="soft small">${label}</span></div>`;
  const detail = waits.length
    ? `${waits.length} answered in the last 30 days, ${byPhone} of them by phone. The slowest took ${duration(waits.at(-1)!)}. Leads that still wait are not in these times.`
    : 'Your reply times show up here after the first answer.';
  return `<div class="card figures">
${figure(middle === null ? '-' : duration(middle), 'typical reply')}
${figure(waits.length ? `${Math.floor((within / waits.length) * 100)}%` : '-', `within ${duration(target)}`)}
${figure(`${waiting}${late ? `, ${late} late` : ''}`, 'waiting now', late > 0)}
</div><p class="soft small">${detail}</p>`;
}

export interface ListView {
  settings: Settings;
  email: string;
  csrf: string;
  now: number;
  waiting: Lead[];
  answered: Lead[];
  setAside: Lead[];
  trapped: Lead[];
  times: ResponseTimes;
  trouble: { count: number; error: string | null };
  activity: ActivityRow[];
  message?: string;
}

export function listPage(view: ListView): string {
  const { settings, now } = view;
  const time = clock(settings.timeZone);
  const row = (lead: Lead) => {
    const line = lead.summary ?? (lead.draftState === 'due' ? 'Claude is reading this one.' : [lead.email, lead.phone].filter(Boolean).join(', '));
    const right = lead.askedAt === null ? `<div class="when">${time(lead.updated)}</div>` : `<div>${timer(lead.askedAt, now, settings.targetMs)}</div>`;
    return `<a href="/inbox/${lead.id}"><div><span class="row"><span class="who">${e(nameOf(lead))}</span>${tags(lead)}</span><p class="soft">${e(line)}</p></div>${right}</a>`;
  };
  const section = (title: string, leads: Lead[], empty?: string) =>
    leads.length ? `<h2>${title}</h2><div class="card rows">${leads.map(row).join('')}</div>` : empty ? `<h2>${title}</h2><div class="card"><p>${empty}</p></div>` : '';
  const { count, error } = view.trouble;
  const trouble = count
    ? `<div class="note bad" role="alert"><p><strong>${count === 1 ? 'An alert email' : `${count} alert emails`} to staff did not go out in the last 24 hours.</strong> Watch this page until it is fixed.${error ? ` ${e(error)}` : ''}</p></div>`
    : '';
  const more = view.times.waiting - view.waiting.length;
  const log = view.activity.map((a) => `<p class="small"><span class="soft">${time(a.at)}</span> ${e(a.who)}: ${e(a.action)}</p>`).join('');
  return page(
    `${view.waiting.length ? `(${view.waiting.length}) ` : ''}Leads`,
    `<div class="top"><div><h1>${e(settings.business.name)} leads</h1><p class="soft small">Signed in as ${e(view.email)}</p></div>
${form('/logout', view.csrf, '<button>Sign out</button>')}</div>
${notice(view.message)}${trouble}
${times(view.times, settings.targetMs)}
${section('Waiting for a reply', view.waiting, 'Nobody is waiting. New leads show up here.')}${more > 0 ? `<p class="soft small">${more} more are waiting. These have waited longest.</p>` : ''}
${section('Answered', view.answered)}
${section('Not a lead', view.setAside)}
${section('Caught in the spam trap', view.trapped)}
${log ? `<details><summary>Activity</summary><div class="card log">${log}</div></details>` : ''}`,
    { refresh: '/inbox', timers: { now, target: settings.targetMs } },
  );
}

export interface LeadView {
  settings: Settings;
  csrf: string;
  now: number;
  lead: Lead;
  messages: Message[];
  /** What the answer box starts with. */
  draft: string;
  isClaudes: boolean;
  to: string;
  message?: string;
  /** True when the page gives back what someone typed, so it must not load again by itself. */
  keepPage: boolean;
}

function bubble(m: Message, time: Clock, settle: (id: number) => string): string {
  const subject = m.subject && m.direction === 'in' ? `<strong>${e(m.subject)}</strong>` : '';
  const text = `<div class="bubble">${subject}${e(m.body)}</div>`;
  if (m.direction === 'in') return `<li>${text}<p class="meta">${time(m.at)}</p>${m.notes.map((n) => `<p class="meta">${e(note(n))}</p>`).join('')}</li>`;
  const sent = `by ${e(m.who ?? '')} to ${e(m.sentTo ?? '')}, ${time(m.at)}`;
  const [line, isBad] = {
    sent: [`Sent ${sent}`, false],
    sending: [`Not confirmed yet. It is tried again every few minutes and cannot go out twice. Written ${sent}${m.error ? `. ${e(m.error)}` : ''}`, true],
    refused: [`Not sent. ${e(m.error ?? '')}`, true],
    unknown: [`This may or may not have been sent. ${e(m.error ?? '')}`, true],
  }[m.state ?? 'sent'] as [string, boolean];
  return `<li class="out">${text}<p class="meta${isBad ? ' bad' : ''}">${line}</p>${m.state === 'unknown' ? settle(m.id) : ''}</li>`;
}

export function leadPage(view: LeadView): string {
  const { settings, csrf, now, lead, messages } = view;
  const at = `/inbox/${lead.id}`;
  const time = clock(settings.timeZone);
  const open = lead.state === 'waiting' || lead.state === 'answered';

  const fact = (label: string, html: string) => (html ? `<dt>${label}</dt><dd>${html}</dd>` : '');
  const tel = (lead.phone ?? '').replace(/[^\d+]/g, '');
  const facts =
    fact('Email', e(lead.email ?? '')) +
    fact('Phone', lead.phone ? `<a href="tel:${e(tel)}">${e(lead.phone)}</a>` : '') +
    fact('Wants', e(lead.service ?? '')) +
    fact('Summary', e(lead.summary ?? '')) +
    fact('Asks', lead.questions.length ? `<ul>${lead.questions.map((q) => `<li>${e(q.question)}${q.answered ? '' : ' <span class="soft">(not in your business facts)</span>'}</li>`).join('')}</ul>` : '');

  const settle = (id: number) =>
    `<div class="note"><p>Look under Emails in Resend before you write again.</p>${form(
      `${at}/settle`,
      csrf,
      `<input type="hidden" name="message" value="${id}"><button name="sent" value="yes">It was sent</button><button name="sent" value="no">It was not sent</button>`,
      'actions',
    )}</div>`;

  const onItsWay = messages.some((m) => m.state === 'sending');
  const unclear = messages.some((m) => m.state === 'unknown');
  const writing = lead.draftState === 'due' && lead.state === 'waiting';
  const hints = [
    writing ? 'Claude is writing a draft. It shows up here by itself, unless you start typing.' : '',
    lead.draftState === 'failed' && lead.state === 'waiting' ? 'Claude could not write a draft for this one.' : '',
    lead.draftState === 'off' && lead.state === 'waiting' ? 'Many messages came in at once, so Claude was not asked about this one.' : '',
    lead.leftOut ? `Claude's draft was left out. ${lead.leftOut}` : '',
    view.isClaudes && lead.check.length ? `Check this before you send: ${lead.check.map((word) => `"${word}"`).join(', ')}. It is not in your business facts, or it depends on your calendar, which Claude does not know.` : '',
  ].filter(Boolean);
  const reply =
    !open || onItsWay || unclear
      ? ''
      : `<div class="card reply">${hints.map((hint) => `<div class="note"><p>${e(hint)}</p></div>`).join('')}
${form(
  `${at}/reply`,
  csrf,
  `<input type="hidden" name="seen" value="${messages.at(-1)?.id ?? 0}"><label for="to">To</label>
<input type="email" id="to" name="to" value="${e(view.to)}" maxlength="254" required autocomplete="off">
<label for="body">${view.isClaudes ? "Claude's draft. Check and change it before you send." : 'Your reply'}</label>
<textarea id="body" name="body" maxlength="5000" required>${e(view.draft)}</textarea>
<div class="actions"><button class="primary">Send reply</button></div>`,
)}</div>`;
  const button = (value: string, label: string) => `<button name="do" value="${value}">${label}</button>`;
  const actions = {
    waiting: onItsWay || unclear ? '' : button('phone', 'I called them') + button('set_aside', 'Not a lead'),
    answered: messages.some((m) => m.direction === 'out' && m.state === 'sent') ? '' : button('reopen', 'Still needs a reply'),
    set_aside: button('reopen', 'This is a lead'),
    trapped: button('reopen', 'This is a lead'),
  }[lead.state];
  const why = {
    waiting: '',
    answered: '',
    set_aside: '<div class="note"><p>Someone marked this as not a lead.</p></div>',
    trapped: '<div class="note"><p>This message filled in a field that people cannot see, so it is probably from a spam program. Nobody was alerted.</p></div>',
  }[lead.state];

  const seen = `<input type="hidden" name="seen" value="${messages.at(-1)?.id ?? 0}">`;
  return page(
    nameOf(lead),
    `<p class="small"><a href="/inbox">Back to all leads</a></p>
<div class="row"><h1>${e(nameOf(lead))}</h1>${tags(lead)}</div>
${lead.askedAt === null ? '' : timer(lead.askedAt, now, settings.targetMs, true)}
${notice(view.message)}${why}
${facts ? `<div class="card"><dl>${facts}</dl>${lead.summary ? '<p class="soft small">Sorted by Claude from the messages below.</p>' : ''}</div>` : ''}
<ul class="thread">${messages.map((m) => bubble(m, time, settle)).join('')}</ul>
${reply}${actions ? form(`${at}/state`, csrf, seen + actions, 'actions') : ''}`,
    { timers: { now, target: settings.targetMs, ...((writing || onItsWay) && !view.keepPage ? { reloadAfterSeconds: 5 } : {}) } },
  );
}
