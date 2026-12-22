<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/pointman-logo-on-dark.svg">
    <img src="assets/brand/pointman-logo.svg" alt="Pointman" width="220">
  </picture>
</p>

<p align="center"><b>Outbound that does the legwork. You still press send.</b><br>An AI sales development rep you run yourself. Pointman reads each prospect's website, writes a short email in your voice with Claude, and lines it up for you to approve. Approved emails go out from your own mailbox on a schedule, and a reply stops the follow-ups.</p>

<p align="center">
  <a href="https://amancollective.github.io/pointman/app/"><b>Try the demo</b></a> ·
  <a href="#install-it">Install it</a> ·
  <a href="#set-it-up">Set it up</a> ·
  <a href="#what-it-wont-do">What it won't do</a>
</p>

![Pointman's Today page for a made-up bookkeeping firm: 4 emails to approve and 1 LinkedIn to-do. The first is a follow-up to Lena Sorensen at Bright Hollow, in the same thread as the first email. The second, to Priya Raman at Copperline Digital, was written from her company's website, which it quotes. Each shows the signature, postal address and unsubscribe line that will be added, and buttons to approve, save, skip the step or stop.](docs/example.png)

## What it does

1. **Prospects.** Add people one by one or import a CSV from Apollo, a spreadsheet or anything else: email, name, company, job title, website and LinkedIn profile.
2. **Sequences.** The steps each person goes through, with the days to wait between them. An email step is either written by Claude for each person from a short brief ("Short first email. Mention one thing from their site, then ask if month-end is a headache."), or your own template with `{{first_name}}`, `{{company}}`, `{{opener}}` and other fields. A LinkedIn step is a to-do for you.
3. **Research.** When an email is due, Pointman reads the prospect's home page (their website, or their work email's domain). Claude writes from that page, your offer, your notes on them and the step's brief, and is told to use only those facts. The draft shows which facts it used, and says when the website couldn't be read or there wasn't much to go on.
4. **Your approval.** Every email waits on **Today**. Change the subject or the words, then **Approve**, **Skip this step** or **Stop** for that person. Nothing is sent until you approve it.
5. **Sending.** Approved emails go out from your own mailbox (SMTP), in the order you approved them, inside your sending hours, a few minutes apart, up to a daily limit. Follow-ups go as replies in the same thread. Pointman adds your signature, your postal address, an unsubscribe link and the one-click unsubscribe headers (RFC 8058) to every email.
6. **Stopping.** A reply ends that person's sequence. Mark it yourself, let Pointman read your inbox over IMAP every 10 minutes (read-only: it doesn't mark, move or delete anything), or send replies from your other tools to a small API. Bounces and unsubscribes put the address on your do-not-contact list; unsubscribes stay there for good.
7. **LinkedIn by hand.** LinkedIn steps come to you on **Today** with a link to the profile. Do them yourself and press **Done**, and the sequence moves on.

**Tested how.** Sequences and templates, research from a page, drafting, approval, the sending schedule (hours, gaps, the daily limit, approval order), threading, the footer and unsubscribe links, one-click unsubscribe, bounces, reading an inbox (against a pretend IMAP server), the events API, imports and the dashboard are tested in [test/](test/), with a stand-in for Claude, pretend websites and a sender that records instead of sending. **It hasn't been run against a real mail server, inbox or the Claude API yet.** Please [open an issue](https://github.com/amancollective/pointman/issues) with what you find.

[Try the demo](https://amancollective.github.io/pointman/app/). It runs the real code in your browser, with a made-up bookkeeping firm writing to agency owners, nine prospects and a week of emails, a reply and an unsubscribe. Approve an email and press **Run now**, which moves the demo's clock on. Nothing is sent, and the demo's emails come from a stand-in that writes from the website's description, not from Claude.

## Install it

You need [Node.js](https://nodejs.org) 22 or newer.

```bash
git clone https://github.com/amancollective/pointman.git
cd pointman
npm ci
npm start
```

Open [http://localhost:8080](http://localhost:8080). Without a password, the dashboard only answers on that computer. To send, Pointman also needs `POINTMAN_PUBLIC_URL`: the https address where people can reach the unsubscribe page.

**On Render:** fork this repository, then in [Render](https://render.com) choose **New**, then **Blueprint**, and pick your fork. Set `POINTMAN_PUBLIC_URL` to the address Render gives you. Your data is kept on a disk, which needs one of Render's paid plans. Sign in with the `POINTMAN_PASSWORD` that Render made for you, under **Environment**.

**With Docker:**

```bash
docker build -t pointman .
docker run -d -p 8080:8080 -v pointman-data:/data \
  -e POINTMAN_PASSWORD='choose-a-long-password' \
  -e POINTMAN_PUBLIC_URL='https://outbound.example.com' \
  pointman
```

## Set it up

1. **You,** under **Settings**: your name, company, what you offer in a few plain sentences, how you write, and your postal address.
2. **Your mailbox:** SMTP server, port, user name, password and From address. For Gmail and Google Workspace, use `smtp.gmail.com`, port 587 and an [app password](https://support.google.com/accounts/answer/185833). Send yourself a test. Use a domain with SPF, DKIM and DMARC set up; many people send cold email from a second domain so their main one is protected.
3. **When to send:** days, hours, time zone, the most emails a day (new mailboxes do best with 20 to 30) and minutes between emails.
4. **Claude:** an API key from the [Anthropic Console](https://console.anthropic.com) and the model ID you want, from [Anthropic's models page](https://docs.anthropic.com/en/docs/about-claude/models). Each email Claude writes is one request on your account. Without a key, Claude steps come to you empty, to write yourself.
5. **Replies (optional):** your inbox's IMAP server (port 993), user name and password, and tick **Watch my inbox**.
6. **A sequence** under **Sequences**, then **Prospects**: pick people and press **Start sequence**. Their first step appears on **Today**.

**Replies and bounces from your other tools:**

```bash
curl -X POST https://<your Pointman>/api/v1/events \
  -H "Authorization: Bearer $POINTMAN_KEY" \
  -H "Content-Type: application/json" \
  -d '{"type": "reply", "email": "dana@example.com"}'
```

`type` is `reply`, `bounce` or `unsubscribe`. Send `{"events": [...]}` for up to 500 at once. The key is under **Settings**.

## What it won't do

- **It won't send anything you haven't approved.** There's no setting for that.
- **It doesn't touch LinkedIn.** No sign-in, no automation, no scraping. LinkedIn steps are yours to do.
- **It doesn't find or buy contact data.** You bring your prospects.
- **It doesn't make things up on purpose.** Claude is told to use only the prospect's website, your offer and your notes. It can still get things wrong, which is why you read each email.

**Before you send,** check the rules where you and they are. Cold email to businesses is allowed in many places with conditions: in the US, CAN-SPAM asks for your postal address, a working unsubscribe and honest subject lines; in Canada, CASL needs consent in most cases; in the EU and UK, GDPR and e-privacy rules apply to people's work emails. Pointman adds the address and unsubscribe, keeps unsubscribed people off for good, and leaves the rest to you.

## Settings

| Setting | What it does |
| --- | --- |
| `POINTMAN_PASSWORD` | Your dashboard password. Needed on any server. |
| `POINTMAN_PUBLIC_URL` | The https address of this server, for unsubscribe links. Pointman sends nothing without it. |
| `POINTMAN_SECRET` | Optional. Encrypts your mail passwords and Claude key, and signs sign-ins and unsubscribe links. Without it Pointman makes one and keeps it in the data folder. |
| `POINTMAN_DATA_DIR` | Where everything is kept. Default `./data`. |
| `POINTMAN_TRUST_PROXY` | Set to `1` behind a proxy such as Render's. |
| `PORT`, `HOST` | Where to listen. Default `127.0.0.1:8080`; use `HOST=0.0.0.0` on a server. |

**What's kept.** In the data folder, `pointman.json` holds your prospects, the text of their home pages, your sequences, drafts and sent emails, the do-not-contact list and your settings, with your mail passwords and Claude key encrypted. It's personal data about the people you write to, so keep it private and delete people you no longer need. When Claude writes, the prospect's details and website text go to Anthropic's API under your account.

## Making changes

```bash
npm test        # sequences, approval, sending, replies and unsubscribes
npm run build   # copy src/ into the demo after you change it
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Want help?

Pointman is made by **Aman Dudeja**. To get it set up with your mailbox and your first sequence, get in touch at **[amandudeja.com](https://amandudeja.com)**.

## Licence

Pointman is released under the [GNU Affero General Public Licence, version 3](LICENSE). If you offer a changed version to others as a service, you must share your changes under the same licence.

The fonts are under the SIL Open Font Licence (see [site/fonts](site/fonts/README.md)). The demo's business, prospects and websites are made up. Claude is a trademark of Anthropic, and LinkedIn of LinkedIn Corporation; Pointman isn't made by or connected with either. The Pointman name and logo identify this project; see [docs/brand.md](docs/brand.md) for how to use them.

## Contributing

Bug reports, ideas and fixes are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).
