import { DurableObject } from 'cloudflare:workers';
import type { Env } from '../env';
import { LeadStore, type Store } from './store';

type Args<K extends keyof LeadStore> = Parameters<LeadStore[K]>;

/** One instance holds everything. Each method hands over to LeadStore; `implements` makes sure none is forgotten. */
export class LeadsObject extends DurableObject<Env> implements Record<keyof LeadStore, unknown> {
  private readonly store: LeadStore;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.store = new LeadStore(ctx.storage.sql as never);
  }

  leadOf(...a: Args<'leadOf'>) { return this.store.leadOf(...a); }
  addLead(...a: Args<'addLead'>) { return this.store.addLead(...a); }
  claimDraft(...a: Args<'claimDraft'>) { return this.store.claimDraft(...a); }
  saveDraft(...a: Args<'saveDraft'>) { return this.store.saveDraft(...a); }
  draftFailed(...a: Args<'draftFailed'>) { return this.store.draftFailed(...a); }
  dueDrafts(...a: Args<'dueDrafts'>) { return this.store.dueDrafts(...a); }
  dueMail(...a: Args<'dueMail'>) { return this.store.dueMail(...a); }
  claimMail(...a: Args<'claimMail'>) { return this.store.claimMail(...a); }
  finishMail(...a: Args<'finishMail'>) { return this.store.finishMail(...a); }
  remind(...a: Args<'remind'>) { return this.store.remind(...a); }
  claimReply(...a: Args<'claimReply'>) { return this.store.claimReply(...a); }
  settleReply(...a: Args<'settleReply'>) { return this.store.settleReply(...a); }
  stopClock(...a: Args<'stopClock'>) { return this.store.stopClock(...a); }
  reopen(...a: Args<'reopen'>) { return this.store.reopen(...a); }
  lead(...a: Args<'lead'>) { return this.store.lead(...a); }
  messages(...a: Args<'messages'>) { return this.store.messages(...a); }
  leads(...a: Args<'leads'>) { return this.store.leads(...a); }
  responseTimes(...a: Args<'responseTimes'>) { return this.store.responseTimes(...a); }
  alertTrouble(...a: Args<'alertTrouble'>) { return this.store.alertTrouble(...a); }
  createSession(...a: Args<'createSession'>) { return this.store.createSession(...a); }
  session(...a: Args<'session'>) { return this.store.session(...a); }
  endSession(...a: Args<'endSession'>) { return this.store.endSession(...a); }
  addActivity(...a: Args<'addActivity'>) { return this.store.addActivity(...a); }
  activity(...a: Args<'activity'>) { return this.store.activity(...a); }
}

export const storeFor = (env: Env): Store => env.LEADS.getByName('main') as unknown as Store;
