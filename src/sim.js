// A made-up agency-bookkeeping business, its prospects and their websites, and a stand-in for
// Claude that writes from the website's description. Used by the demo and the tests. Nothing in
// it is real and nothing is sent.
import { at } from './when.js';

const TZ = 'America/New_York';
export const DEMO_NOW = at('2026-12-15', '10:20', TZ);
const t = (date, time) => at(date, time, TZ);

const SITES = {
  'fernway.studio': ['Fernway Studio', 'Fernway is a brand and web studio for climate startups, with 24 people across Lisbon and Austin.', 'Brand identity\nWebsites\nWe have worked with 40 climate companies since 2019.'],
  'copperline.agency': ['Copperline Digital', 'Copperline runs paid search and paid social for direct-to-consumer brands, on monthly retainers.', 'Paid search\nPaid social\nNow hiring: a finance and operations manager.'],
  'northpaw.co': ['Northpaw Creative', 'Northpaw is a video production agency in Denver that makes launch films for software companies.', 'Launch films\nProduct videos\nOpened a second studio in Boulder this year.'],
  'brighthollow.com': ['Bright Hollow', 'Bright Hollow is a content marketing agency for B2B software companies.', 'SEO content\nThought leadership'],
  'quarryandpine.com': ['Quarry & Pine', 'Quarry & Pine designs packaging for food and drink brands.', 'Packaging\nBrand systems'],
  'tidewaterlabs.io': ['Tidewater Labs', 'Tidewater Labs builds Shopify stores for outdoor brands.', 'Shopify builds'],
  'kestrelco.com': ['Kestrel & Co', 'Kestrel & Co is a PR agency for consumer health brands.', 'Press\nLaunches'],
};

/** Pretend websites. Lumen Lane's is down. */
export function fakeFetch() {
  return async (url) => {
    const host = new URL(url).hostname.replace(/^www\./, '');
    const s = SITES[host];
    const res = (status, body) => ({ ok: status < 400, status, headers: { get: (h) => (h.toLowerCase() === 'content-type' ? 'text/html; charset=utf-8' : null) }, text: async () => body });
    if (!s) return res(503, 'Service unavailable');
    return res(200, `<html><head><title>${s[0]}</title><meta name="description" content="${s[1]}"></head><body><nav>Home Work About</nav><h1>${s[0]}</h1><p>${s[1]}</p>${s[2].split('\n').map((l) => `<p>${l}</p>`).join('')}<script>track()</script></body></html>`);
  };
}

/** A stand-in for Claude: writes a short email from the site's description, and nothing else. */
export function fakeWriter() {
  return async ({ mode, prospect: p, page }) => {
    const fact = page?.description ?? '';
    const said = fact.replace(/\.$/, '');
    if (mode === 'opener') return { opener: fact ? `I read on your site that ${said}.` : '', facts: fact ? [fact] : [] };
    if (!fact) return { subject: `month-end at ${p.company || 'your agency'}`, body: `Hi ${p.first || 'there'},\n\nI help agencies close their books each month without the owner chasing receipts. Is month-end a headache for you at the moment?\n\nIf it is, I'd be glad to walk you through how it works in 15 minutes.`, facts: [], unsure: true };
    return { subject: `month-end at ${p.company}`, body: `Hi ${p.first},\n\nI read on your site that ${said}. Agencies at that stage often find month-end takes a few days of someone's time, between client retainers, contractor bills and receipts.\n\nIs that a headache for you at the moment? If it is, I'd be glad to show you how we handle it in 15 minutes.`, facts: [fact], unsure: false };
  };
}

/** Records what would have been sent. */
export function fakeSender(sent = []) {
  return { sent, email: async (server, msg) => { sent.push({ to: msg.to, subject: msg.subject, text: msg.text, inReplyTo: msg.inReplyTo }); return { accepted: [msg.to] }; } };
}

export const SEQUENCE = {
  name: 'Agency owners',
  steps: [
    { kind: 'email', wait: 0, mode: 'write', brief: 'A short first email. Mention one specific thing from their website, then ask whether month-end close is a headache for them. Offer a 15-minute call.' },
    { kind: 'linkedin', wait: 2, action: 'connect', note: 'Send a connection request without a note.' },
    { kind: 'email', wait: 3, mode: 'template', subject: '', body: 'Hi {{first_name}},\n\nFollowing up on my note last week. Most agency owners I talk to lose a few days every month to chasing receipts and matching client retainers to invoices. We take that off your plate for a fixed monthly fee.\n\nWould a quick call next week be worth it?' },
    { kind: 'email', wait: 4, mode: 'template', subject: '', body: 'Hi {{first_name}},\n\nI\'ll leave it here. If month-end ever starts eating into your week at {{company}}, reply to this and I\'ll send over how we work with agencies.' },
  ],
};

export const PROSPECTS = [
  { email: 'dana@fernway.studio', first: 'Dana', last: 'Whitfield', company: 'Fernway Studio', title: 'Founder', linkedin: 'https://www.linkedin.com/in/dana-whitfield-demo' },
  { email: 'lena@brighthollow.com', first: 'Lena', last: 'Sorensen', company: 'Bright Hollow', title: 'COO', linkedin: 'https://www.linkedin.com/in/lena-sorensen-demo' },
  { email: 'marcus@quarryandpine.com', first: 'Marcus', last: 'Reid', company: 'Quarry & Pine', title: 'Founder', linkedin: 'https://www.linkedin.com/in/marcus-reid-demo' },
  { email: 'jonah@tidewaterlabs.io', first: 'Jonah', last: 'Price', company: 'Tidewater Labs', title: 'Operations Lead' },
  { email: 'sofia@kestrelco.com', first: 'Sofia', last: 'Marin', company: 'Kestrel & Co', title: 'Founder', linkedin: 'https://www.linkedin.com/in/sofia-marin-demo' },
  { email: 'priya@copperline.agency', first: 'Priya', last: 'Raman', company: 'Copperline Digital', title: 'Head of Operations', linkedin: 'https://www.linkedin.com/in/priya-raman-demo' },
  { email: 'tom@northpaw.co', first: 'Tom', last: 'Becker', company: 'Northpaw Creative', title: 'Founder' },
  { email: 'aisha@lumenlane.co', first: 'Aisha', last: 'Bello', company: 'Lumen Lane', title: 'Managing Director' },
  { email: 'ravi@harborandfield.com', first: 'Ravi', last: 'Shah', company: 'Harbor & Field', title: 'Partner', notes: 'Met at the Austin agency meetup in November.' },
];

export const SETTINGS = {
  company: 'Tallyhouse', senderName: 'Maya Ortiz', tz: TZ,
  offer: 'Tallyhouse does month-end bookkeeping for design and marketing agencies: reconciling client retainers, contractor bills and receipts, and a closed set of books by the 5th, for a fixed monthly fee.',
  voice: 'Warm, plain and brief. No hype.',
  address: '120 Congress Ave, Suite 400, Austin, TX 78701',
  mail: { host: 'smtp.example.com', port: 587, user: 'maya@tallyhouse.co', from: 'Maya Ortiz <maya@tallyhouse.co>', pass: 'demo-password' },
  dailyCap: 30, gapMinutes: 4,
};

/** Builds the demo's week: earlier sends, a reply, an unsubscribe, to-dos, and drafts waiting today. */
export async function demoSetup(pm, clock) {
  const go = (ms) => { clock.t = ms; };
  go(t('2026-12-07', '09:00'));
  await pm.saveSettings(SETTINGS);
  if (pm.demo) pm.settings.claude = { key: null, model: 'demo' };
  const seq = pm.saveSequence(SEQUENCE);
  const ids = PROSPECTS.map((p) => pm.addProspect(p).id);
  const [dana, lena, marcus, jonah, sofia, priya, tom, aisha] = ids;
  const sendAll = async (from) => { let x = from; for (;;) { go(x); const d = await pm.sendDue(); if (!d) break; x += 5 * 60e3; } };

  go(t('2026-12-08', '09:30'));
  pm.enroll({ ids: [dana, lena, marcus, jonah, sofia], sequenceId: seq.id });
  await pm.prepare();
  pm.approve(pm.data.drafts.filter((d) => d.state === 'draft').map((d) => d.id));
  await sendAll(t('2026-12-08', '09:40'));

  go(t('2026-12-08', '14:12'));
  pm.markReplied(dana, 'seen in your inbox');
  go(t('2026-12-09', '08:03'));
  pm.unsubscribe('jonah@tidewaterlabs.io');

  go(t('2026-12-10', '10:30'));
  await pm.prepare();
  const task = (pid) => pm.data.tasks.find((x) => x.prospectId === pid && x.state === 'open');
  go(t('2026-12-10', '11:20'));
  pm.finishTask(task(sofia).id, true);
  go(t('2026-12-11', '16:05'));
  pm.finishTask(task(lena).id, true);

  go(t('2026-12-14', '09:30'));
  await pm.prepare();
  pm.approve(pm.data.drafts.filter((d) => d.state === 'draft').map((d) => d.id));
  await sendAll(t('2026-12-14', '09:40'));

  go(t('2026-12-15', '09:55'));
  pm.enroll({ ids: [priya, tom, aisha], sequenceId: seq.id });
  await pm.prepare();
  go(DEMO_NOW);
  return { seq, ids };
}
