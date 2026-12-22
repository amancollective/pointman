import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demo, byName, draftOf, NOW } from './helpers.js';
import { render, pageText, siteFor } from '../src/research.js';
import { compose } from '../src/send.js';
import { at } from '../src/when.js';

const MIN = 6e4;
const writerOn = (pm) => { pm.settings.claude = { key: 'sealed', model: 'test-model' }; };

test('the demo week: drafts wait for you, a reply and an unsubscribe stopped their sequences', async () => {
  const { pm, sender } = await demo();
  assert.equal(sender.sent.length, 6);
  assert.equal(byName(pm, 'Dana').state, 'replied');
  assert.equal(byName(pm, 'Jonah').state, 'unsubscribed');
  assert.ok(pm.suppressed('jonah@tidewaterlabs.io'));
  const drafts = pm.data.drafts.filter((d) => d.state === 'draft');
  assert.deepEqual(drafts.map((d) => byName(pm, 'Lena').id === d.prospectId ? 'Lena' : pm.data.prospects.find((p) => p.id === d.prospectId).first).sort(), ['Aisha', 'Lena', 'Priya', 'Tom']);
  // Claude's stand-in wrote from the website, and said what it used.
  const priya = draftOf(pm, 'Priya');
  assert.match(priya.body, /paid search and paid social for direct-to-consumer brands/);
  assert.deepEqual(priya.facts, ['Copperline runs paid search and paid social for direct-to-consumer brands, on monthly retainers.']);
  // Lumen Lane's site is down, so the draft says so.
  assert.match(draftOf(pm, 'Aisha').checks.join(' '), /website couldn't be read/);
  // Lena's follow-up is a template, in the same thread as her first email.
  const lena = draftOf(pm, 'Lena');
  assert.equal(lena.subject, 'Re: month-end at Bright Hollow');
  assert.equal(lena.inReplyTo, draftOf(pm, 'Lena', 'sent').messageId);
  assert.match(lena.body, /^Hi Lena,\n\nFollowing up/);
  // Marcus has a LinkedIn to-do, and nothing was sent to him since.
  assert.equal(pm.data.tasks.find((t) => t.state === 'open').prospectId, byName(pm, 'Marcus').id);
});

test('nothing is sent until you approve it, and then inside your hours, apart, and up to the daily limit', async () => {
  const { pm, clock, sender } = await demo();
  const before = sender.sent.length;
  await pm.tick();
  assert.equal(sender.sent.length, before, 'drafts are not sent');
  pm.settings.dailyCap = 2;
  pm.approve(['Priya', 'Tom', 'Lena'].map((n) => draftOf(pm, n).id));
  await pm.tick();
  assert.equal(sender.sent.length, before + 1);
  await pm.tick();
  assert.equal(sender.sent.length, before + 1, 'waits the gap');
  clock.t += 4 * MIN;
  await pm.tick();
  assert.equal(sender.sent.length, before + 2);
  clock.t += 30 * MIN;
  await pm.tick();
  assert.equal(sender.sent.length, before + 2, 'daily limit');
  assert.match(pm.nextSend().why, /Today's 2 have gone/);
  // Wednesday at 7 AM is outside sending hours; 9 AM it goes.
  clock.t = at('2026-12-16', '07:00', 'America/New_York');
  await pm.tick();
  assert.equal(sender.sent.length, before + 2);
  assert.equal(pm.nextSend().at, new Date(at('2026-12-16', '09:00', 'America/New_York')).toISOString());
  clock.t = at('2026-12-16', '09:00', 'America/New_York');
  await pm.tick();
  assert.equal(sender.sent.length, before + 3);
  // Sent in approval order, each with the signature, postal address and an unsubscribe link.
  const last = sender.sent.at(-1);
  assert.match(last.to, /lena@brighthollow.com/);
  assert.match(last.text, /\n\nMaya Ortiz\nTallyhouse\n\n--\n.*Austin, TX 78701\nIf you'd rather not hear from me, reply "no thanks" or unsubscribe here: https:\/\/pm\.example\/u\/[\w-]+\.[0-9a-f]{32}$/s);
  assert.ok(last.inReplyTo);
  assert.equal(byName(pm, 'Lena').step, 3);
});

test('a reply stops the follow-ups, also when Pointman sees it in your inbox', async () => {
  const { pm, clock, sender } = await demo();
  pm.approve([draftOf(pm, 'Lena').id]);
  pm.markReplied(byName(pm, 'Lena').id);
  await pm.tick();
  assert.equal(draftOf(pm, 'Lena', 'cancelled').state, 'cancelled');
  assert.equal(sender.sent.filter((m) => m.to.includes('lena@')).length, 1);
  // The inbox: Sofia answers from her assistant's address in the same thread; an out-of-office is ignored; a bounce for Marcus.
  const sofiaSent = pm.data.drafts.filter((d) => d.prospectId === byName(pm, 'Sofia').id && d.state === 'sent').at(-1);
  pm.inbox = async () => [
    { from: 'priya@copperline.agency', subject: 'Automatic reply: away', inReplyTo: [], auto: true, bounce: null },
    { from: 'assistant@kestrelco.com', subject: 'Re: month-end', inReplyTo: [sofiaSent.messageId], auto: false, bounce: null },
    { from: 'mailer-daemon@mail.example', subject: 'Undeliverable', inReplyTo: [], auto: false, bounce: 'marcus@quarryandpine.com' },
  ];
  pm.settings.inbox = { host: 'imap.example.com', port: 993, user: 'maya', pass: 'sealed', on: true, checkedAt: null };
  pm.open = async () => 'pw';
  const r = await pm.checkInbox();
  assert.deepEqual(r, { replies: 1, bounces: 1, read: 3 });
  assert.equal(byName(pm, 'Sofia').state, 'replied');
  assert.equal(byName(pm, 'Marcus').state, 'bounced');
  assert.equal(pm.data.tasks.find((t) => t.prospectId === byName(pm, 'Marcus').id).state, 'cancelled');
  assert.ok(pm.suppressed('marcus@quarryandpine.com'));
  assert.equal(byName(pm, 'Priya').state, 'active');
  void clock;
});

test('unsubscribe links work only for the address they were made for, and an unsubscribe is for good', async () => {
  const { pm } = await demo();
  const url = await pm.unsubscribeUrl('tom@northpaw.co');
  const token = url.split('/u/')[1];
  assert.equal(await pm.emailFromToken(token), 'tom@northpaw.co');
  assert.equal(await pm.emailFromToken(token.replace(/.$/, (c) => (c === '0' ? '1' : '0'))), null);
  const other = (await pm.unsubscribeUrl('priya@copperline.agency')).split('/u/')[1];
  assert.equal(await pm.emailFromToken(`${token.split('.')[0]}.${other.split('.')[1]}`), null);
  pm.unsubscribe('tom@northpaw.co');
  assert.equal(byName(pm, 'Tom').state, 'unsubscribed');
  assert.equal(draftOf(pm, 'Tom', 'cancelled').state, 'cancelled');
  assert.throws(() => pm.removeSuppress('tom@northpaw.co'), /stay on the list/);
  assert.throws(() => pm.addProspect({ email: 'TOM@northpaw.co' }), /already a prospect/);
  pm.deleteProspect(byName(pm, 'Tom').id);
  assert.throws(() => pm.addProspect({ email: 'tom@northpaw.co' }), /do-not-contact/);
  // A whole domain can be on the list, and it reaches people already in a sequence.
  pm.addSuppress('copperline.agency');
  assert.equal(byName(pm, 'Priya').state, 'stopped');
  assert.equal(pm.enroll({ ids: [byName(pm, 'Priya').id], sequenceId: pm.data.sequences[0].id }).enrolled, 0);
});

test('a mail server that turns an address down marks it bounced; other errors are tried again', async () => {
  const { pm } = await demo();
  const fails = [];
  pm.sender = { email: async (srv, msg) => { const e = new Error(fails.shift()); if (/550/.test(e.message)) { e.permanent = true; } throw e; } };
  pm.approve([draftOf(pm, 'Tom').id]);
  fails.push('smtp.example.com said: 451 try later', 'smtp.example.com said: 550 no such user');
  await pm.sendDue();
  assert.equal(draftOf(pm, 'Tom', 'approved').tries, 1);
  pm.now = () => NOW + 10 * MIN; pm.store.now = pm.now;
  await pm.sendDue();
  assert.equal(byName(pm, 'Tom').state, 'bounced');
  assert.ok(pm.suppressed('tom@northpaw.co'));
});

test('sequences and templates are checked, and a template says what it left out', async () => {
  const { pm } = await demo({ setup: false });
  await pm.saveSettings({ senderName: 'Maya', company: 'Tallyhouse' });
  assert.throws(() => pm.saveSequence({ name: 'x', steps: [] }), /1 to 10 steps/);
  assert.throws(() => pm.saveSequence({ name: 'x', steps: [{ kind: 'linkedin', action: 'connect' }] }), /at least one email/);
  assert.throws(() => pm.saveSequence({ name: 'x', steps: [{ kind: 'email', mode: 'template', body: 'Hi' }] }), /needs a subject/);
  assert.throws(() => pm.saveSequence({ name: 'x', steps: [{ kind: 'email', mode: 'template', subject: 'hi', body: 'Hi {{firstname}}' }] }), /\{\{firstname\}\} isn't a field/);
  assert.throws(() => pm.saveSequence({ name: 'x', steps: [{ kind: 'email', mode: 'write' }] }), /tell Claude/);
  const seq = pm.saveSequence({ name: 'Plain', steps: [{ kind: 'email', mode: 'template', subject: 'quick one for {{company}}', body: 'Hi {{first_name}},\n\n{{opener}}\n\nAre you the right person to ask about bookkeeping?\n\n{{my_name}}' }] });
  const p = pm.addProspect({ email: 'sam@gmail.com', company: '' });
  pm.enroll({ ids: [p.id], sequenceId: seq.id });
  await pm.prepare();
  const d = pm.data.drafts[0];
  assert.equal(d.subject, 'quick one for');
  assert.equal(d.body, 'Hi there,\n\nAre you the right person to ask about bookkeeping?\n\nMaya');
  assert.match(d.checks.join(' '), /no website for them/);
  assert.match(d.checks.join(' '), /no company for them/);
  assert.match(d.checks.join(' '), /no first name/);
  assert.equal(siteFor(p), '', 'free mail domains are not read');
  // With Claude set up, the opener comes from their website.
  writerOn(pm);
  const q = pm.addProspect({ email: 'tom@northpaw.co', first: 'Tom', company: 'Northpaw' });
  pm.enroll({ ids: [q.id], sequenceId: seq.id });
  await pm.prepare();
  assert.match(pm.data.drafts[1].body, /^Hi Tom,\n\nI read on your site that Northpaw is a video production agency in Denver/);
});

test('LinkedIn steps are to-dos, the sequence moves on when you finish one, and it finishes', async () => {
  const { pm, clock, sender } = await demo({ setup: false });
  await pm.saveSettings({ ...(await import('../src/sim.js')).SETTINGS });
  pm.demo = true;
  const seq = pm.saveSequence({ name: 's', steps: [{ kind: 'linkedin', action: 'visit' }, { kind: 'email', wait: 1, mode: 'template', subject: 'hello {{first_name}}', body: 'Hi {{first_name}}, a short note.' }] });
  pm.demo = false;
  const p = pm.addProspect({ email: 'kim@example.org', first: 'Kim', linkedin: 'linkedin.com/in/kim-demo' });
  assert.equal(p.linkedin, 'https://linkedin.com/in/kim-demo');
  assert.throws(() => pm.addProspect({ email: 'x@example.org', linkedin: 'https://evil.example/in/x' }), /LinkedIn profile/);
  pm.enroll({ ids: [p.id], sequenceId: seq.id });
  await pm.tick();
  const t = pm.data.tasks[0];
  assert.equal(t.action, 'visit');
  pm.finishTask(t.id, true);
  await pm.tick();
  assert.equal(pm.data.drafts.length, 0, 'waits a day');
  clock.t += 864e5;
  await pm.tick();
  pm.approve([pm.data.drafts[0].id]);
  await pm.tick();
  assert.equal(sender.sent.at(-1).subject, 'hello Kim');
  assert.equal(p.state, 'finished');
});

test('importing a CSV from a list tool', async () => {
  const { pm } = await demo({ setup: false });
  const csv = 'First Name,Last Name,Email,Company Name,Job Title,Company Domain,Person Linkedin Url\nAna,Ruiz,ana@ruiz.studio,Ruiz Studio,Founder,ruiz.studio,https://www.linkedin.com/in/ana-ruiz\nBen,Ode,not-an-email,Ode,,,\nAna,Ruiz,ANA@ruiz.studio,Ruiz Studio,,,\n';
  const r = pm.importProspects({ csv });
  assert.equal(r.added, 1);
  assert.deepEqual(r.skipped.map((s) => s.row), [3, 4]);
  const a = pm.data.prospects[0];
  assert.deepEqual([a.first, a.last, a.company, a.title, a.website], ['Ana', 'Ruiz', 'Ruiz Studio', 'Founder', 'ruiz.studio']);
});

test('pieces: templates, page text, the email itself and readiness', async () => {
  assert.deepEqual(render('Hi {{ first_name }} at {{company}}', { first_name: 'Al', company: '' }), { text: 'Hi Al at', missing: ['company'] });
  const page = pageText('<title>A &amp; B</title><meta name="description" content="We make &quot;things&quot;."><script>x()</script><p>Hello</p><footer>legal</footer>');
  assert.deepEqual(page, { title: 'A & B', description: 'We make "things".', text: 'Hello' });
  const raw = compose({ from: 'Maya <maya@t.co>', to: 'a@b.co', subject: 'Re: hi\r\nBcc: x@y.z', text: 'Hi', messageId: 'pm.1@t.co', inReplyTo: 'pm.0@t.co', unsubscribe: 'https://pm.example/u/x' });
  assert.match(raw, /^Subject: Re: hi Bcc: x@y.z$/m);
  assert.doesNotMatch(raw, /^Bcc:/m);
  assert.match(raw, /^In-Reply-To: <pm\.0@t\.co>$/m);
  assert.match(raw, /^List-Unsubscribe-Post: List-Unsubscribe=One-Click$/m);
  const { pm } = await demo({ setup: false });
  pm.publicUrl = '';
  assert.equal(pm.readiness().missing.length, 4);
  await assert.rejects(pm.saveSettings({ start: '17:00', end: '09:00' }), /start before they end/);
  await assert.rejects(pm.saveSettings({ dailyCap: 500 }), /1 and 200/);
  await assert.rejects(pm.saveSettings({ inbox: { on: true } }), /add its server/);
});
