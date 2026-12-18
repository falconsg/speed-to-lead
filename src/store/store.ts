/**
 * Everything the Worker remembers, in SQLite inside one Durable Object.
 *
 * Every method is synchronous SQL with no outside calls in between, so each one
 * happens all at once: two clicks can never both claim the same reply, and a lead is
 * never stored without its alert.
 */
import { type AlertTo, newLeadMail, reminderMail } from '../alerts';
import type { Draft, Line, Question, Urgency } from '../draft';
import type { MailPayload, MailResult } from '../mail';
import { phoneKey } from '../text';

/** The part of Durable Object SQL storage we use. Lets tests run it on Node's SQLite. */
export interface Sql {
  exec(query: string, ...values: (string | number | null)[]): { toArray(): Record<string, any>[] };
}

/**
 * waiting    the clock is running
 * answered   someone replied or called; a new message starts the clock again
 * set_aside  staff said this is not a lead
 * trapped    it fell into the spam trap of the website form: no alert, no draft, no clock
 */
export type LeadState = 'waiting' | 'answered' | 'set_aside' | 'trapped';

/** off: there were too many leads at once, so Claude was not asked. */
export type DraftState = 'due' | 'done' | 'failed' | 'off';

/** Something staff should know about a message. */
export type Note = 'sender_unverified' | 'shortened' | 'not_checked' | `files:${number}` | `sent_by:${string}`;

export interface Lead {
  id: number;
  state: LeadState;
  source: 'form' | 'email';
  name: string | null;
  email: string | null;
  phone: string | null;
  draftState: DraftState;
  service: string | null;
  urgency: Urgency | null;
  summary: string | null;
  questions: Question[];
  spam: boolean;
  /** Claude's draft, or null. */
  reply: string | null;
  leftOut: string | null;
  check: string[];
  updated: number;
  /** When the oldest message without an answer came in, or null. */
  askedAt: number | null;
  messages: number;
}

/**
 * sending   on its way to Resend, or waiting for another try with the same key
 * sent      Resend accepted it
 * refused   it was not sent
 * unknown   it may or may not have been sent; a person has to look
 */
export type MailState = 'sending' | 'sent' | 'refused' | 'unknown';

export interface Message {
  id: number;
  direction: 'in' | 'out';
  subject: string;
  body: string;
  at: number;
  notes: Note[];
  /** For a reply: who sent it, where to, and how that went. */
  who: string | null;
  sentTo: string | null;
  state: MailState | null;
  error: string | null;
}

export interface NewLead {
  source: 'form' | 'email';
  /** Identifies the submission. The same one is stored once. */
  event: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  subject: string;
  body: string;
  /** Message-ID of an email, so the reply joins the same conversation. */
  messageId: string | null;
  notes: Note[];
  receivedAt: number;
  now: number;
  trapped: boolean;
  alert: AlertTo;
}

export interface AddedLead {
  /** False when this submission was already stored. */
  isNew: boolean;
  lead: number;
  /** The alert to send now, if there is one. */
  mail: number | null;
  draft: boolean;
}

export interface OutgoingMail {
  id: number;
  key: string;
  payload: MailPayload;
}

export type ReplyClaim = { ok: true; mail: number } | { ok: false; reason: 'gone' | 'closed' | 'changed' | 'unsettled' };

export interface ResponseTimes {
  /** Milliseconds from a message to its answer, shortest first. */
  waits: number[];
  byPhone: number;
  waiting: number;
  late: number;
}

export interface ActivityRow {
  at: number;
  who: string;
  action: string;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** A repeat from the same person within this time joins the earlier lead. An unanswered lead takes it at any age. */
const MERGE_MS = 14 * 24 * HOUR;
/** More messages than this in an hour are still stored, but without an alert or a draft each. The reminder covers them. */
const MESSAGES_PER_HOUR = 30;
/** How long one try may take before another one may start. */
const MAIL_LEASE_MS = MINUTE;
const DRAFT_LEASE_MS = 90_000;
/** Waits between the tries for one email. After the last one, a person has to look. */
const MAIL_RETRY_MINUTES = [1, 2, 4, 8, 15, 30];
/** Resend remembers a key for 24 hours. After this, trying again could send twice. */
const KEY_LIFE_MS = 23 * HOUR;
const DRAFT_TRIES = 3;

const LEAD = `l.id, l.state, l.source, l.name, l.email, l.phone, l.draft_state AS draftState, l.service, l.urgency, l.summary,
  l.questions, l.spam, l.reply, l.left_out AS leftOut, l.to_check AS toCheck, l.updated,
  (SELECT MIN(asked_at) FROM waits w WHERE w.lead = l.id AND w.ended_at IS NULL) AS askedAt,
  (SELECT COUNT(*) FROM messages m WHERE m.lead = l.id AND m.direction = 'in') AS messages`;
const toLead = ({ questions, spam, toCheck, ...row }: Record<string, any>): Lead =>
  ({ ...row, questions: JSON.parse(questions), spam: spam === 1, check: JSON.parse(toCheck) }) as Lead;

export class LeadStore {
  constructor(private readonly sql: Sql) {
    sql.exec(`
      CREATE TABLE IF NOT EXISTS leads(
        id INTEGER PRIMARY KEY AUTOINCREMENT, state TEXT NOT NULL, source TEXT NOT NULL,
        name TEXT, email TEXT, phone TEXT, phone_key TEXT,
        draft_state TEXT NOT NULL, draft_tries INTEGER NOT NULL DEFAULT 0, draft_next INTEGER NOT NULL DEFAULT 0,
        service TEXT, urgency TEXT, summary TEXT, questions TEXT NOT NULL DEFAULT '[]', spam INTEGER NOT NULL DEFAULT 0,
        reply TEXT, left_out TEXT, to_check TEXT NOT NULL DEFAULT '[]', updated INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS leads_by_email ON leads(email);
      CREATE INDEX IF NOT EXISTS leads_by_state ON leads(state, updated);
      CREATE TABLE IF NOT EXISTS messages(
        id INTEGER PRIMARY KEY AUTOINCREMENT, lead INTEGER NOT NULL REFERENCES leads(id), direction TEXT NOT NULL,
        subject TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL, stored INTEGER NOT NULL, notes TEXT NOT NULL DEFAULT '[]',
        event TEXT UNIQUE, message_id TEXT, who TEXT);
      CREATE INDEX IF NOT EXISTS messages_by_lead ON messages(lead, id);
      CREATE INDEX IF NOT EXISTS messages_by_time ON messages(stored);
      CREATE TABLE IF NOT EXISTS waits(
        id INTEGER PRIMARY KEY AUTOINCREMENT, lead INTEGER NOT NULL REFERENCES leads(id), asked_at INTEGER NOT NULL,
        ended_at INTEGER, how TEXT, reminded INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS waits_by_lead ON waits(lead, ended_at);
      CREATE TABLE IF NOT EXISTS mail(
        id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, message INTEGER REFERENCES messages(id),
        payload TEXT NOT NULL, state TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0, maybe_sent INTEGER NOT NULL DEFAULT 0,
        next INTEGER NOT NULL, created INTEGER NOT NULL, error TEXT);
      CREATE INDEX IF NOT EXISTS mail_by_state ON mail(state, next);
      CREATE INDEX IF NOT EXISTS mail_by_message ON mail(message);
      CREATE TABLE IF NOT EXISTS sessions(
        id TEXT PRIMARY KEY, email TEXT NOT NULL, csrf TEXT NOT NULL, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS activity(
        id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, who TEXT NOT NULL, action TEXT NOT NULL);`);
  }

  private rows<T>(query: string, ...values: (string | number | null)[]): T[] {
    return this.sql.exec(query, ...values).toArray() as T[];
  }

  private changed(query: string, ...values: (string | number | null)[]): boolean {
    return this.rows(`${query} RETURNING 1`, ...values).length > 0;
  }

  // Leads coming in

  /** Which lead a submission became, if it was stored before. */
  leadOf(event: string): number | null {
    return this.rows<{ lead: number }>('SELECT lead FROM messages WHERE event = ?', event)[0]?.lead ?? null;
  }

  /** Store a message once, join it to an earlier lead from the same person, start the clock, and queue the alert. */
  addLead(input: NewLead): AddedLead {
    const known = this.leadOf(input.event);
    if (known !== null) return { isNew: false, lead: known, mail: null, draft: false };

    const recent = this.rows<{ n: number }>(
      "SELECT COUNT(*) AS n FROM messages m JOIN leads l ON l.id = m.lead WHERE m.direction = 'in' AND m.stored > ? AND l.state <> 'trapped'",
      input.now - HOUR,
    )[0].n;
    const busy = recent >= MESSAGES_PER_HOUR;
    const receivedAt = Math.min(input.receivedAt, input.now);
    const existing = input.trapped ? null : this.samePerson(input);
    const lead = existing?.id ?? this.createLead(input);
    this.sql.exec(
      "INSERT INTO messages(lead, direction, subject, body, at, stored, notes, event, message_id) VALUES(?, 'in', ?, ?, ?, ?, ?, ?, ?)",
      lead,
      input.subject,
      input.body,
      receivedAt,
      input.now,
      JSON.stringify(input.notes),
      input.event,
      input.messageId,
    );
    if (input.trapped) return { isNew: true, lead, mail: null, draft: false };

    if (existing) {
      this.sql.exec(
        'UPDATE leads SET name = COALESCE(name, ?), email = COALESCE(email, ?), phone_key = COALESCE(phone_key, ?), phone = COALESCE(phone, ?) WHERE id = ?',
        input.name,
        input.email,
        phoneKey(input.phone),
        input.phone,
        lead,
      );
    }
    this.sql.exec(
      `UPDATE leads SET state = 'waiting', updated = ?, draft_state = ?, draft_tries = 0, draft_next = ?, reply = NULL, left_out = NULL, to_check = '[]' WHERE id = ?`,
      input.now,
      busy ? 'off' : 'due',
      input.now,
      lead,
    );
    // Someone who already waits keeps their place: the clock shows the oldest message without an answer.
    if (existing?.state === 'waiting') {
      this.sql.exec('UPDATE waits SET asked_at = MIN(asked_at, ?) WHERE lead = ? AND ended_at IS NULL', receivedAt, lead);
      // Staff heard of this person, and a reminder is still to come. Without one, or with a reply under way, they would miss this.
      const covered =
        this.rows('SELECT 1 FROM waits WHERE lead = ? AND ended_at IS NULL AND reminded = 0', lead).length > 0 &&
        !this.messages(lead).some((m) => m.state === 'sending' || m.state === 'unknown');
      if (covered) return { isNew: true, lead, mail: null, draft: !busy };
    } else {
      this.sql.exec('INSERT INTO waits(lead, asked_at) VALUES(?, ?)', lead, receivedAt);
    }
    const mail = busy ? null : this.queueMail('alert', null, newLeadMail(input.alert, this.lead(lead)!, [input.subject, input.body].filter(Boolean).join('\n\n'), existing !== null), input.now);
    return { isNew: true, lead, mail, draft: !busy };
  }

  private createLead(input: NewLead): number {
    return this.rows<{ id: number }>(
      "INSERT INTO leads(state, source, name, email, phone, phone_key, draft_state, updated) VALUES(?, ?, ?, ?, ?, ?, 'off', ?) RETURNING id",
      input.trapped ? 'trapped' : 'waiting',
      input.source,
      input.name,
      input.email,
      input.phone,
      phoneKey(input.phone),
      input.now,
    )[0].id;
  }

  /** The same email address. The same phone counts only when one of the two has no email address. */
  private samePerson(input: NewLead): { id: number; state: LeadState } | null {
    return (
      this.rows<{ id: number; state: LeadState }>(
        `SELECT id, state FROM leads WHERE state <> 'trapped' AND (state = 'waiting' OR updated > ?)
         AND (email = ? OR (phone_key = ? AND (email IS NULL OR ? IS NULL)))
         ORDER BY state = 'waiting' DESC, updated DESC LIMIT 1`,
        input.now - MERGE_MS,
        input.email,
        phoneKey(input.phone),
        input.email,
      )[0] ?? null
    );
  }

  // Drafts by Claude

  /** Take the right to ask Claude about a lead. Null: nothing to do, or someone else is on it. */
  claimDraft(lead: number, now: number): { upTo: number; name: string | null; conversation: Line[] } | null {
    this.sql.exec("UPDATE leads SET draft_state = 'failed' WHERE id = ? AND draft_state = 'due' AND draft_next <= ? AND draft_tries >= ?", lead, now, DRAFT_TRIES);
    if (!this.changed("UPDATE leads SET draft_tries = draft_tries + 1, draft_next = ? WHERE id = ? AND draft_state = 'due' AND draft_next <= ?", now + DRAFT_LEASE_MS, lead, now)) return null;
    const messages = this.messages(lead).filter((m) => m.direction === 'in' || m.state === 'sent');
    return {
      name: this.lead(lead)!.name,
      upTo: messages.findLast((m) => m.direction === 'in')!.id,
      conversation: messages.slice(-10).map((m) => ({ from: m.direction === 'in' ? 'lead' : 'us', text: m.subject && m.direction === 'in' ? `${m.subject}\n\n${m.body}` : m.body })),
    };
  }

  /** Keep Claude's work only if nothing new came in meanwhile. */
  saveDraft(lead: number, upTo: number, d: Draft): boolean {
    return this.changed(
      `UPDATE leads SET draft_state = 'done', name = COALESCE(name, ?), phone = COALESCE(phone, ?), phone_key = COALESCE(phone_key, ?),
       service = ?, urgency = ?, summary = ?, questions = ?, spam = ?, reply = ?, left_out = ?, to_check = ?
       WHERE id = ? AND draft_state = 'due' AND ? = (SELECT MAX(id) FROM messages WHERE lead = leads.id AND direction = 'in')`,
      d.name,
      d.phone,
      phoneKey(d.phone),
      d.service,
      d.urgency,
      d.summary,
      JSON.stringify(d.questions),
      Number(d.spam),
      d.reply,
      d.leftOut,
      JSON.stringify(d.check),
      lead,
      upTo,
    );
  }

  /** This try failed, so the next one may start at the next minute. */
  draftFailed(lead: number, now: number): void {
    this.sql.exec("UPDATE leads SET draft_next = ? WHERE id = ? AND draft_state = 'due'", now, lead);
    this.sql.exec("UPDATE leads SET draft_state = 'failed' WHERE id = ? AND draft_state = 'due' AND draft_tries >= ?", lead, DRAFT_TRIES);
  }

  dueDrafts(limit: number, now: number): number[] {
    return this.rows<{ id: number }>("SELECT id FROM leads WHERE draft_state = 'due' AND draft_next <= ? ORDER BY updated LIMIT ?", now, limit).map((row) => row.id);
  }

  // Email going out

  private queueMail(kind: 'alert' | 'reminder' | 'reply', message: number | null, payload: MailPayload, now: number): number {
    return this.rows<{ id: number }>(
      "INSERT INTO mail(key, kind, message, payload, state, next, created) VALUES(?, ?, ?, ?, 'sending', ?, ?) RETURNING id",
      `${kind}/${crypto.randomUUID()}`,
      kind,
      message,
      JSON.stringify(payload),
      now,
      now,
    )[0].id;
  }

  /** Emails that are waiting for a try: new ones, failed ones, and ones whose request died halfway. */
  dueMail(limit: number, now: number): number[] {
    const tooOld = this.rows<{ id: number }>("SELECT id FROM mail WHERE state = 'sending' AND next <= ? AND created <= ?", now, now - KEY_LIFE_MS);
    for (const { id } of tooOld) this.giveUp(id, now);
    return this.rows<{ id: number }>("SELECT id FROM mail WHERE state = 'sending' AND next <= ? ORDER BY next LIMIT ?", now, limit).map((row) => row.id);
  }

  /** Take the right to hand one email to Resend. The payload never changes, because the key stands for exactly this email. */
  claimMail(id: number, now: number): OutgoingMail | null {
    const row = this.rows<{ key: string; payload: string }>(
      // If an earlier try never reported back, it may have gone out.
      `UPDATE mail SET maybe_sent = CASE WHEN tries > 0 AND error IS NULL THEN 1 ELSE maybe_sent END, error = NULL, tries = tries + 1, next = ?
       WHERE id = ? AND state = 'sending' AND next <= ? AND created > ? RETURNING key, payload`,
      now + MAIL_LEASE_MS,
      id,
      now,
      now - KEY_LIFE_MS,
    )[0];
    return row ? { id, key: row.key, payload: JSON.parse(row.payload) } : null;
  }

  finishMail(id: number, result: MailResult, now: number): void {
    const mail = this.rows<{ tries: number }>("SELECT tries FROM mail WHERE id = ? AND state = 'sending'", id)[0];
    if (!mail) return;
    if (result.outcome === 'sent') {
      this.sql.exec("UPDATE mail SET state = 'sent', error = NULL WHERE id = ?", id);
      this.replyWentOut(id, now);
      return;
    }
    const wait = MAIL_RETRY_MINUTES[mail.tries - 1];
    const maybeSent = result.outcome === 'later' && result.maybeSent;
    this.sql.exec('UPDATE mail SET error = ?, maybe_sent = MAX(maybe_sent, ?), next = ? WHERE id = ?', result.reason, Number(maybeSent), now + (wait ?? 0) * MINUTE, id);
    if (result.outcome === 'refused' || wait === undefined) this.giveUp(id, now);
  }

  private giveUp(id: number, now: number): void {
    const { state, kind, error } = this.rows<{ state: MailState; kind: string; error: string | null }>(
      "UPDATE mail SET state = CASE WHEN maybe_sent = 1 OR (tries > 0 AND error IS NULL) THEN 'unknown' ELSE 'refused' END WHERE id = ? RETURNING state, kind, error",
      id,
    )[0];
    this.addActivity('email', `${kind === 'reply' ? 'a reply' : `a ${kind} to staff`} ${state === 'unknown' ? 'may not have been sent' : 'was not sent'}${error ? `. ${error}` : ''}`, now);
  }

  /** An answer reached Resend, so the wait it answers is over. */
  private replyWentOut(mail: number, at: number): void {
    const reply = this.rows<{ id: number; lead: number; written: number; sentTo: string }>(
      "SELECT m.id, m.lead, m.at AS written, json_extract(mail.payload, '$.to[0]') AS sentTo FROM mail JOIN messages m ON m.id = mail.message WHERE mail.id = ?",
      mail,
    )[0];
    if (!reply) return;
    // Staff may have found the address themselves. Keep it, so the answer joins this lead.
    this.sql.exec('UPDATE leads SET email = COALESCE(email, ?) WHERE id = ?', reply.sentTo.toLowerCase(), reply.lead);
    const wasOpen = this.changed("UPDATE waits SET ended_at = ?, how = 'email' WHERE lead = ? AND ended_at IS NULL AND asked_at <= ?", at, reply.lead, reply.written);
    // A question that came after this reply was written is not answered by it.
    if (this.rows('SELECT 1 FROM waits WHERE lead = ? AND ended_at IS NULL', reply.lead).length) return;
    // Something that came in while the reply was on its way still needs an answer of its own.
    const later = this.rows<{ at: number }>("SELECT at FROM messages WHERE lead = ? AND direction = 'in' AND id > ? ORDER BY id LIMIT 1", reply.lead, reply.id)[0];
    if (later && wasOpen) {
      this.sql.exec('INSERT INTO waits(lead, asked_at) VALUES(?, ?)', reply.lead, later.at);
      return;
    }
    this.sql.exec("UPDATE leads SET state = 'answered', updated = ?, reply = NULL, left_out = NULL, draft_state = CASE draft_state WHEN 'due' THEN 'off' ELSE draft_state END WHERE id = ?", at, reply.lead);
  }

  /** One email about every lead that passed the target and was not in a reminder yet. Returns the email to send. */
  remind(alert: AlertTo, targetMs: number, now: number): number | null {
    const late = this.rows<{ lead: number }>('SELECT lead FROM waits WHERE ended_at IS NULL AND reminded = 0 AND asked_at <= ? ORDER BY asked_at', now - targetMs);
    if (!late.length) return null;
    this.sql.exec('UPDATE waits SET reminded = 1 WHERE ended_at IS NULL AND reminded = 0 AND asked_at <= ?', now - targetMs);
    const leads = late.map(({ lead }) => this.lead(lead)!).map((lead) => ({ ...lead, waited: now - lead.askedAt! }));
    return this.queueMail('reminder', null, reminderMail(alert, leads, targetMs), now);
  }

  // What staff do

  /**
   * Claim the right to send one reply. `seen` is the newest message the person had on
   * screen, so a second click, or a message they have not read yet, stops it.
   */
  claimReply(reply: { lead: number; seen: number; who: string; payload: Omit<MailPayload, 'headers'>; now: number }): ReplyClaim {
    const lead = this.lead(reply.lead);
    if (!lead) return { ok: false, reason: 'gone' };
    const messages = this.messages(lead.id);
    if (messages.some((m) => m.state === 'sending' || m.state === 'unknown')) return { ok: false, reason: 'unsettled' };
    if (messages.at(-1)?.id !== reply.seen) return { ok: false, reason: 'changed' };
    if (lead.state !== 'waiting' && lead.state !== 'answered') return { ok: false, reason: 'closed' };

    const { subject, text } = reply.payload;
    const { id } = this.rows<{ id: number }>(
      "INSERT INTO messages(lead, direction, subject, body, at, stored, who) VALUES(?, 'out', ?, ?, ?, ?, ?) RETURNING id",
      lead.id,
      subject,
      text,
      reply.now,
      reply.now,
      reply.who,
    )[0];
    const answers = this.rows<{ message_id: string | null }>("SELECT message_id FROM messages WHERE lead = ? AND direction = 'in' ORDER BY id DESC LIMIT 1", lead.id)[0]?.message_id;
    const payload = { ...reply.payload, ...(answers ? { headers: { 'In-Reply-To': answers, References: answers } } : {}) };
    return { ok: true, mail: this.queueMail('reply', id, payload, reply.now) };
  }

  /** A person looked in Resend and says whether an unclear reply went out. */
  settleReply(lead: number, message: number, sent: boolean): boolean {
    const mail = this.rows<{ id: number }>(
      `UPDATE mail SET state = ? WHERE state = 'unknown' AND message = (SELECT id FROM messages WHERE id = ? AND lead = ?) RETURNING id`,
      sent ? 'sent' : 'refused',
      message,
      lead,
    )[0];
    if (!mail) return false;
    if (sent) this.replyWentOut(mail.id, this.rows<{ at: number }>('SELECT at FROM messages WHERE id = ?', message)[0].at);
    return true;
  }

  /** Stop the clock without an email: staff called, or it is not a lead. `seen` works as in claimReply. */
  stopClock(lead: number, how: 'phone' | 'set_aside', seen: number, now: number): boolean {
    if (this.messages(lead).at(-1)?.id !== seen) return false;
    if (!this.changed('UPDATE waits SET ended_at = ?, how = ? WHERE lead = ? AND ended_at IS NULL', now, how, lead)) return false;
    this.sql.exec('UPDATE leads SET state = ?, updated = ? WHERE id = ?', how === 'phone' ? 'answered' : 'set_aside', now, lead);
    return true;
  }

  /** Undo: the clock goes on from when the message came in. */
  reopen(lead: number, now: number): boolean {
    const current = this.lead(lead);
    if (!current || current.state === 'waiting') return false;
    if (current.state === 'trapped') {
      const { at } = this.rows<{ at: number }>('SELECT at FROM messages WHERE lead = ? ORDER BY id LIMIT 1', lead)[0];
      // Staff are looking at it right now, so no reminder about the past.
      this.sql.exec('INSERT INTO waits(lead, asked_at, reminded) VALUES(?, ?, 1)', lead, at);
      this.sql.exec("UPDATE leads SET draft_state = 'due', draft_next = ? WHERE id = ?", now, lead);
    } else if (!this.changed("UPDATE waits SET ended_at = NULL, how = NULL WHERE id = (SELECT MAX(id) FROM waits WHERE lead = ?) AND how <> 'email'", lead)) {
      return false;
    }
    this.sql.exec("UPDATE leads SET state = 'waiting', updated = ? WHERE id = ?", now, lead);
    return true;
  }

  // The inbox

  lead(id: number): Lead | null {
    const row = this.rows<Record<string, any>>(`SELECT ${LEAD} FROM leads l WHERE l.id = ?`, id)[0];
    return row ? toLead(row) : null;
  }

  messages(lead: number): Message[] {
    return this.rows<Record<string, any>>(
      `SELECT m.id, m.direction, m.subject, m.body, m.at, m.notes, m.who, mail.state, mail.error, json_extract(mail.payload, '$.to[0]') AS sentTo
       FROM messages m LEFT JOIN mail ON mail.message = m.id WHERE m.lead = ? ORDER BY m.id`,
      lead,
    ).map((row) => ({ ...row, notes: JSON.parse(row.notes) }) as Message);
  }

  /** Leads in one state. The ones that wait longest come first; of the others, the newest. */
  leads(state: LeadState, limit: number): Lead[] {
    const order = state === 'waiting' ? 'askedAt' : 'l.updated DESC';
    return this.rows<Record<string, any>>(`SELECT ${LEAD} FROM leads l WHERE l.state = ? ORDER BY ${order} LIMIT ?`, state, limit).map(toLead);
  }

  responseTimes(since: number, targetMs: number, now: number): ResponseTimes {
    const ended = this.rows<{ ms: number; how: string }>(
      "SELECT ended_at - asked_at AS ms, how FROM waits WHERE how IN ('email', 'phone') AND asked_at > ? ORDER BY ms LIMIT 10000",
      since,
    );
    const open = this.rows<{ asked_at: number }>('SELECT asked_at FROM waits WHERE ended_at IS NULL');
    return {
      waits: ended.map((wait) => wait.ms),
      byPhone: ended.filter((wait) => wait.how === 'phone').length,
      waiting: open.length,
      late: open.filter((wait) => now - wait.asked_at > targetMs).length,
    };
  }

  /** Alerts and reminders from the last day that did not reach Resend. Staff must not trust silence. */
  alertTrouble(now: number): { count: number; error: string | null } {
    return this.rows<{ count: number; error: string | null }>(
      "SELECT COUNT(*) AS count, MAX(error) AS error FROM mail WHERE kind <> 'reply' AND created > ? AND (state IN ('refused', 'unknown') OR (state = 'sending' AND tries > 1))",
      now - 24 * HOUR,
    )[0];
  }

  // Staff sessions (ids are stored as hashes) and the activity log

  createSession(idHash: string, email: string, csrf: string, expires: number, now: number): void {
    this.sql.exec('DELETE FROM sessions WHERE expires <= ?', now);
    this.sql.exec('INSERT INTO sessions(id, email, csrf, expires) VALUES(?, ?, ?, ?)', idHash, email, csrf, expires);
  }

  session(idHash: string, now: number): { email: string; csrf: string } | null {
    return this.rows<{ email: string; csrf: string }>('SELECT email, csrf FROM sessions WHERE id = ? AND expires > ?', idHash, now)[0] ?? null;
  }

  endSession(idHash: string): void {
    this.sql.exec('DELETE FROM sessions WHERE id = ?', idHash);
  }

  addActivity(who: string, action: string, now: number): void {
    this.sql.exec('INSERT INTO activity(at, who, action) VALUES(?, ?, ?)', now, who, action);
  }

  activity(limit: number): ActivityRow[] {
    return this.rows<ActivityRow>('SELECT at, who, action FROM activity ORDER BY id DESC LIMIT ?', limit);
  }
}

/** The store as seen from the Worker: each call crosses into the Durable Object. */
export type Store = {
  [K in keyof LeadStore]: LeadStore[K] extends (...args: infer A) => infer R ? (...args: A) => Promise<R> : never;
};
