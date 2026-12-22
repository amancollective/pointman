# Contributing to Pointman

Thanks for helping. Pointman sends email in people's names to people who didn't ask for it. Changes that keep a person approving every email, make stopping easy for the people on the other end and keep it simple to run are the easiest to accept.

## Before you start

- **Bugs:** open an issue with the "Something's broken" form. Say what you did, what you expected and what you saw.
- **Ideas:** open an issue with the "Idea" form before writing code, so we can agree on the shape first.
- **Small fixes** (typos, docs, a clear bug) can go straight to a pull request.

## Working on the code

You need [Node.js](https://nodejs.org) 22 or newer. Run `npm ci` once. The only package is Anthropic's official SDK, which Pointman loads when you add a Claude API key.

```bash
npm run dev     # the dashboard at http://localhost:8080
npm test        # sequences, approval, sending, replies and unsubscribes
npm run build   # after changing src/, copy it into the demo
```

How it fits together:

| Path | What it does |
| --- | --- |
| `server.mjs` | The HTTP routes: the dashboard, the unsubscribe page and the API for replies and bounces. |
| `src/core.js` | Prospects, sequences, drafts, approval, the sending schedule, replies, unsubscribes and the dashboard's routes. |
| `src/research.js` | Reading a prospect's website, and filling in an email template. |
| `src/claude.js` | Asking Claude to write an email from what was found. |
| `src/send.js` | Building the email and sending it through your mail server. |
| `src/sim.js` | Made-up prospects and websites, and a stand-in writer, for the demo and the tests. |
| `site/app/` | The dashboard. Also the demo. |
| `test/` | Tests using Node's built-in test runner. |

## Guidelines

- **A person approves every email.** Changes that let Pointman send something nobody has read won't be accepted.
- **Every email can be stopped:** an unsubscribe link and one-click unsubscribe header, your postal address, and a reply that ends the sequence.
- **No LinkedIn automation.** LinkedIn steps are to-dos for a person. Pointman doesn't sign in to LinkedIn and won't.
- **Claude only writes from what it was given:** the prospect's details and their website. No made-up facts.
- **Plain language.** Messages and docs are read by people who aren't developers. Say what to do, not what went wrong inside.
- Add or update tests with your change, and run `npm test` before opening a pull request.

## Pull requests

Keep each one to a single change, describe what someone would see before and after, and add a screenshot for anything visual.

By contributing, you agree that your contribution is licensed under the [GNU Affero General Public Licence, version 3](LICENSE).

## Be kind

Assume good intent, keep feedback about the work, and help newcomers. Harassment of any kind isn't welcome here.
