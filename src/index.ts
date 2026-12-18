/**
 * Worker entry point.
 *
 *   POST /lead          the form on the business's website
 *   POST /email         leads by email, signed by gmail-webhook
 *   /login, /inbox      the page where staff read and answer
 *   every minute        reminders, and second tries
 */
import type { Env } from './env';
import { defaultFetcher, type Fetcher } from './http';
import { handleEmail } from './intake/email';
import { handleForm } from './intake/form';
import { Leads } from './leads';
import { readSettings } from './settings';
import { storeFor } from './store/durable-object';
import type { Store } from './store/store';
import { redirect } from './web/cookies';
import { messagePage } from './web/html';
import { handleInbox } from './web/inbox';
import { handleSignIn } from './web/sign-in';
import { timerScript } from './web/timer';

export { LeadsObject } from './store/durable-object';

/** The outside world. The demo and the tests bring their own. */
export interface World {
  store: Store;
  fetcher: Fetcher;
  now: () => number;
}

export async function handle(request: Request, env: Env, ctx: Pick<ExecutionContext, 'waitUntil'>, world: World): Promise<Response> {
  const { pathname } = new URL(request.url);
  const { method } = request;
  const { settings, problems } = readSettings(env);
  const isStaffPage = pathname === '/login' || pathname === '/login/callback' || pathname === '/logout' || pathname === '/inbox' || pathname.startsWith('/inbox/');
  try {
    if (pathname === '/' && method === 'GET') return redirect('/inbox');
    if (pathname === '/timer.js' && method === 'GET') return timerScript();
    if (!isStaffPage && pathname !== '/lead' && pathname !== '/email' && pathname !== '/thanks') return new Response('Not found', { status: 404 });

    // With a wrong setting nobody might hear about a lead, so it is better to say so than to take it.
    if (problems.length) {
      console.error(JSON.stringify({ event: 'setup_not_finished', problems }));
      if (pathname === '/email') return new Response('Setup is not finished', { status: 503 });
      if (!isStaffPage) return messagePage('We cannot take messages here right now', `Please call us instead${settings.business.phone ? `: ${settings.business.phone}` : ''}.`, 503);
      return messagePage('Setup is not finished', `These settings are missing or not valid: ${problems.join(', ')}.`, 503);
    }

    const leads = new Leads({ settings, ...world });
    const later = (work: Promise<void>) => ctx.waitUntil(work.catch((error) => logError(pathname, error)));
    if (pathname === '/thanks') return messagePage('Thank you', `Your message has reached ${settings.business.name}. You can close this page.`, 200);
    if (pathname === '/lead' || pathname === '/email') {
      if (method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { Allow: 'POST' } });
      return pathname === '/lead' ? await handleForm(request, { settings, leads, later, limiter: env.RATE_LIMITER, ...world }) : await handleEmail(request, { settings, leads, later, ...world });
    }
    if (pathname.startsWith('/login')) {
      return method === 'GET' ? await handleSignIn(request, env, { settings, ...world }) : new Response('Method not allowed', { status: 405 });
    }
    return await handleInbox(request, { settings, leads, ...world });
  } catch (error) {
    logError(pathname, error);
    if (pathname === '/email') return new Response('Error', { status: 500 });
    if (pathname === '/lead') {
      return messagePage('That did not work', `Your message was not saved. Go back and try again${settings.business.phone ? `, or call ${settings.business.phone}` : ''}.`, 500);
    }
    return messagePage('Something went wrong', 'The page could not be loaded. The server log has details.', 500, { href: '/inbox', label: 'Back to the inbox' });
  }
}

export async function everyMinute(env: Env, world: World): Promise<void> {
  const { settings, problems } = readSettings(env);
  if (problems.length) return console.error(JSON.stringify({ event: 'setup_not_finished', problems }));
  await new Leads({ settings, ...world }).everyMinute();
}

function logError(path: string, error: unknown): void {
  console.error(JSON.stringify({ event: 'error', path: path.replace(/\d+/g, 'N'), message: error instanceof Error ? error.message : 'unknown' }));
}

const world = (env: Env): World => ({ store: storeFor(env), fetcher: defaultFetcher, now: Date.now });

export default {
  fetch: (request, env, ctx) => handle(request, env, ctx, world(env)),
  scheduled: (_, env) => everyMinute(env, world(env)),
} satisfies ExportedHandler<Env>;
