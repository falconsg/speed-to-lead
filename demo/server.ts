/**
 * `npm run demo:web`: the real inbox page on this computer, with a made-up heating
 * company and its website. Google sign-in is skipped here, in the demo only.
 */
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { redirect } from '../src/web/cookies';
import { staffBrowser } from './browser';
import { Demo } from './environment';

const PORT = Number(process.env.PORT ?? 8791);
const ORIGIN = `http://localhost:${PORT}`;
const MINUTE = 60_000;

async function toRequest(message: IncomingMessage): Promise<Request> {
  const chunks: Buffer[] = [];
  for await (const chunk of message) chunks.push(chunk as Buffer);
  const headers = new Headers();
  for (const [name, value] of Object.entries(message.headers)) if (value) headers.set(name, String(value));
  const hasBody = message.method !== 'GET' && message.method !== 'HEAD';
  return new Request(ORIGIN + message.url, { method: message.method, headers, ...(hasBody ? { body: Buffer.concat(chunks) } : {}) });
}

/** The form from website/contact-form.html, with a pretend Turnstile. */
function website(demo: Demo): Response {
  const form = readFileSync('website/contact-form.html', 'utf8')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script.*<\/script>/, '')
    .replace('https://leads.example.com/lead', '/lead')
    .replace(/<div class="cf-turnstile".*<\/div>/, `<input type="hidden" name="cf-turnstile-response" value="${demo.turnstile.token()}">`);
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Example Heating &amp; Air</title>
<style>body{font:17px/1.5 Georgia,serif;max-width:520px;margin:0 auto;padding:32px 20px;color:#2b2320;background:#fffaf3}label{font-weight:bold}
input:not([type=hidden]),textarea{font:inherit;width:100%;box-sizing:border-box;padding:10px;border:1px solid #b9a893;border-radius:4px;background:#fff;color:inherit}button{font:inherit;padding:10px 26px;background:#a4411c;color:#fff;border:0;border-radius:4px;cursor:pointer}
.demo{font:14px/1.5 system-ui,sans-serif;color:#6b5d54}</style></head>
<body><h1>Example Heating &amp; Air</h1><p>Furnaces, boilers and air conditioners in Chicago, Oak Park and Evanston.</p>${form}
<p class="demo">A made-up website for the demo. What you send shows up in the <a href="/inbox">staff inbox</a>.</p></body></html>`,
    { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
  );
}

export async function run(): Promise<void> {
  const demo = new Demo(ORIGIN);
  await seed(demo);
  let printed = demo.resend.sent.length;
  const printEmails = () => {
    for (; printed < demo.resend.sent.length; printed++) {
      const { to, subject, text } = demo.resend.sent[printed];
      console.log(`\nPretend email to ${to.join(', ')}: ${subject}\n${text.replace(/^/gm, '  | ')}`);
    }
  };

  const server = createServer(async (message, reply) => {
    try {
      const request = await toRequest(message);
      const { pathname, searchParams } = new URL(request.url);
      let response: Response;
      if (message.headers.host !== `localhost:${PORT}`) {
        response = new Response(`This demo only answers on ${ORIGIN}`, { status: 421 });
      } else if (pathname === '/login') {
        const lead = /^\d+$/.exec(searchParams.get('lead') ?? '')?.[0];
        response = redirect(lead ? `/inbox/${lead}` : '/inbox', [await demo.signIn()]);
      } else if (pathname === '/website') {
        response = website(demo);
      } else {
        response = await demo.request(request);
        await demo.settled();
      }
      printEmails();
      for (const [name, value] of response.headers) if (name !== 'set-cookie') reply.setHeader(name, value);
      reply.setHeader('set-cookie', response.headers.getSetCookie());
      reply.writeHead(response.status).end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      console.error(error);
      reply.writeHead(500).end('Demo error');
    }
  });
  server.listen(PORT, 'localhost', () => {
    console.log(`Staff inbox:  ${ORIGIN}/inbox`);
    console.log(`Website form: ${ORIGIN}/website`);
    console.log('Everything is made up and forgotten when you stop it (Ctrl+C). Emails are only printed here.');
  });
  // The job that runs every minute in production runs here too, so reminders show up.
  setInterval(() => void demo.minute().then(printEmails, console.error), MINUTE);
}

/** The last day at Example Heating & Air. */
async function seed(demo: Demo): Promise<void> {
  const { claude, store } = demo;
  const start = Date.now();
  const at = async (minutesAgo: number, event: () => Promise<unknown>) => {
    demo.now = () => start - minutesAgo * MINUTE;
    await event();
    await demo.settled();
    await demo.minute();
  };
  const realError = console.error;
  console.error = () => {}; // some things go wrong on purpose
  const staff = await staffBrowser(demo);
  const answer = async (name: string, body: string | null, action: Record<string, string> = {}) => {
    const { id } = (await store.leads('waiting', 100)).find((lead) => lead.name === name)!;
    const path = `/inbox/${id}`;
    if (body) await staff.submit(path, `${path}/reply`, { body });
    else await staff.submit(path, `${path}/state`, action);
  };

  await at(1500, () => demo.submitForm({ name: 'Jordan Example', email: 'jordan@home.example', phone: '(312) 555-0148', message: 'Can I get the yearly service for my furnace before the holidays?' }));
  await at(1494, () => answer('Jordan Example', 'Hi Jordan,\n\nYes, a yearly furnace check costs $129. I have Friday at 9 or Monday at 2. Which one suits you, and what is the address?\n\nAlex, Example Heating & Air'));
  await at(1320, () => demo.submitForm({ name: 'Robin Sample', email: 'robin@home.example', phone: '(312) 555-0149', message: 'The heat pump makes a loud noise. Please call me.' }));
  await at(1309, () => answer('Robin Sample', null, { do: 'phone' }));
  await at(300, () => demo.submitForm({ name: 'Casey Example', email: 'casey@home.example', message: 'Do you also clean air ducts?' }));
  await at(262, () => answer('Casey Example', 'Hi Casey,\n\nSorry, we do not clean ducts. I hope you find someone soon.\n\nAlex, Example Heating & Air'));
  await at(200, () => demo.submitForm({ name: 'Rick Example', email: 'rick@agency.example', message: 'We can get you on the first page of Google, guaranteed!' }));
  await at(195, () => answer('Rick Example', null, { do: 'set_aside' }));
  await at(90, () => demo.submitForm({ name: 'Win Big', email: 'bot@spam.example', message: 'Cheap watches, click now', company_website: 'http://spam.example' }));

  const sam = { from: { name: 'Website form', address: 'forms@website.example' }, replyTo: [{ name: 'Sam Sample', address: 'sam@home.example' }], subject: 'New request from your website' };
  await at(26, () => demo.deliverEmail({ ...sam, text: 'Name: Sam Sample\nPhone: 555-0142\nMessage: Our heating stopped last night. Can someone come today?' }));
  await at(21, () => demo.deliverEmail({ ...sam, text: 'Name: Sam Sample\nMessage: It is the furnace in the basement, it is about 20 years old. Still no heat.' }));
  await at(12, () =>
    demo.deliverEmail({
      from: { name: 'Lee Example', address: 'lee@home.example' },
      subject: 'New furnace',
      text: 'Hello,\n\nwe would like a quote for a new furnace. The house is from 1962. What does a quote cost, and do you offer financing?\n\nLee Example',
      authentication: { checkedBy: 'mx.google.com', senderVerified: false, spf: null, dkim: [], dmarc: null },
    }),
  );
  claude.next = { reply: 'Hi Dana,\n\nA new boiler is $4,200.\n\nExample Heating & Air' };
  await at(8, () => demo.submitForm({ name: 'Dana Example', email: 'dana@home.example', message: 'Do you work in Evanston? What does a new boiler cost?' }));
  await at(3, () => demo.submitForm({ name: 'Priya Sample', email: 'priya@home.example', message: 'Hello, how much is a yearly furnace check? We live in Oak Park.' }));
  console.error = realError;
  demo.now = Date.now;
}
