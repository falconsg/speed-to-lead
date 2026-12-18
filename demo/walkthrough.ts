/** `npm run demo`: one morning of leads at a made-up heating company. */
import type { Lead } from '../src/store/store';
import { staffBrowser } from './browser';
import { Demo, STAFF } from './environment';

const MINUTE = 60_000;
const heading = (text: string) => console.log(`\n${text}\n${'-'.repeat(text.length)}`);
const say = (text: string) => console.log(`  ${text}`);
const quote = (text: string) => text.split('\n').filter(Boolean).forEach((line) => say(`  | ${line}`));

export async function run(): Promise<void> {
  let clock = Date.parse('2026-12-15T09:00:00-06:00');
  const demo = new Demo(undefined, { now: () => clock });
  const { store, resend, claude } = demo;
  const staff = await staffBrowser(demo);
  const realError = console.error;
  console.error = () => {}; // the Worker logs the failures this walkthrough causes on purpose

  let shown = 0;
  const emailsOut = () => {
    const fresh = resend.sent.slice(shown);
    shown = resend.sent.length;
    if (!fresh.length) say('Emails sent: none');
    for (const mail of fresh) say(`Email to ${mail.to.join(', ')}: "${mail.subject}"`);
  };
  const find = async (text: string): Promise<Lead> => {
    const all = (await Promise.all((['waiting', 'answered', 'set_aside', 'trapped'] as const).map((state) => store.leads(state, 100)))).flat();
    return all.find((lead) => `${lead.name} ${lead.email}`.includes(text))!;
  };
  const minutes = async (count: number) => {
    for (let i = 0; i < count; i++) {
      clock += MINUTE;
      await demo.minute();
      await demo.settled();
    }
  };
  const notice = (html: string) => /role="status"><p>([^<]+)/.exec(html)?.[1].replaceAll('&#39;', "'");

  console.log('Example Heating & Air. The people and messages are made up, and nothing leaves this computer.');
  console.log('Target: a reply within 15 minutes.');

  heading('1. 9:00 - A lead from the website form');
  let claudeMayAnswer = () => {};
  claude.hold = new Promise((resolve) => (claudeMayAnswer = resolve));
  await demo.submitForm({ name: 'Priya Sample', email: 'priya@home.example', message: 'Hello, how much is a yearly furnace check? We live in Oak Park.' });
  while (!resend.sent.length) await new Promise((resolve) => setTimeout(resolve, 1));
  say('Claude has not answered yet, and staff are alerted already:');
  emailsOut();
  quote(resend.sent[0].text);
  claudeMayAnswer();
  claude.hold = null;
  await demo.settled();
  const priya = await find('Priya');
  say(`A moment later, Claude's notes: ${priya.service}. Urgency: ${priya.urgency}. "${priya.summary}."`);
  say('And a draft, made only from the facts in the settings:');
  quote(priya.reply!);

  heading('2. 9:04 - A person changes the draft and presses Send, twice');
  await minutes(4);
  const page = `/inbox/${priya.id}`;
  const seen = /name="seen" value="(\d+)"/.exec(await staff.page(page))![1];
  const body = `${priya.reply!.replace('Then we can find a time with you.', 'I have Thursday at 10 or 2 free, if one of those suits you.')}\nAlex`;
  await staff.submit(page, `${page}/reply`, { body, seen });
  const second = await (await staff.submit(page, `${page}/reply`, { body, seen })).text();
  emailsOut();
  say(`Second press: "${notice(second)}"`);

  heading('3. 9:10 - A lead by email, through a website tool');
  await minutes(6);
  const samsEmail = {
    from: { name: 'Website form', address: 'forms@website.example' },
    replyTo: [{ name: 'Sam Sample', address: 'sam@home.example' }],
    subject: 'New request from your website',
  };
  await demo.deliverEmail({ ...samsEmail, text: 'Name: Sam Sample\nPhone: 555-0142\nMessage: Our heating stopped last night. Can someone come today?' });
  await demo.settled();
  const sam = await find('Sam');
  emailsOut();
  say(`Lead: ${sam.name}, ${sam.email}, ${sam.phone}. Urgency: ${sam.urgency}.`);
  say(`Asks: "${sam.questions[0].question}" The facts do not answer that, so the draft leaves it to staff.`);

  heading('4. 9:13 - The same person writes again');
  await minutes(3);
  await demo.deliverEmail({ ...samsEmail, text: 'Name: Sam Sample\nMessage: It is the furnace in the basement, it is about 20 years old. Still no heat.' });
  await demo.settled();
  const merged = await find('Sam');
  say(`Still one lead: ${merged.id === sam.id ? 'yes' : 'no'}. Messages: ${merged.messages}. Waiting since 9:10, not 9:13: ${merged.askedAt === sam.askedAt ? 'yes' : 'no'}.`);
  emailsOut();

  heading('5. 9:25 - Nobody has answered, so the target is missed');
  await minutes(12);
  emailsOut();
  quote(resend.sent.at(-1)!.text);
  await minutes(5);
  say('Five minutes later there is no second reminder:');
  emailsOut();
  await staff.submit(`/inbox/${sam.id}`, `/inbox/${sam.id}/state`, { do: 'phone' });
  say('At 9:30 someone calls Sam and presses "I called them". The clock stops at 20 minutes.');

  heading('6. Spam');
  const refused = await demo.submitForm({ 'cf-turnstile-response': 'made-up', name: 'Bot', email: 'bot@spam.example', message: 'Cheap pills' });
  say(`A program without a valid Turnstile check: refused (${refused.status}), nothing stored.`);
  await demo.submitForm({ name: 'Bot Two', email: 'bot2@spam.example', message: 'Cheap watches', company_website: 'http://spam.example' });
  await demo.settled();
  say(`A program that fills in the hidden field: ${(await find('Bot Two')).state === 'trapped' ? 'kept in the spam trap, nobody is disturbed' : 'missed'}.`);
  emailsOut();
  await demo.submitForm({ name: 'Rick Example', email: 'rick@agency.example', message: 'We can get you on the first page of Google, guaranteed!' });
  await demo.settled();
  const rick = await find('Rick');
  say('A person selling something gets through:');
  emailsOut();
  say(`Claude marks it "probably spam": ${rick.spam ? 'yes' : 'no'}. Draft: ${rick.reply ?? 'none'}.`);
  await staff.submit(`/inbox/${rick.id}`, `/inbox/${rick.id}/state`, { do: 'set_aside' });
  say('Claude cannot remove a lead. A person presses "Not a lead".');

  heading('7. Claude makes up a price');
  claude.next = { reply: 'Hi Lee,\n\nA new furnace is $3,900, and we can install it tomorrow.\n\nExample Heating & Air' };
  await demo.submitForm({ name: 'Lee Example', email: 'lee@home.example', message: 'What does a new furnace cost?' });
  await demo.settled();
  const lee = await find('Lee');
  say(`Draft shown: ${lee.reply ? 'yes' : 'no'}. ${lee.leftOut}`);
  emailsOut();

  heading('8. Claude is not available');
  claude.down = true;
  await demo.submitForm({ name: 'Dana Example', email: 'dana@home.example', message: 'Do you work in Evanston? We need a quote for a new boiler.' });
  await demo.settled();
  const dana = await find('Dana');
  say(`In the inbox: ${dana.state === 'waiting' ? 'yes' : 'no'}. Draft: ${dana.reply ?? 'none yet'}.`);
  emailsOut();
  claude.down = false;
  await minutes(1);
  say(`A minute later Claude is back. Draft: ${(await find('Dana')).reply ? 'yes' : 'none'}.`);

  heading('9. The connection drops while a reply is sent');
  resend.next.push('sent_but_no_answer');
  const danaPage = `/inbox/${dana.id}`;
  await staff.submit(danaPage, `${danaPage}/reply`, { body: 'Hi Dana, yes, we work in Evanston. May I call you about the boiler? - Alex' });
  say(`Right after: ${(await store.messages(dana.id)).at(-1)!.state === 'sending' ? 'nobody knows yet whether it went out, and the page says so.' : 'settled'}`);
  await minutes(2);
  const copies = resend.sent.filter((mail) => mail.to[0] === 'dana@home.example').length;
  say(`The server asked again with the same key. Reply is now: ${(await store.messages(dana.id)).at(-1)!.state}. Copies Dana got: ${copies}.`);
  emailsOut();

  heading('10. How fast were we?');
  const list = await staff.page('/inbox');
  const [typical, within, waiting] = [...list.matchAll(/<b[^>]*>([^<]+)<\/b><span class="soft small">([^<]+)/g)].map((m) => `${m[1]} ${m[2]}`);
  say(`${typical}; ${within}; ${waiting}.`);
  say(/<\/div><p class="soft small">([^<]+)/.exec(list)![1]);

  const toLeads = resend.sent.filter((mail) => !mail.to.includes(STAFF));
  console.log(`\nEmails to leads this morning: ${toLeads.length}. A person pressed Send for each of them.`);
  console.log('To click through the inbox yourself: npm run demo:web\n');
  console.error = realError;
}
