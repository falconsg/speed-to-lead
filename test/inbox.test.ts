/** The inbox page: signing in, what it shows, and what it refuses. */
import { describe, expect, test } from 'vitest';
import { Browser } from '../demo/browser';
import { STAFF } from '../demo/environment';
import { HOUR, MINUTE, MORNING, setUp } from './helpers';

describe('signing in', () => {
  /** Google, as far as this Worker can see it. */
  async function signIn(email: string, verified = true, path = '/login') {
    const t = await setUp();
    t.demo.elsewhere = async (input) => Response.json(input === 'https://oauth2.googleapis.com/token' ? { access_token: 'g' } : { email, email_verified: verified });
    const browser = new Browser(t.demo);
    const toGoogle = new URL((await browser.request(path)).headers.get('Location')!);
    expect(toGoogle.origin).toBe('https://accounts.google.com');
    const back = await browser.request(`/login/callback?code=c&state=${toGoogle.searchParams.get('state')}`);
    return { t, browser, back };
  }

  test('staff get in, until they sign out', async () => {
    const { browser, back } = await signIn('Office@Example.com');
    expect(back.headers.get('Location')).toBe('/inbox');
    expect(await browser.page('/inbox')).toContain('Example Heating &#38; Air leads');
    const old = new Map(browser.cookies);
    await browser.submit('/inbox', '/logout', {});
    old.forEach((value, name) => browser.cookies.set(name, value));
    expect((await browser.request('/inbox')).headers.get('Location')).toBe('/login');
  });

  test('the link in an alert still leads to the lead after signing in', async () => {
    expect((await (await setUp()).demo.request(new Request('https://leads.example.com/inbox/7'))).headers.get('Location')).toBe('/login?lead=7');
    expect((await signIn(STAFF, true, '/login?lead=7')).back.headers.get('Location')).toBe('/inbox/7');
    expect((await signIn(STAFF, true, '/login?lead=//evil.example')).back.headers.get('Location')).toBe('/inbox');
  });

  test('others and unverified addresses do not get in', async () => {
    for (const [email, verified] of [['stranger@example.com', true], [STAFF, false]] as const) {
      const { browser, back } = await signIn(email, verified);
      expect(back.status).toBe(403);
      expect((await browser.request('/inbox')).headers.get('Location')).toBe('/login');
    }
  });

  test('a callback this browser did not start is refused', async () => {
    const { t } = await signIn(STAFF);
    expect((await new Browser(t.demo).request('/login/callback?code=c&state=made-up')).status).toBe(400);
  });

  test('someone taken off the list is out at once, and a session ends after 7 days', async () => {
    const t = await setUp();
    t.demo.env.STAFF_EMAILS = 'someone.else@example.com';
    expect((await t.staff.request('/inbox')).headers.get('Location')).toBe('/login');
    t.demo.env.STAFF_EMAILS = STAFF;
    expect((await t.staff.request('/inbox')).status).toBe(200);
    t.clock.now += 7 * 24 * HOUR + 1;
    expect((await t.staff.request('/inbox')).headers.get('Location')).toBe('/login');
  });
});

describe('a form that staff did not send', () => {
  test('from another site, without the token, or signed out: nothing is sent', async () => {
    const t = await setUp();
    await t.fill();
    const other = await t.staff.submit('/inbox/1', '/inbox/1/reply', { body: 'Hi' }, 'https://evil.example');
    const noToken = await t.reply(1, { csrf: 'x' });
    t.staff.cookies.clear();
    const signedOut = await t.reply(1);
    expect([other.status, noToken.status, signedOut.status]).toEqual([403, 403, 403]);
    expect(t.resend.sent).toHaveLength(1);
  });
});

describe('what staff see', () => {
  test('the list: the longest wait first, with a timer, and text from strangers stays text', async () => {
    const t = await setUp();
    await t.fill({ name: '<script>alert(1)</script>' });
    t.clock.now += 20 * MINUTE;
    await t.fill({ name: 'Second', email: 'second@home.example' });
    const response = await t.staff.request('/inbox');
    const page = await response.text();
    expect(page).not.toContain('<script>alert');
    expect(page.indexOf('&#60;script&#62;')).toBeLessThan(page.indexOf('Second'));
    expect(page).toContain(`class="timer late" data-asked="${MORNING}"`);
    expect(page).toContain('<b>5 min</b> <span>over the target</span>');
    expect(page).toContain('<b>15 min</b> <span>left to reply</span>');
    expect(response.headers.get('Content-Security-Policy')).toContain("script-src 'self'");
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  test('the real reply times: emails and calls, without what is not a lead', async () => {
    const t = await setUp();
    for (const name of ['a', 'b', 'c', 'd', 'e']) await t.fill({ name, email: `${name}@home.example` });
    t.clock.now = MORNING + 4 * MINUTE;
    await t.reply(1);
    t.clock.now = MORNING + 10 * MINUTE;
    await t.act(2, 'phone');
    t.clock.now = MORNING + 40 * MINUTE;
    await t.reply(3);
    await t.act(4, 'set_aside');
    const page = (await t.staff.page('/inbox')).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(page).toContain('10 min typical reply 66% within 15 min 1, 1 late waiting now');
    expect(page).toContain('3 answered in the last 30 days, 1 of them by phone. The slowest took 40 min.');
  });

  test('a message nobody has seen yet cannot be put aside', async () => {
    const t = await setUp();
    await t.fill();
    const seen = /name="seen" value="(\d+)"/.exec(await t.staff.page('/inbox/1'))![1];
    await t.fill({ message: 'A pipe burst!' });
    for (const what of ['set_aside', 'phone']) {
      expect(await t.notice(await t.staff.submit('/inbox/1', '/inbox/1/state', { do: what, seen }))).toContain('Something new came in');
    }
    expect((await t.only()).state).toBe('waiting');
  });

  test('a page that gives back what someone typed does not reload by itself', async () => {
    const t = await setUp();
    t.claude.down = true;
    await t.fill();
    expect(await t.staff.page('/inbox/1')).toContain('data-reload');
    expect(await (await t.reply(1, { to: 'x' })).text()).not.toContain('data-reload');
  });

  test('more waiting leads than fit on the page are counted', async () => {
    const t = await setUp();
    for (let i = 0; i < 203; i++) await t.fill({ email: `p${i}@home.example` });
    expect(await t.staff.page('/inbox')).toContain('3 more are waiting');
  });

  test('"I called them" and "Not a lead" can be taken back, and the clock goes on', async () => {
    const t = await setUp();
    await t.fill();
    for (const what of ['phone', 'set_aside']) {
      await t.act(1, what);
      expect((await t.only()).askedAt).toBeNull();
      t.clock.now += MINUTE;
      await t.act(1, 'reopen');
      expect(await t.only()).toMatchObject({ state: 'waiting', askedAt: MORNING });
    }
    expect((await t.store.activity(10)).map((a) => a.action)).toContain('marked as not a lead: 1');
  });
});

test('with a missing or wrong setting the app says so and takes no leads', async () => {
  for (const [name, value] of [['RESEND_API_KEY', ''], ['PUBLIC_URL', 'leads.example.com'], ['FROM_EMAIL', 'hello@example.com'], ['TIME_ZONE', 'Chicago'], ['TARGET_MINUTES', 'fifteen'], ['BUSINESS', { name: 'X', phone: '', facts: [] }]] as const) {
    const t = await setUp({ [name]: value });
    const page = await t.staff.request('/inbox');
    expect(page.status).toBe(503);
    expect(await page.text()).toContain(name);
    expect((await t.fill()).status).toBe(503);
    expect((await t.email({ text: 'Hi' })).status).toBe(503);
  }
});

test('an address in capitals works, and unknown notices are ignored', async () => {
  const t = await setUp({ PUBLIC_URL: 'https://Leads.Example.com/' });
  await t.fill();
  expect(await t.notice(await t.reply(1))).toBe('Sent.');
  expect((await t.staff.request('/inbox?m=constructor')).status).toBe(200);
});

test('other paths are not found', async () => {
  const t = await setUp();
  expect((await t.demo.request(new Request('https://leads.example.com/inboxes'))).status).toBe(404);
});
