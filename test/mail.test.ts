/** Alerts, reminders and replies on their way out, also when Resend misbehaves. */
import { describe, expect, test } from 'vitest';
import type { Misbehavior } from '../demo/fake-resend';
import { HOUR, MINUTE, MORNING, setUp } from './helpers';

describe('reminders', () => {
  test('one reminder when the target passes, and no more', async () => {
    const t = await setUp();
    await t.fill();
    await t.minutes(14);
    expect(t.resend.sent).toHaveLength(1);
    await t.minutes(1);
    expect(t.resend.sent).toHaveLength(2);
    expect(t.resend.sent[1].subject).toBe('Still no reply: Priya Sample');
    expect(t.resend.sent[1].text).toContain('https://leads.example.com/inbox/1');
    await t.minutes(60);
    expect(t.resend.sent).toHaveLength(2);
  });

  test('leads that are late together share one email', async () => {
    const t = await setUp();
    await t.fill();
    await t.fill({ email: 'sam@home.example', name: 'Sam Sample' });
    await t.minutes(15);
    expect(t.resend.sent.at(-1)!.subject).toBe('Still no reply: 2 leads');
    expect(t.resend.sent).toHaveLength(3);
  });

  test.each(['reply', 'phone', 'set_aside'])('none after: %s', async (what) => {
    const t = await setUp();
    await t.fill();
    if (what === 'reply') await t.reply(1);
    else await t.act(1, what);
    const before = t.resend.sent.length;
    await t.minutes(20);
    expect(t.resend.sent).toHaveLength(before);
  });

  test('a new wait gets a reminder of its own', async () => {
    const t = await setUp();
    await t.fill();
    await t.minutes(15);
    await t.reply(1);
    await t.fill({ message: 'One more question' });
    await t.minutes(15);
    expect(t.resend.sent.filter((mail) => mail.subject.startsWith('Still no reply'))).toHaveLength(2);
  });

  test('the target and the people who get alerts can be set', async () => {
    const t = await setUp({ TARGET_MINUTES: '5', ALERT_EMAILS: 'boss@example.com, desk@example.com' });
    await t.fill();
    await t.minutes(5);
    expect(t.resend.sent.map((mail) => mail.to)).toEqual([1, 2].map(() => ['boss@example.com', 'desk@example.com']));
  });
});

describe('alerts that do not go out', () => {
  test.each(['sent_but_no_answer', 'not_sent_no_answer', 'too_many_requests', 'server_error'] as Misbehavior[])('%s: tried again, and staff get one copy', async (trouble) => {
    const t = await setUp();
    t.resend.next.push(trouble);
    await t.fill();
    await t.minutes(2);
    expect(t.resend.sent).toHaveLength(1);
    expect(t.resend.requests).toBe(2);
  });

  test('a refused alert shows on the inbox page', async () => {
    const t = await setUp();
    t.resend.next.push('domain_not_verified');
    await t.fill();
    const page = await t.staff.page('/inbox');
    expect(page).toContain('An alert email to staff did not go out');
    expect(page).toContain('domain is not verified');
    expect(page).toContain('Priya Sample');
  });

  test('a Worker that dies halfway leaves the alert for the next minute', async () => {
    const t = await setUp();
    const { mail } = await t.store.addLead({
      source: 'form', event: 'e', name: 'Ann', email: 'ann@home.example', phone: null, subject: '', body: 'Hi', messageId: null, notes: [],
      receivedAt: MORNING, now: MORNING, trapped: false, alert: { from: 'a@example.com', to: ['b@example.com'], publicUrl: 'https://leads.example.com' },
    });
    expect(await t.store.claimMail(mail!, t.clock.now)).not.toBeNull(); // and then nothing more
    await t.minutes(1);
    expect(t.resend.sent).toHaveLength(1);
    expect((await t.only()).draftState).toBe('done');
  });
});

describe('a reply', () => {
  test('what the person wrote is sent, from the business, as an answer', async () => {
    const t = await setUp();
    await t.email({ from: { name: 'Ann', address: 'ann@home.example' }, subject: 'RE: Boiler', text: 'Hello?', internetMessageId: '<abc@mail.example>' });
    t.clock.now += 4 * MINUTE;
    expect(await t.notice(await t.reply(1, { body: '  Hi Ann,\r\nyes. ' }))).toBe('Sent.');
    expect(t.resend.sent.at(-1)).toMatchObject({
      from: 'Example Heating & Air <leads@mail.example.com>',
      to: ['ann@home.example'],
      reply_to: 'hello@example.com',
      subject: 'Re: Boiler',
      text: 'Hi Ann,\nyes.',
      headers: { 'In-Reply-To': '<abc@mail.example>', References: '<abc@mail.example>' },
    });
    expect(await t.only()).toMatchObject({ state: 'answered', askedAt: null });
    expect((await t.store.responseTimes(0, 15 * MINUTE, t.clock.now)).waits).toEqual([4 * MINUTE]);
  });

  test('pressing Send twice, at once or later, sends one email', async () => {
    const t = await setUp();
    await t.fill();
    const seen = /name="seen" value="(\d+)"/.exec(await t.staff.page('/inbox/1'))![1];
    const responses = await Promise.all([t.reply(1, { seen }), t.reply(1, { seen })]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 303]);
    expect((await t.reply(1, { seen })).status).toBe(200);
    expect(t.resend.sent).toHaveLength(2); // the alert and the reply
  });

  test('a message that came in meanwhile stops the reply, and keeps what was written', async () => {
    const t = await setUp();
    await t.fill();
    await t.staff.page('/inbox/1');
    const seen = String((await t.store.messages(1)).at(-1)!.id);
    await t.fill({ message: 'Never mind, please do not come' });
    const html = await (await t.reply(1, { seen, body: 'See you <Friday>' })).text();
    expect(html).toContain('Nothing was sent');
    expect(html).toContain('See you &#60;Friday&#62;</textarea>');
    expect(t.resend.sent).toHaveLength(1);
  });

  test('the connection drops after sending: one copy, and the clock stops', async () => {
    const t = await setUp();
    await t.fill();
    t.resend.next.push('sent_but_no_answer');
    expect(await t.notice(await t.reply(1))).toContain('did not confirm');
    expect(await t.staff.page('/inbox/1')).not.toContain('<textarea');
    await t.act(1, 'set_aside');
    await t.minutes(1);
    expect((await t.store.messages(1)).at(-1)!.state).toBe('sent');
    expect(t.resend.sent).toHaveLength(2);
  });

  test('a refused reply goes back into the box, and the lead keeps waiting', async () => {
    const t = await setUp();
    await t.fill();
    t.resend.next.push('domain_not_verified');
    expect(await t.notice(await t.reply(1, { body: 'My words' }))).toContain('refused');
    expect(await t.only()).toMatchObject({ state: 'waiting', askedAt: MORNING });
    expect(await t.staff.page('/inbox/1')).toMatch(/<textarea[^>]*>My words</);
    expect(await t.notice(await t.reply(1, { body: 'My words' }))).toBe('Sent.');
  });

  test('when nobody can say whether it went out, a person decides and nothing is sent by itself', async () => {
    const t = await setUp({ TARGET_MINUTES: '600' });
    await t.fill();
    t.resend.next.push(...Array(7).fill('not_sent_no_answer'));
    await t.reply(1);
    await t.minutes(62);
    expect((await t.store.messages(1)).at(-1)!.state).toBe('unknown');
    const requests = t.resend.requests;
    await t.minutes(30);
    expect(t.resend.requests).toBe(requests);
    expect(await t.staff.page('/inbox/1')).toContain('may or may not have been sent');

    await t.staff.submit('/inbox/1', '/inbox/1/settle', { sent: 'no' });
    expect(await t.notice(await t.reply(1))).toBe('Sent.');
  });

  test('settled as sent: answered at the time it was written', async () => {
    const t = await setUp({ TARGET_MINUTES: '600' });
    await t.fill();
    t.clock.now += MINUTE;
    t.resend.next.push(...Array(7).fill('not_sent_no_answer'));
    await t.reply(1);
    await t.minutes(62);
    await t.staff.submit('/inbox/1', '/inbox/1/settle', { sent: 'yes' });
    expect((await t.only()).state).toBe('answered');
    expect((await t.store.responseTimes(0, 15 * MINUTE, t.clock.now)).waits).toEqual([MINUTE]);
  });

  test('after 23 hours it is never tried again, because the key may be forgotten', async () => {
    const t = await setUp();
    await t.fill();
    t.resend.next.push('sent_but_no_answer');
    await t.reply(1);
    t.clock.now += 23 * HOUR; // the Worker was down
    await t.minutes(1);
    expect((await t.store.messages(1)).at(-1)!.state).toBe('unknown');
    expect(t.resend.sent.filter((mail) => mail.to[0] === 'priya@home.example')).toHaveLength(1);
  });

  test('an old unclear reply that turns out to be sent does not answer a newer question', async () => {
    const t = await setUp({ TARGET_MINUTES: '600' });
    await t.fill();
    await t.reply(1);
    t.resend.next.push(...Array(7).fill('not_sent_no_answer'));
    await t.reply(1, { body: 'One more thing' });
    await t.minutes(62);
    const asked = t.clock.now;
    await t.fill({ message: 'A new question' });
    await t.staff.submit('/inbox/1', '/inbox/1/settle', { sent: 'yes' });
    expect(await t.only()).toMatchObject({ state: 'waiting', askedAt: asked });
    expect((await t.store.responseTimes(0, MINUTE, t.clock.now)).waits).toEqual([0]);
  });

  test('an address that staff typed is kept, so the answer joins this lead', async () => {
    const t = await setUp();
    await t.fill({ email: '', phone: '(312) 555-0143' });
    await t.reply(1, { to: 'Found@home.example' });
    await t.email({ from: { name: '', address: 'found@home.example' }, text: 'Thanks' });
    expect(await t.only()).toMatchObject({ email: 'found@home.example', messages: 2 });
  });

  test('something new while the reply is on its way keeps its own clock', async () => {
    const t = await setUp();
    await t.fill();
    t.resend.next.push('not_sent_no_answer');
    await t.reply(1);
    t.clock.now += 30_000;
    const asked = t.clock.now;
    await t.fill({ message: 'And one more thing' });
    await t.minutes(1);
    expect(await t.only()).toMatchObject({ state: 'waiting', askedAt: asked });
  });

  test('a wrong address, no text or too much text sends nothing', async () => {
    const t = await setUp();
    await t.fill();
    for (const [field, value] of [['to', 'a@home.example, b@home.example'], ['to', ''], ['body', ' '], ['body', 'x'.repeat(5001)]]) {
      expect((await t.reply(1, { [field]: value })).status).toBe(200);
    }
    expect(t.resend.sent).toHaveLength(1);
  });
});
