# Speed to lead

This small app helps a local business improve its speed to lead: the time between someone asking about your services and your first answer.
It takes new requests from your website form or your email and alerts your staff at once.
Claude drafts a reply, and a person checks it, changes it and presses Send.

A timer shows how long each person has been waiting.
If nobody has answered by the time you set, staff get a reminder.

Nothing goes to a customer by itself, not even a "we got your message".

Made by Falcon Software Group ([falconsg.com](https://falconsg.com)).
Not affiliated with Resend, Cloudflare, Google or Anthropic.
All names, prices and messages in this repository are made up.

## When you don't need this

Many tools already answer new leads by themselves.
Check what you pay for first:

- **You want an instant automatic email.** HubSpot's free forms can [send one follow-up email](https://knowledge.hubspot.com/forms/form-automations) to everyone who fills them in.
- **You want texts and calls to go out automatically.** HighLevel can [email, text or start a call](https://www.gohighlevel.com/post/engage-leads-form) when a form comes in.
- **You want AI to talk to customers without a person.** HubSpot has a [customer agent](https://knowledge.hubspot.com/customer-agent/deploy-the-customer-agent-to-channels) for forms, email and chat. Jobber has an [AI receptionist](https://www.getjobber.com/features/ai-receptionist) for calls and texts, and Housecall Pro [answers website chat](https://help.housecallpro.com/en/articles/12453258-csr-ai-chat-answering).

Those are finished products with support, and the better choice if an automatic answer is fine for you.

This project is for a business without such a system that wants a person behind every reply, because a wrong price or promise costs more than a minute of checking.

## Try it in one minute

You need no accounts, keys or cloud.
It runs the real server code on your computer, against simulated services.
It needs [Node](https://nodejs.org) 22.19 or newer.

```bash
git clone https://github.com/falconsg/speed-to-lead.git
cd speed-to-lead
npm install
npm run demo        # ten short scenes in the terminal
npm run demo:web    # the inbox, at http://localhost:8791/inbox
```

The browser demo also has a made-up business website with the form, at http://localhost:8791/website.
Use Chrome, Edge or Firefox.
Safari may refuse the demo's sign-in cookie, because the demo runs without https.

![The list of leads, with a timer for each one and the reply times at the top](docs/inbox.png)

![One lead, with what Claude picked out and its draft reply](docs/lead.png)

## What it does and doesn't do

| It does | It doesn't |
| --- | --- |
| Take leads from a form on your website, and from email | Take leads from calls, texts, chat or social media |
| Alert staff by email, with a link, without waiting for Claude | Send texts or push messages |
| Pick out the name, phone, service, urgency and questions | Promise that this is always right |
| Draft a reply from the facts you wrote down | Know your calendar, or set prices and appointments |
| Let a person edit and send the reply | Send anything to a customer by itself |
| Remind staff once when a lead passes your target time | Know your opening hours; the timer runs day and night |
| Put repeat messages from the same person together | Replace a CRM |
| Show your real reply times for the last 30 days | Include leads that nobody has answered yet in those times |

## What happens step by step

```mermaid
flowchart TD
  A[Website form] --> S{Spam check}
  S -->|passed| C[The lead is stored and its timer starts]
  B[Email, through gmail-webhook] --> C
  C --> D[Staff get an alert at once]
  C --> E[Claude picks out the details and drafts a reply]
  D --> F[A person checks, edits and presses Send]
  E --> F
  F --> H[The timer stops]
  C -->|target time passes| G[Staff get one reminder]
  G --> F
```

**What does Claude do?**
It reads the conversation and fills in a form: name, phone, service wanted, urgency, questions, and a draft reply.
It may only use the business facts in your settings, such as "A repair visit costs $89".
Questions your facts don't answer are marked, and the draft leaves them to you.

**What if Claude makes something up?**
A second check in plain code compares the draft with your facts.
If it finds a price, a link or a number that doesn't come from them, the draft is left out and the page says why.
A number the customer wrote, such as a house number, may be repeated, but it is pointed out next to the draft.
So are words such as "tomorrow" or "guarantee".
The check can't catch everything, for example prices written as words in other languages, so a person still has to read the draft.

**What if Claude is down?**
The alert has already gone out, and the lead is in the inbox.
Claude is asked up to three times, a minute or so apart.
After that, staff write the reply themselves.

**Who counts as the same person?**
Someone with the same email address, or with the same phone number if one of the two messages has no email address.
A repeat joins a lead that still waits, or one from the last 14 days.
The timer keeps running from the oldest message without an answer.
Staff get no second alert for a repeat while the first reminder is still to come; after it, every new message raises an alert again.

**What stops the timer?**
A reply you send here, or the buttons **I called them** and **Not a lead**.
A reply you send from your own mailbox doesn't, so press a button as well.

## How it avoids sending twice

Emails go out through [Resend](https://resend.com).
We chose email over texting because business texting in the US needs a registration first.
We chose Resend because each email can carry [a key of its own](https://resend.com/docs/dashboard/emails/idempotency-keys): if the same key arrives again within 24 hours, Resend doesn't send a second copy.

- **Double clicks.** Pressing Send twice, or two people pressing it at once, sends one email.
- **A new message while you type.** If the customer writes again before you press Send, nothing goes out. You see the new message first, and what you wrote is kept.
- **Lost connections.** The app asks again with the same key for about an hour. If it is still unclear, it stops and asks a person to look in Resend.

## Security

- The website form is protected by [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/), a hidden field that only programs fill in, and a limit of 10 messages a minute per visitor.
- When more than 30 messages come in within an hour, the rest are stored without an alert or a draft each. This way a flood can't fill your mailbox or run up your Claude bill. They are in the inbox, and the reminder says how many are waiting.
- Emailed leads must carry a valid signature from gmail-webhook, or they are refused.
- Staff sign in with Google. Only the addresses on your list get in, and the list is checked on every request.
- What customers write is treated as data. Claude gets it as data, has no tools and can't send anything. The page shows it as plain text.
- Email addresses are not passed to Claude, unless they are in the message itself.
- The activity list records who sent, settled or set aside what.

**One thing to know:** if you give an AI assistant control of a browser where staff are signed in, it could press Send itself.
Use the inbox from a browser your assistant doesn't control.

## Limits

**This has only been tested against the simulated Resend, Turnstile, Claude, Google sign-in and email deliveries in this repository. No real email was sent and the real Claude was not asked.**
The simulations follow the vendors' documentation, linked below.
The tests cover the rules above, and one test runs the built server in Cloudflare's own runtime on a laptop.
The simulated Claude follows a few fixed rules, so the demo shows how leads move and not how well Claude writes.
Follow the test list in [SETUP.md](SETUP.md) before you rely on it.

- "Sent" means that Resend accepted the email. If it bounces, you see that in Resend and not here.
- Whether a sender is who they claim to be is checked by Google and passed on by gmail-webhook. That has not been tested with real Gmail. When it can't be confirmed, or the answer would go to another address than the sender's, the page says so.
- Claude can miss an emergency. Don't present the form as an emergency line.
- Anyone can type someone else's email address into a form, and their message then joins that person's lead. Read before you reply.
- If Turnstile is down, leads are taken without that check and marked.
- "I called them" counts the moment of the click, not of the call.
- Automatic answers such as "I'm on holiday" can come back in as a new message from that person.
- The website form needs a site that lets you paste HTML. Otherwise keep your current form and use the email route.
- Leads are kept indefinitely. There is no button to delete one.
- One business and one inbox.

What we couldn't confirm in the documentation:

- The exact shape of Resend's error messages. The app works by the status number and shows the message only if there is one.
- Whether Cloudflare's free plan, with 10 ms of computing per request, is enough. Plan for the paid plan.

## How it's built

TypeScript on Cloudflare Workers.
A Durable Object with SQLite holds the leads, timers and outgoing email.

| Path | Purpose |
| --- | --- |
| `src/leads.ts` | The rules: what happens to a new lead, every minute, and when a person answers |
| `src/intake/` | The website form and the emailed leads |
| `src/draft.ts`, `src/draft-check.ts` | What Claude is asked, and the check of its draft |
| `src/mail.ts`, `src/alerts.ts` | Sending with Resend, and the alerts to staff |
| `src/store/` | Storage, with the steps that must happen at once |
| `src/web/` | Sign-in and the inbox |
| `website/contact-form.html` | The form to paste into your website |
| `demo/` | The simulated services, the walkthrough and the local page |
| `test/` | The tests |

```bash
npm run check   # types, tests, and one full run in Cloudflare's runtime
```

Emailed leads arrive through [gmail-webhook](https://github.com/falconsg/gmail-webhook), our project that watches a Gmail label.
`src/intake/email-intake.ts` is a copy of its contract, version 1.0.

The documentation it was built from:

- Resend: [sending](https://resend.com/docs/api-reference/emails/send-email), [idempotency keys](https://resend.com/docs/dashboard/emails/idempotency-keys), [errors](https://resend.com/docs/api-reference/errors)
- Turnstile: [checking a visitor on the server](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)
- Claude: [structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)

## Use it for real

[SETUP.md](SETUP.md) has the steps.
Plan about two hours.

Licensed under [Apache 2.0](LICENSE).
