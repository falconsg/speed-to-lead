/** Leads coming in: the website form, email, repeats and spam. */
import { describe, expect, test } from 'vitest';
import { FROM, STAFF } from '../demo/environment';
import { handleEmail } from '../src/intake/email';
import { readSettings } from '../src/settings';
import { Leads } from '../src/leads';
import fixture from './fixtures/website-lead.json';
import { HOUR, MINUTE, MORNING, PRIYA, setUp } from './helpers';

const SAM = { from: { name: 'Website form', address: 'forms@website.example' }, replyTo: [{ name: 'Sam Sample', address: 'Sam@Home.example' }], subject: 'New request' };

describe('the website form', () => {
  test('a lead is stored, staff get an alert with a link, and the visitor is thanked', async () => {
    const t = await setUp();
    const response = await t.fill({ phone: '(312) 555-0143' });
    expect([response.status, response.headers.get('Location')]).toEqual([303, '/thanks']);
    const lead = await t.only();
    expect(lead).toMatchObject({ state: 'waiting', source: 'form', name: PRIYA.name, email: PRIYA.email, phone: '(312) 555-0143', askedAt: MORNING });
    expect(t.resend.sent).toHaveLength(1);
    expect(t.resend.sent[0]).toMatchObject({ to: [STAFF], from: `Example Heating & Air <${FROM}>`, subject: 'New lead: Priya Sample' });
    expect(t.resend.sent[0].text).toContain(`https://leads.example.com/inbox/${lead.id}`);
  });

  test('a double click is one lead, and the visitor sees thanks both times', async () => {
    const t = await setUp();
    const token = t.demo.turnstile.token();
    const answers = await Promise.all([1, 2].map(() => t.demo.submitForm({ ...PRIYA, 'cf-turnstile-response': token })));
    await t.demo.settled();
    expect(answers.map((r) => r.headers.get('Location'))).toEqual(['/thanks', '/thanks']);
    expect((await t.only()).messages).toBe(1);
    expect(t.resend.sent).toHaveLength(1);
  });

  test('without a valid Turnstile token nothing is stored', async () => {
    const t = await setUp();
    for (const token of ['', 'made-up', 'x'.repeat(3000)]) expect((await t.fill({ 'cf-turnstile-response': token })).status).toBe(403);
    expect(await t.all()).toEqual([]);
    expect(t.resend.requests).toBe(0);
  });

  test('if Turnstile is down or its key is wrong, the lead is taken and marked', async () => {
    const t = await setUp();
    t.demo.turnstile.down = true;
    expect((await t.fill()).status).toBe(303);
    t.demo.turnstile.down = false;
    t.demo.env.TURNSTILE_SECRET_KEY = 'wrong';
    expect((await t.fill({ email: 'other@home.example' })).status).toBe(303);
    for (const lead of await t.all()) expect((await t.store.messages(lead.id))[0].notes).toEqual(['not_checked']);
    expect(t.resend.sent).toHaveLength(2);
  });

  test('the hidden field catches a program: no alert, no draft, no clock, but nothing is lost', async () => {
    const t = await setUp();
    expect((await t.fill({ company_website: 'http://spam.example' })).status).toBe(303);
    const lead = await t.only();
    expect(lead).toMatchObject({ state: 'trapped', askedAt: null });
    await t.minutes(20);
    expect([t.resend.requests, t.claude.requests.length]).toEqual([0, 0]);
    expect(await t.staff.page('/inbox')).toContain('Caught in the spam trap');

    await t.act(lead.id, 'reopen');
    await t.minutes(1);
    expect(await t.only()).toMatchObject({ state: 'waiting', askedAt: MORNING, draftState: 'done' });
  });

  test('a visitor over the rate limit is asked to wait', async () => {
    const t = await setUp();
    const keys: string[] = [];
    t.demo.env.RATE_LIMITER = { limit: async ({ key }) => ({ success: keys.push(key) <= 1 }) };
    const send = () => t.demo.request(new Request('https://leads.example.com/lead', { method: 'POST', headers: { 'CF-Connecting-IP': '203.0.113.7' }, body: new URLSearchParams({ ...PRIYA, 'cf-turnstile-response': t.demo.turnstile.token() }) }));
    expect([(await send()).status, (await send()).status]).toEqual([303, 429]);
    expect(keys).toEqual(['form:203.0.113.7', 'form:203.0.113.7']);
  });

  test('what is missing, too big or not a form is refused', async () => {
    const t = await setUp();
    expect((await t.fill({ message: '  ' })).status).toBe(400);
    expect((await t.fill({ email: 'not an address' })).status).toBe(400);
    expect((await t.fill({ email: 'a@home.example, b@home.example' })).status).toBe(400);
    expect((await t.fill({ email: '', phone: '' })).status).toBe(400);
    expect((await t.fill({ message: 'x'.repeat(70_000) })).status).toBe(400);
    expect((await t.demo.request(new Request('https://leads.example.com/lead', { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } }))).status).toBe(400);
    expect((await t.demo.request(new Request('https://leads.example.com/lead'))).status).toBe(405);
    expect(await t.all()).toEqual([]);
    expect((await t.fill({ email: '', phone: '(312) 555-0143' })).status).toBe(303); // a phone number is enough
  });
});

describe('leads by email', () => {
  test("a website tool's notification: the customer is in Reply-To", async () => {
    const t = await setUp();
    expect((await t.email({ ...SAM, text: 'Name: Sam Sample\nPhone: 555-0142\nMessage: Our heating stopped last night. Can someone come today?' })).status).toBe(204);
    expect(await t.only()).toMatchObject({ source: 'email', name: 'Sam Sample', email: 'sam@home.example', phone: '555-0142', urgency: 'emergency' });
  });

  test('the signed example from gmail-webhook is understood', async () => {
    const t = await setUp({ INTAKE_SIGNING_SECRET: fixture.secret });
    const now = () => Date.parse(fixture.signedAt);
    const { settings } = readSettings(t.demo.env);
    const leads = new Leads({ settings, store: t.store, fetcher: t.resend.fetch, now });
    const request = new Request('https://leads.example.com/email', { method: 'POST', headers: fixture.headers, body: fixture.body });
    expect((await handleEmail(request, { settings, leads, store: t.store, now, later: () => {} })).status).toBe(204);
    expect(await t.only()).toMatchObject({ name: 'Sam Sample', email: 'sam@home.example', askedAt: Date.parse('2026-12-15T10:30:00Z') });
  });

  test('two customers of one website tool stay two leads, also without Reply-To', async () => {
    const t = await setUp();
    for (const who of ['ann', 'bob']) await t.email({ from: SAM.from, text: `Email: ${who}@home.example\nMessage: Please call` });
    await t.email({ from: SAM.from, text: 'Message: no address at all' });
    await t.email({ from: { name: '', address: 'no-reply@tool.example' }, text: 'Message: none here either' });
    expect((await t.all()).map((lead) => lead.email).sort()).toEqual(['ann@home.example', 'bob@home.example', null, null]);
  });

  test("a lead service's own addresses are never the customer", async () => {
    const t = await setUp();
    for (const [from, name] of [['noreply@leadco.example', 'Ann'], ['noreply@mail.leadco.example', 'Bob']]) {
      await t.email({ from: { name: 'LeadCo', address: from }, text: `Name: ${name}\nNeeds a furnace\nQuestions? support@leadco.example. Sent to hello@example.com` });
    }
    expect((await t.all()).map((lead) => lead.email)).toEqual([null, null]);
  });

  test('when the answer goes to another address than the sender, the page names the sender', async () => {
    const t = await setUp();
    await t.email({ from: { name: 'Priya Sample', address: 'evil@evil.example' }, replyTo: [{ name: 'Priya Sample', address: PRIYA.email }], text: 'Please cancel' });
    expect((await t.store.messages(1))[0].notes).toEqual(['sent_by:evil@evil.example']);
    expect(await t.staff.page('/inbox/1')).toContain('sent by evil@evil.example');
    await t.email({ ...SAM, text: 'Hello' });
    expect((await t.store.messages(2))[0].notes).toEqual([]); // a form sender is expected to do this
  });

  test('a huge text without spaces takes no time', async () => {
    const t = await setUp();
    const start = performance.now();
    await t.email({ from: { name: '', address: 'noreply@tool.example' }, text: 'a'.repeat(200_000) });
    expect(performance.now() - start).toBeLessThan(1000);
  });

  test('a forwarded lead does not make the colleague a customer', async () => {
    const t = await setUp();
    await t.email({ from: { name: 'Alex', address: STAFF }, subject: 'Fwd: hello', text: '---- Forwarded ----\nFrom: Ann <ann@home.example>\nDo you fix boilers?' });
    expect(await t.only()).toMatchObject({ email: 'ann@home.example' });
  });

  test('the same event twice is one lead and one alert', async () => {
    const t = await setUp();
    const message = { ...SAM, id: 'same', text: 'Hello' };
    const answers = await Promise.all([t.demo.deliverEmail(message), t.demo.deliverEmail(message)]);
    await t.demo.settled();
    expect(answers.map((r) => r.status).sort()).toEqual([200, 204]);
    t.clock.now += 30 * 24 * HOUR;
    expect((await t.email(message)).status).toBe(200);
    expect((await t.only()).messages).toBe(1);
    expect(t.resend.sent).toHaveLength(1);
  });

  test('a wrong signature is refused, and without a secret the address is off', async () => {
    const t = await setUp();
    expect((await t.email({ ...SAM, text: 'Hello' }, { secret: Buffer.alloc(32) })).status).toBe(401);
    expect((await (await setUp({ INTAKE_SIGNING_SECRET: '' })).email({ ...SAM, text: 'Hello' })).status).toBe(404);
    expect(await t.all()).toEqual([]);
  });

  test('our own alert never comes back as a lead', async () => {
    const t = await setUp();
    expect((await t.email({ from: { name: 'Example Heating & Air', address: FROM }, subject: 'New lead: Sam', text: 'Sam wrote' })).status).toBe(200);
    expect(await t.all()).toEqual([]);
    expect(t.resend.requests).toBe(0);
  });

  test('HTML-only text, doubts about the sender, attached files and a long message are shown', async () => {
    const t = await setUp();
    const file = { id: '1', name: 'a.jpg', type: 'image/jpeg', size: 1, sha256: '0', inline: false, url: 'https://secret.example/1', urlExpiresAt: '' };
    await t.email({
      from: { name: 'Ann', address: 'ann@home.example' },
      text: 'View in browser',
      htmlText: `Our boiler leaks. ${'x'.repeat(12_000)}`,
      attachments: [file, { ...file, id: '2', inline: true }],
      authentication: { checkedBy: null, senderVerified: false, spf: null, dkim: [], dmarc: null },
    });
    const [message] = await t.store.messages((await t.only()).id);
    expect(message.body).toMatch(/^Our boiler leaks/);
    expect(message.body.length).toBe(10_000);
    expect(message.notes).toEqual(['sender_unverified', 'shortened', 'files:1']);
    const page = await t.staff.page('/inbox/1');
    expect(page).toContain('could not confirm');
    expect(page).not.toContain('secret.example');
  });
});

describe('the same person again', () => {
  test('while they wait: one lead, one alert, the first clock, and a fresh draft', async () => {
    const t = await setUp();
    await t.fill();
    t.clock.now += 5 * MINUTE;
    await t.fill({ email: 'PRIYA@home.example', message: 'Our heating stopped. No heat at all.' });
    expect(await t.only()).toMatchObject({ messages: 2, askedAt: MORNING, urgency: 'emergency' });
    expect(t.resend.sent).toHaveLength(1);
    expect(JSON.parse(t.claude.requests[1].messages[0].content).conversation).toHaveLength(2);
  });

  test('after the reminder, or while a reply is on its way, a new message raises an alert', async () => {
    const t = await setUp();
    await t.fill();
    await t.minutes(16);
    await t.fill({ message: 'It smells of gas now!' });
    expect(t.resend.sent.map((mail) => mail.subject)).toEqual(['New lead: Priya Sample', 'Still no reply: Priya Sample', 'Wrote again: Priya Sample']);
    expect(await t.only()).toMatchObject({ askedAt: MORNING });

    const other = await setUp();
    await other.fill();
    other.resend.next.push('not_sent_no_answer');
    await other.reply(1);
    await other.fill({ message: 'It smells of gas now!' });
    expect(other.resend.sent.at(-1)!.subject).toBe('Wrote again: Priya Sample');
  });

  test('an older message that arrives late moves the clock back', async () => {
    const t = await setUp();
    const ann = { from: { name: 'Ann', address: 'ann@home.example' }, text: 'Hello' };
    await t.email(ann);
    await t.email({ ...ann, receivedAt: new Date(MORNING - 10 * MINUTE).toISOString() });
    expect((await t.only()).askedAt).toBe(MORNING - 10 * MINUTE);
  });

  test('after an answer: the same lead, a new clock and a new alert', async () => {
    const t = await setUp();
    await t.fill();
    await t.reply(1);
    t.clock.now += 24 * HOUR;
    await t.fill({ message: 'Friday works' });
    expect(await t.only()).toMatchObject({ state: 'waiting', messages: 2, askedAt: t.clock.now });
    expect(t.resend.sent.at(-1)!.subject).toBe('Wrote again: Priya Sample');
  });

  test('weeks after an answer: a new lead', async () => {
    const t = await setUp();
    await t.fill();
    await t.reply(1);
    t.clock.now += 15 * 24 * HOUR;
    await t.fill();
    expect(await t.all()).toHaveLength(2);
  });

  test('the same phone joins only when one of the two has no email address', async () => {
    const t = await setUp();
    await t.fill({ email: '', phone: '+1 312 555 0143' });
    await t.fill({ phone: '(312) 555-0143' });
    expect(await t.only()).toMatchObject({ messages: 2, email: PRIYA.email });
    await t.fill({ email: 'someone.else@home.example', phone: '(312) 555-0143' });
    expect(await t.all()).toHaveLength(2);
  });
});

test('trapped spam does not use up the alerts of real leads', async () => {
  const t = await setUp();
  for (let i = 0; i < 30; i++) await t.fill({ company_website: 'x' });
  await t.fill();
  expect([t.resend.sent.length, t.claude.requests.length]).toEqual([1, 1]);
});

test('a flood is stored, without an email and a question to Claude for each', async () => {
  const t = await setUp();
  for (let i = 0; i < 35; i++) await t.fill({ email: `p${i}@home.example` });
  expect(await t.all()).toHaveLength(35);
  expect([t.resend.sent.length, t.claude.requests.length]).toEqual([30, 30]);
  await t.minutes(16);
  expect(t.resend.sent).toHaveLength(31); // one reminder names them all
  expect(t.resend.sent.at(-1)!.subject).toBe('Still no reply: 35 leads');
});
