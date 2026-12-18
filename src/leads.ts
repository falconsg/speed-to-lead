/**
 * The rules, in one place: what happens when a lead comes in, every minute, and when
 * a person answers. Claude is called from `draft` only, and has no way to reach `sendReply`.
 */
import { Drafter } from './draft';
import type { Fetcher } from './http';
import { sender, sendMail } from './mail';
import type { Settings } from './settings';
import type { AddedLead, NewLead, ReplyClaim, Store } from './store/store';
import { isAddress } from './text';

export const MAX_REPLY = 5000;

export interface Deps {
  settings: Settings;
  store: Store;
  fetcher: Fetcher;
  now: () => number;
}

export type ReplyOutcome = 'sent' | 'sending' | 'refused' | 'empty' | 'too_long' | 'address' | (ReplyClaim & { ok: false })['reason'];

export class Leads {
  constructor(private readonly deps: Deps) {}

  /** Store a lead at once, together with its alert. `work` sends the alert and asks Claude, side by side. */
  async receive(lead: Omit<NewLead, 'now' | 'alert'>): Promise<{ added: AddedLead; work: () => Promise<void> }> {
    const { store, now } = this.deps;
    const added = await store.addLead({ ...lead, now: now(), alert: this.alertTo() });
    return {
      added,
      work: async () => {
        // Neither waits for the other, and neither can stop the other.
        await Promise.all([added.mail === null ? null : this.deliver(added.mail), added.draft ? this.draft(added.lead) : null]);
      },
    };
  }

  /** Every minute: remind staff about late leads, and finish what did not work the first time. */
  async everyMinute(): Promise<void> {
    const { store, settings, now } = this.deps;
    await store.remind(this.alertTo(), settings.targetMs, now());
    const [mail, drafts] = [await store.dueMail(20, now()), await store.dueDrafts(5, now())];
    await Promise.all([this.deliverAll(mail), ...drafts.map((lead) => this.draft(lead))]);
  }

  /** Only the inbox page calls this, after a signed-in person presses Send. */
  async sendReply(reply: { lead: number; seen: number; to: string; subject: string; body: string; who: string }): Promise<ReplyOutcome> {
    const { store, settings, now } = this.deps;
    const text = reply.body.replaceAll('\r\n', '\n').trim();
    const to = reply.to.trim();
    if (!text) return 'empty';
    if (text.length > MAX_REPLY) return 'too_long';
    if (!isAddress(to)) return 'address';
    const claim = await store.claimReply({
      lead: reply.lead,
      seen: reply.seen,
      who: reply.who,
      now: now(),
      payload: { from: this.from(), to: [to], reply_to: settings.replyTo, subject: reply.subject, text },
    });
    if (!claim.ok) return claim.reason;
    await store.addActivity(reply.who, `pressed Send on a reply to lead ${reply.lead}`, now());
    return this.deliver(claim.mail);
  }

  private from = () => sender(this.deps.settings.business.name, this.deps.settings.fromEmail);
  private alertTo = () => ({ from: this.from(), to: this.deps.settings.alertEmails, publicUrl: this.deps.settings.publicUrl });

  /** Resend takes 10 requests a second, so after a bad hour they go out one by one. */
  private async deliverAll(mail: number[]): Promise<void> {
    for (const id of mail) await this.deliver(id);
  }

  /** One try for an email that is already in the store. Its key makes a second try safe. */
  private async deliver(id: number): Promise<'sent' | 'sending' | 'refused'> {
    const { store, settings, fetcher, now } = this.deps;
    const mail = await store.claimMail(id, now());
    if (!mail) return 'sending';
    const result = await sendMail(mail.key, mail.payload, settings.resendKey, fetcher);
    await store.finishMail(id, result, now());
    if (result.outcome !== 'sent') console.error(JSON.stringify({ event: 'email_not_sent', mail: id, outcome: result.outcome, reason: result.reason }));
    return result.outcome === 'later' ? 'sending' : result.outcome;
  }

  private async draft(lead: number): Promise<void> {
    const { store, settings, fetcher, now } = this.deps;
    const job = await store.claimDraft(lead, now());
    if (!job) return;
    try {
      const draft = await new Drafter(settings, fetcher).draft(job.name, job.conversation);
      await store.saveDraft(lead, job.upTo, draft);
    } catch (error) {
      console.error(JSON.stringify({ event: 'no_draft', lead, error: error instanceof Error ? error.name : 'unknown' }));
      await store.draftFailed(lead, now());
    }
  }
}
