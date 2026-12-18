import { vi } from 'vitest';
import { staffBrowser } from '../demo/browser';
import { Demo } from '../demo/environment';
import type { Env } from '../src/env';
import type { Lead, LeadState } from '../src/store/store';

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const MORNING = Date.parse('2026-12-15T09:00:00-06:00');
export const PRIYA = { name: 'Priya Sample', email: 'priya@home.example', message: 'How much is a yearly furnace check in Oak Park?' };

/** The whole Worker with simulated Resend, Turnstile and Claude, and a clock the test can move. */
export async function setUp(env: Partial<Env> = {}) {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  const clock = { now: MORNING };
  const demo = new Demo(undefined, { now: () => clock.now, env });
  const staff = await staffBrowser(demo);
  const all = async (): Promise<Lead[]> =>
    (await Promise.all((['waiting', 'answered', 'set_aside', 'trapped'] as LeadState[]).map((state) => demo.store.leads(state, 100)))).flat();
  const notice = async (response: Response) => {
    const html = response.status === 303 ? await staff.page(response.headers.get('Location')!) : await response.text();
    return /role="status"><p>([^<]*)/.exec(html)?.[1];
  };
  return {
    demo,
    clock,
    staff,
    store: demo.store,
    resend: demo.resend,
    claude: demo.claude,
    all,
    notice,
    only: async () => {
      const leads = await all();
      if (leads.length !== 1) throw new Error(`Expected one lead, found ${leads.length}`);
      return leads[0];
    },
    fill: async (fields: Record<string, string> = {}) => {
      const response = await demo.submitForm({ ...PRIYA, ...fields });
      await demo.settled();
      return response;
    },
    email: async (message: Parameters<typeof demo.deliverEmail>[0], options?: Parameters<typeof demo.deliverEmail>[1]) => {
      const response = await demo.deliverEmail(message, options);
      await demo.settled();
      return response;
    },
    /** Let time pass, with the job that runs every minute. */
    minutes: async (count: number) => {
      for (let i = 0; i < count; i++) {
        clock.now += MINUTE;
        await demo.minute();
      }
    },
    reply: (lead: number, fields: Record<string, string> = {}) => staff.submit(`/inbox/${lead}`, `/inbox/${lead}/reply`, { body: 'Hello!', ...fields }),
    act: (lead: number, what: string) => staff.submit(`/inbox/${lead}`, `/inbox/${lead}/state`, { do: what }),
  };
}
