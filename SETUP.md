# Setup

Plan about two hours, plus some waiting for the email domain to be checked.

You need:

- a Cloudflare account with your domain on it. Use the Workers Paid plan, $5 a month: the free plan allows only 10 ms of computing per request, and we haven't measured whether that is enough
- a [Resend](https://resend.com) account, to send email
- a Google Cloud project, for staff sign-in
- a Claude API key
- Node 22.19 or newer

The examples use `your-company.com`. Replace it with your own domain.

## 1. Get the code

```bash
git clone https://github.com/falconsg/speed-to-lead.git
```

```bash
cd speed-to-lead
```

```bash
npm ci
```

```bash
npx wrangler login
```

## 2. Choose its address

Pick an address on your domain that is not in use yet, such as `leads.your-company.com`.
In `wrangler.jsonc`, uncomment the `routes` line and replace `leads.example.com` with it.
Put the same address in `PUBLIC_URL`, starting with `https://`.

```bash
npx wrangler deploy
```

Open `https://leads.your-company.com/inbox`.
It should say "Setup is not finished" and list what is missing.
Until that list is empty, the app takes no leads.

## 3. Resend, for sending email

1. In Resend, add a domain. Use a subdomain only for this, such as `mail.your-company.com`. Your normal email then stays as it is.
2. Resend shows a few DNS records. Add exactly those where your domain's DNS is managed, and wait until Resend says the domain is verified.
3. Create an API key with **Sending access**, limited to that domain. It can send from this domain and can't read anything. This is `RESEND_API_KEY`.

Choose a sender on that subdomain, such as `leads@mail.your-company.com`.
This is `FROM_EMAIL`.
It needs no mailbox, because answers go to `REPLY_TO`.

## 4. Turnstile, against spam

In the Cloudflare dashboard, open **Turnstile** and add a widget.
Enter the address of your **website**, where the form will be, and choose the **Managed** mode.

You get two keys:

- The **site key** goes into the form, in step 9. It is not secret.
- The **secret key** is `TURNSTILE_SECRET_KEY`.

## 5. Google sign-in for staff

In [Google Cloud](https://console.cloud.google.com), set up the OAuth consent screen and create an OAuth client of type **Web application**.
Add this redirect address: `https://leads.your-company.com/login/callback`.
You get `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

If all your staff have accounts in your Google Workspace, set the audience to **Internal**.
Otherwise choose **External** and publish the app, or only the test users you list can sign in.

The app asks Google only for `openid` and `email`, to learn who is signing in.
It gets no access to anyone's mail, files or calendar.

## 6. Claude

Create an API key in the [Claude Console](https://platform.claude.com), in a workspace of its own with a spending limit.
This is `ANTHROPIC_API_KEY`.
The key lets the app send leads to Claude to be read, and nothing else here uses it.

The default model is `claude-opus-5-5`.
To pay less, set `CLAUDE_MODEL` to `claude-haiku-5-5`, and compare both on a few of your own leads first.
Any model you choose must support [structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs) and [effort](https://platform.claude.com/docs/en/build-with-claude/effort).

## 7. Leads by email (skip this if you only use the form)

Use this if leads arrive in a mailbox: from people who write to you, from your current website form, or from a lead service.
It needs Google Workspace.

1. Set up [gmail-webhook](https://github.com/falconsg/gmail-webhook) with its own `SETUP.md`. Its Gmail filter decides which emails count as leads, so let it label only those.
2. Give it a route with the `url` `https://leads.your-company.com/email`.
3. Make one signing secret, and set it in both places. Here it is `INTAKE_SIGNING_SECRET`.

```bash
node -e "console.log('whsec_' + require('crypto').randomBytes(32).toString('base64'))"
```

If a website form or a lead service sends these emails, put its sender address in `FORM_SENDERS`.
**This matters:** otherwise the app may take that address for the customer, and put all its leads together as one person.
Also add any other address of theirs that appears in every email, such as a support address in the footer.

## 8. Settings

In `wrangler.jsonc`:

| Setting | Value |
| --- | --- |
| `BUSINESS` | Your name, phone number and facts, see below |
| `TARGET_MINUTES` | How fast you want to answer, 1 to 1440. Default 15 |
| `PUBLIC_URL` | The address from step 2 |
| `FROM_EMAIL` | The sender from step 3 |
| `REPLY_TO` | The mailbox where customers' answers should arrive. Must differ from `FROM_EMAIL` |
| `STAFF_EMAILS` | Google accounts that may open the inbox, separated by commas |
| `ALERT_EMAILS` | Who gets alerts and reminders. Empty: everyone in `STAFF_EMAILS` |
| `FORM_SENDERS` | See step 7, or empty |
| `TIME_ZONE` | Such as `America/Chicago`, from [this list](https://en.wikipedia.org/wiki/List_of_tz_database_time_zones) |
| `CLAUDE_MODEL` | See step 6 |

**The facts** are all that Claude knows about your business, so take some time for them.
Write each one as a full sentence, as in [demo/business.json](demo/business.json).
Cover what you do, what you don't do, where you work, your opening hours, and prices you are happy to state in writing.
Leave out anything that changes often.

Then set the secrets one at a time.
Each command asks for the value:

```bash
npx wrangler secret put RESEND_API_KEY
```

```bash
npx wrangler secret put TURNSTILE_SECRET_KEY
```

```bash
npx wrangler secret put GOOGLE_CLIENT_ID
```

```bash
npx wrangler secret put GOOGLE_CLIENT_SECRET
```

```bash
npx wrangler secret put ANTHROPIC_API_KEY
```

```bash
npx wrangler secret put COOKIE_KEY
```

```bash
npx wrangler secret put INTAKE_SIGNING_SECRET
```

Skip the last one if you skipped step 7.
Make the value for `COOKIE_KEY`, which protects the sign-in, with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

Put the settings online:

```bash
npx wrangler deploy
```

The inbox page should now let you sign in.

## 9. Put the form on your website

Copy [website/contact-form.html](website/contact-form.html) into your contact page.
Change the two marked places: the address from step 2 and the site key from step 4.
Keep the names of the fields and the hidden one as they are.

If your website doesn't accept HTML, keep the form you have and use step 7.

## 10. Check it

Cloudflare can take up to 15 minutes to start the job that runs every minute.
Use an email address that is **not** in your settings as the customer.

- [ ] Send the form. You see the thank-you page, and the alert arrives within a minute and not in spam.
- [ ] Open the link in the alert. After signing in you land on that lead, and a draft shows up within half a minute.
- [ ] Read the draft. Every fact in it is true, and it promises nothing.
- [ ] Change the draft and send it. It arrives as you wrote it, and not in spam. Answer it: the answer arrives in `REPLY_TO`.
- [ ] Ask for something your facts don't cover, such as a discount. The draft doesn't answer it.
- [ ] Send two messages from the same address. They show up as one lead, with one alert.
- [ ] Wait until a lead passes the target. One reminder arrives.
- [ ] With step 7: let an email lead come in. The **customer's** address is under "To", not the form tool's. Do this with two different customers; they must be two leads. If not, look at which address was used, and add it to `FORM_SENDERS`.
- [ ] Sign in with a Google account that isn't on the list. It is refused.
- [ ] Open the page on your phone.

Repeat the draft checks with ten or so real questions from the past before you rely on them.

If something doesn't work, the inbox page names wrong settings and alerts that didn't go out.
For anything else, look at the log:

```bash
npx wrangler tail
```

## What it costs to run

US prices, read in December 2026:

| | Price |
| --- | --- |
| [Cloudflare](https://developers.cloudflare.com/workers/platform/pricing/) | $5 a month for the Workers Paid plan. Turnstile is free |
| [Resend](https://resend.com/pricing) | Free up to 3,000 emails a month and 100 a day, then $20 a month for 50,000. Count two to three emails for each lead |
| [Claude](https://platform.claude.com/docs/en/about-claude/pricing) | One to two cents for each lead with the default model, by our estimate |
