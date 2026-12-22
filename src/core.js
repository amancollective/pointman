// Pointman: an AI sales development rep you run yourself. You add prospects and a sequence of
// steps. When a step is due, Pointman reads the prospect's website and has Claude write the email
// (or fills in your template), and the draft waits for you. Nothing is sent until you approve it.
// Approved emails go out from your own mailbox inside your sending hours, a few minutes apart,
// up to a daily limit. A reply, a bounce or an unsubscribe stops the sequence for that person.
// LinkedIn steps come to you as to-dos; Pointman never signs in to LinkedIn.
// Also the dashboard's routes, shared by the server and the demo.
import { newId, newSecret, sealer, hmacHex } from './crypto.js';
import { InputError } from './store.js';
import { cleanEmail, parseCsv } from './contacts.js';
import { local, validZone, label } from './when.js';
import { siteFor, readSite, render, unknownFields, cleanDomain, FIELDS } from './research.js';

const clean = (s, max = 200) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const longText = (s, max = 4000) => String(s ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').trim().slice(0, max);
const DAY = 864e5, MIN = 6e4;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const b64url = (s) => { let x = ''; for (const b of new TextEncoder().encode(s)) x += String.fromCharCode(b); return btoa(x).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64url = (s) => { try { return new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))); } catch { return ''; } };

export const STATES = { new: 'Not started', active: 'In a sequence', replied: 'Replied', finished: 'Finished', stopped: 'Stopped', unsubscribed: 'Unsubscribed', bounced: 'Bounced' };
export const ACTIONS = { visit: 'Visit their profile', connect: 'Send a connection request', message: 'Send a message' };
const PENDING = ['draft', 'approved'];

/** The address part of "Maya Ortiz <maya@tallyhouse.co>". */
export function fromAddress(v) {
  const s = String(v ?? '').trim();
  const m = /^(.*?)<([^>]+)>$/.exec(s);
  const email = cleanEmail(m ? m[2] : s);
  if (!email) return null;
  return { email, name: m ? m[1].replace(/"/g, '').trim() : '' };
}

export class Pointman {
  constructor({ store, now = () => Date.now(), log = () => {}, fetch: f = null, demo = false, publicUrl = '', send = null, writer = null, inbox = null }) {
    Object.assign(this, { store, now, logger: log, fetch: f, demo, publicUrl: String(publicUrl).replace(/\/$/, ''), sender: send, writer, inbox });
    this.busy = false;
  }
  static async create(opts) {
    const t = new Pointman(opts);
    t.secret = String(opts.secret);
    t.box = await sealer(opts.secret);
    if (!t.settings.apiKey) { t.settings.apiKey = `pm_${newSecret(24)}`; t.store.save(); }
    return t;
  }
  get settings() { return this.store.settings; }
  get data() { return this.store.data; }
  iso(ms) { return this.store.iso(ms); }
  log(level, text) { this.store.log(level, text); this.logger(level, text); }
  async open(sealed) { return sealed ? (await this.box.open(sealed)).v : null; }
  async seal(v) { return this.box.seal({ v }); }
  nameOf(p) { return [p.first, p.last].filter(Boolean).join(' ') || p.email; }

  /* ------------------------------------------------------------ settings */
  async saveSettings(b) {
    const s = this.settings;
    if ('company' in b) s.company = clean(b.company, 100) || 'Your company';
    if ('senderName' in b) s.senderName = clean(b.senderName, 100);
    if ('tz' in b) { if (!validZone(b.tz)) throw new InputError(`"${b.tz}" isn't a time zone. Use one like America/New_York.`); s.tz = b.tz; }
    if ('offer' in b) s.offer = longText(b.offer, 1200);
    if ('voice' in b) s.voice = longText(b.voice, 600);
    if ('address' in b) s.address = longText(b.address, 300);
    if ('days' in b) {
      const d = [...new Set((Array.isArray(b.days) ? b.days : []).map(Number))].filter((x) => Number.isInteger(x) && x >= 0 && x <= 6).sort();
      if (!d.length) throw new InputError('Pick at least one day to send on.');
      s.days = d;
    }
    if ('start' in b || 'end' in b) {
      const start = b.start ?? s.start, end = b.end ?? s.end;
      if (!TIME.test(start) || !TIME.test(end)) throw new InputError('Write times like 09:00.');
      if (start >= end) throw new InputError('The sending hours have to start before they end.');
      Object.assign(s, { start, end });
    }
    if ('dailyCap' in b) { const n = Number(b.dailyCap); if (!(Number.isInteger(n) && n >= 1 && n <= 200)) throw new InputError('Send between 1 and 200 emails a day. New mailboxes do best with 20 to 30.'); s.dailyCap = n; }
    if ('gapMinutes' in b) { const n = Number(b.gapMinutes); if (!(Number.isInteger(n) && n >= 1 && n <= 120)) throw new InputError('Leave 1 to 120 minutes between emails.'); s.gapMinutes = n; }
    if (b.mail) {
      const m = b.mail, port = Number(m.port ?? s.mail.port);
      if (!(port > 0 && port < 65536)) throw new InputError('That mail port isn\'t right. It\'s usually 587 or 465.');
      const from = clean(m.from ?? s.mail.from, 200);
      if (from && !fromAddress(from)) throw new InputError('Write the From address like Maya Ortiz <maya@example.com>.');
      const replyTo = clean(m.replyTo ?? s.mail.replyTo, 200);
      if (replyTo && !fromAddress(replyTo)) throw new InputError('That reply-to address doesn\'t look right.');
      s.mail = { host: clean(m.host ?? s.mail.host, 200), port, user: clean(m.user ?? s.mail.user, 200), from, replyTo, pass: m.pass ? await this.seal(String(m.pass)) : m.pass === '' ? null : s.mail.pass };
    }
    if (b.inbox) {
      const m = b.inbox, port = Number(m.port ?? s.inbox.port);
      if (port !== 993) throw new InputError('Pointman reads your inbox over TLS on port 993.');
      s.inbox = { ...s.inbox, host: clean(m.host ?? s.inbox.host, 200), port, user: clean(m.user ?? s.inbox.user, 200), pass: m.pass ? await this.seal(String(m.pass)) : m.pass === '' ? null : s.inbox.pass, on: 'on' in m ? !!m.on : s.inbox.on };
      if (s.inbox.on && (!s.inbox.host || !s.inbox.user || !s.inbox.pass)) throw new InputError('To watch your inbox, add its server, user name and password.');
    }
    if (b.claude) {
      if (b.claude.remove) s.claude = { key: null, model: s.claude.model };
      else {
        if (b.claude.key) s.claude.key = await this.seal(String(b.claude.key).trim());
        if ('model' in b.claude) { const m = clean(b.claude.model, 80); if (m && !/^[\w.:-]+$/.test(m)) throw new InputError('Write the model ID exactly as Anthropic lists it.'); s.claude.model = m; }
      }
    }
    if (b.newApiKey) s.apiKey = `pm_${newSecret(24)}`;
    this.store.save();
    return this.settingsView();
  }
  async settingsView() {
    const s = this.settings;
    return { ...s, mail: { ...s.mail, pass: !!s.mail.pass }, inbox: { ...s.inbox, pass: !!s.inbox.pass }, claude: { key: !!s.claude.key, model: s.claude.model }, apiKey: this.demo ? 'pm_demo_key_not_real' : s.apiKey, publicUrl: this.publicUrl };
  }
  /** What's missing before Pointman can send. */
  readiness() {
    const s = this.settings, missing = [];
    if (!s.mail.host || !s.mail.from) missing.push('Add your mail server and From address in Settings.');
    if (!s.address) missing.push('Add your postal address in Settings. Marketing email law in many countries asks for it in every email.');
    if (!this.publicUrl && !this.demo) missing.push('Set POINTMAN_PUBLIC_URL to this server\'s https address, so unsubscribe links work.');
    if (!s.senderName) missing.push('Add your name in Settings, for the signature.');
    return { ready: !missing.length, missing };
  }
  writes() { return !!this.writer && (this.demo || (!!this.settings.claude.key && !!this.settings.claude.model)); }

  /* ------------------------------------------------------------ do not contact */
  suppressed(email) {
    const e = String(email ?? '').toLowerCase(), d = e.split('@')[1] ?? '';
    return this.data.suppress.find((x) => x.value === e || x.value === d) ?? null;
  }
  addSuppress(values, reason = 'added') {
    let n = 0;
    for (const raw of (Array.isArray(values) ? values : String(values ?? '').split(/[\n,;\s]+/))) {
      const v = String(raw).trim().toLowerCase().replace(/^@/, '');
      if (!v) continue;
      const ok = v.includes('@') ? cleanEmail(v) : cleanDomain(v);
      if (!ok) throw new InputError(`"${raw}" isn't an email address or a domain.`);
      if (this.data.suppress.some((x) => x.value === ok)) continue;
      this.data.suppress.unshift({ value: ok, reason, at: this.iso() });
      n++;
      for (const p of this.data.prospects) if (this.suppressed(p.email) && ['new', 'active'].includes(p.state)) this.halt(p, reason === 'bounced' ? 'bounced' : reason === 'unsubscribed' ? 'unsubscribed' : 'stopped');
    }
    this.store.save();
    return n;
  }
  removeSuppress(value) {
    const x = this.data.suppress.find((y) => y.value === String(value ?? '').toLowerCase());
    if (!x) throw new InputError('That address isn\'t on the list.', 404);
    if (x.reason === 'unsubscribed') throw new InputError('This person unsubscribed, so they stay on the list. If they ask to hear from you again, they can write to you.');
    this.data.suppress = this.data.suppress.filter((y) => y !== x);
    this.store.save();
  }

  /* ------------------------------------------------------------ prospects */
  fields(b, old = {}) {
    const email = 'email' in b ? cleanEmail(b.email) : old.email;
    if (!email) throw new InputError(email === null ? `"${b.email}" isn't an email address.` : 'Every prospect needs an email address.');
    const website = 'website' in b ? cleanDomain(b.website) : old.website;
    if (website === null) throw new InputError(`"${b.website}" isn't a website address.`);
    let linkedin = 'linkedin' in b ? clean(b.linkedin, 300) : old.linkedin ?? '';
    if (linkedin && !/^https:\/\/([a-z]{2,3}\.)?linkedin\.com\/in\/[^\s/?#]+\/?$/i.test(linkedin)) {
      if (/^([a-z]{2,3}\.)?linkedin\.com\/in\//i.test(linkedin)) linkedin = `https://${linkedin}`; else throw new InputError('Write the LinkedIn profile as https://www.linkedin.com/in/their-name.');
    }
    const pick = (k, max) => (k in b ? clean(b[k], max) : old[k] ?? '');
    return { email, first: pick('first', 60), last: pick('last', 60), company: pick('company', 120), title: pick('title', 120), website: website ?? '', linkedin, notes: 'notes' in b ? longText(b.notes, 600) : old.notes ?? '' };
  }
  addProspect(b) {
    const f = this.fields(b);
    if (this.data.prospects.some((p) => p.email === f.email)) throw new InputError(`${f.email} is already a prospect.`);
    if (this.suppressed(f.email)) throw new InputError(`${f.email} is on your do-not-contact list.`);
    const p = { id: newId('pr_'), ...f, state: 'new', sequenceId: null, step: 0, nextAt: null, addedAt: this.iso(), research: null };
    this.data.prospects.push(p);
    this.store.save();
    return p;
  }
  importProspects({ csv, sequenceId } = {}) {
    const rows = parseCsv(csv);
    if (!rows.length) throw new InputError('That file has no rows. The first row should name the columns, such as email, first_name, company.');
    if (rows.length > 5000) throw new InputError('Import up to 5,000 people at a time.');
    const pick = (r, ...keys) => { for (const k of keys) if (r[k]) return r[k]; return ''; };
    const added = [], skipped = [];
    rows.forEach((r, i) => {
      let first = pick(r, 'first_name', 'firstname', 'first'), last = pick(r, 'last_name', 'lastname', 'last');
      const full = pick(r, 'name', 'full_name', 'contact');
      if (!first && full) { const w = full.split(/\s+/); first = w[0]; last = w.slice(1).join(' '); }
      try {
        added.push(this.addProspect({ email: pick(r, 'email', 'email_address', 'work_email', 'e_mail'), first, last, company: pick(r, 'company', 'company_name', 'organization', 'organisation', 'account'), title: pick(r, 'title', 'job_title', 'position', 'role'), website: pick(r, 'website', 'domain', 'company_website', 'company_domain', 'url'), linkedin: pick(r, 'linkedin', 'linkedin_url', 'person_linkedin_url', 'linkedin_profile'), notes: pick(r, 'notes', 'note') }).id);
      } catch (e) { if (!(e instanceof InputError)) throw e; skipped.push({ row: i + 2, reason: e.message }); }
    });
    let enrolled = 0;
    if (sequenceId && added.length) enrolled = this.enroll({ ids: added, sequenceId }).enrolled;
    this.log('ok', `Imported ${added.length} prospect${added.length === 1 ? '' : 's'}${skipped.length ? ` and skipped ${skipped.length}` : ''}.`);
    return { added: added.length, skipped, enrolled };
  }
  updateProspect(id, b) {
    const p = this.store.prospect(id);
    const f = this.fields(b, p);
    if (f.email !== p.email && this.data.prospects.some((x) => x.email === f.email)) throw new InputError(`${f.email} is already a prospect.`);
    if (f.website !== p.website) p.research = null;
    Object.assign(p, f);
    this.store.save();
    return p;
  }
  deleteProspect(id) {
    const p = this.store.prospect(id);
    this.data.prospects = this.data.prospects.filter((x) => x !== p);
    this.data.drafts = this.data.drafts.filter((d) => d.prospectId !== id || d.state === 'sent');
    this.data.tasks = this.data.tasks.filter((t) => t.prospectId !== id);
    this.store.save();
  }
  enroll({ ids, sequenceId }) {
    const seq = this.store.sequence(sequenceId);
    if (!seq.steps.length) throw new InputError('That sequence has no steps yet.');
    let enrolled = 0;
    const skipped = [];
    for (const id of ids ?? []) {
      const p = this.data.prospects.find((x) => x.id === id);
      if (!p) continue;
      if (this.suppressed(p.email)) { skipped.push(`${p.email} is on your do-not-contact list.`); continue; }
      if (!['new', 'finished', 'stopped'].includes(p.state)) { skipped.push(`${this.nameOf(p)} is ${STATES[p.state].toLowerCase()}.`); continue; }
      Object.assign(p, { state: 'active', sequenceId, step: 0, nextAt: this.iso(), startedAt: this.iso() });
      enrolled++;
    }
    this.store.save();
    return { enrolled, skipped };
  }
  pending(pid) { return this.data.drafts.some((d) => d.prospectId === pid && PENDING.includes(d.state)) || this.data.tasks.some((t) => t.prospectId === pid && t.state === 'open'); }
  halt(p, state) {
    p.state = state;
    p.endedAt = this.iso();
    for (const d of this.data.drafts) if (d.prospectId === p.id && PENDING.includes(d.state)) d.state = 'cancelled';
    for (const t of this.data.tasks) if (t.prospectId === p.id && t.state === 'open') t.state = 'cancelled';
  }
  stop(id) { const p = this.store.prospect(id); if (p.state !== 'active') throw new InputError(`${this.nameOf(p)} isn't in a sequence.`); this.halt(p, 'stopped'); this.store.save(); return p; }
  markReplied(id, how = 'by you') {
    const p = this.store.prospect(id);
    if (['unsubscribed', 'bounced'].includes(p.state)) return p;
    const was = p.state;
    this.halt(p, 'replied');
    p.repliedAt = this.iso();
    this.store.save();
    if (was !== 'replied') this.log('ok', `${this.nameOf(p)} replied (${how}), so their follow-ups stopped.`);
    return p;
  }
  advance(p) {
    if (p.state !== 'active') return;
    const seq = this.data.sequences.find((s) => s.id === p.sequenceId);
    p.step++;
    const next = seq?.steps[p.step];
    if (!next) { p.state = 'finished'; p.endedAt = this.iso(); p.nextAt = null; return; }
    p.nextAt = this.iso(this.now() + next.wait * DAY);
  }

  /* ------------------------------------------------------------ sequences */
  saveSequence(b) {
    const name = clean(b.name, 80);
    if (!name) throw new InputError('Give the sequence a name.');
    const raw = Array.isArray(b.steps) ? b.steps : [];
    if (!raw.length || raw.length > 10) throw new InputError('A sequence has 1 to 10 steps.');
    let emails = 0;
    const steps = raw.map((x, i) => {
      const wait = Number(x.wait ?? 0);
      if (!(Number.isInteger(wait) && wait >= 0 && wait <= 60)) throw new InputError(`Step ${i + 1}: wait 0 to 60 days.`);
      const id = /^st_[a-z0-9]{8,}$/.test(x.id ?? '') ? x.id : newId('st_', 8);
      if (x.kind === 'linkedin') {
        if (!ACTIONS[x.action]) throw new InputError(`Step ${i + 1}: choose what to do on LinkedIn.`);
        return { id, kind: 'linkedin', wait, action: x.action, note: longText(x.note, 400) };
      }
      if (x.kind !== 'email') throw new InputError(`Step ${i + 1} has to be an email or a LinkedIn to-do.`);
      emails++;
      if (x.mode === 'write') {
        const brief = longText(x.brief, 800);
        if (!brief) throw new InputError(`Step ${i + 1}: tell Claude what this email is for, such as "Short first email. Ask if month-end is a headache."`);
        return { id, kind: 'email', wait, mode: 'write', brief };
      }
      const subject = clean(x.subject, 150), body = longText(x.body, 4000);
      if (!body) throw new InputError(`Step ${i + 1}: write the email.`);
      if (emails === 1 && !subject) throw new InputError(`Step ${i + 1}: the first email needs a subject. Later ones can leave it empty to stay in the same thread.`);
      const bad = unknownFields(subject + body);
      if (bad.length) throw new InputError(`Step ${i + 1}: {{${bad[0]}}} isn't a field Pointman knows. Use ${FIELDS.map((f) => `{{${f}}}`).join(', ')}.`);
      return { id, kind: 'email', wait, mode: 'template', subject, body };
    });
    if (!emails) throw new InputError('A sequence needs at least one email.');
    let seq;
    if (b.id) { seq = this.store.sequence(b.id); Object.assign(seq, { name, steps }); } else { seq = { id: newId('sq_'), name, steps, createdAt: this.iso() }; this.data.sequences.push(seq); }
    this.store.save();
    return seq;
  }
  deleteSequence(id) {
    const seq = this.store.sequence(id);
    if (this.data.prospects.some((p) => p.sequenceId === id && p.state === 'active')) throw new InputError('People are still in this sequence. Stop them first.');
    this.data.sequences = this.data.sequences.filter((s) => s !== seq);
    this.store.save();
  }

  /* ------------------------------------------------------------ drafts */
  async page(p) {
    const domain = siteFor(p);
    if (!domain) return null;
    if (p.research && p.research.domain === domain && this.now() - Date.parse(p.research.at) < 14 * DAY) return p.research.page;
    const page = await readSite(this.fetch, domain);
    p.research = { at: this.iso(), domain, page: page ? { ...page, text: page.text.slice(0, 3000) } : null };
    return p.research.page;
  }
  you() { const s = this.settings; return { name: s.senderName, company: s.company, offer: s.offer, voice: s.voice }; }
  async draftFor(p, seq, step) {
    const previous = this.data.drafts.filter((d) => d.prospectId === p.id && d.sequenceId === seq.id && d.state === 'sent').sort((a, b) => a.sentAt.localeCompare(b.sentAt));
    const vars = { first_name: p.first, last_name: p.last, company: p.company, title: p.title, my_name: this.settings.senderName, my_company: this.settings.company, opener: '' };
    const checks = [];
    let subject = '', body = '', facts = [];
    const needsPage = step.mode === 'write' || /\{\{\s*opener\s*\}\}/.test(step.body ?? '');
    const page = needsPage ? await this.page(p) : null;
    if (needsPage && !page) checks.push(siteFor(p) ? 'Their website couldn\'t be read, so there\'s nothing specific about them.' : 'There\'s no website for them, so there\'s nothing specific about them.');
    if (step.mode === 'write') {
      const out = this.writes() ? await this.writer({ mode: 'email', prospect: p, page, you: this.you(), step, previous: previous.map((d) => ({ subject: d.subject, body: d.body })) }) : null;
      if (!this.writes()) checks.push('Claude isn\'t set up, so write this one yourself. Add a key and model in Settings.');
      else if (!out) checks.push('Claude couldn\'t write this one just now. Write it yourself, or skip it.');
      else { subject = out.subject; body = out.body; facts = out.facts ?? []; if (out.unsure) checks.push('There wasn\'t much to go on, so make sure it says something true and specific.'); }
    } else {
      if (needsPage && page && this.writes()) { const o = await this.writer({ mode: 'opener', prospect: p, page, you: this.you(), step }); vars.opener = o?.opener ?? ''; facts = o?.facts ?? []; }
      const s = render(step.subject, vars), t = render(step.body, vars);
      subject = s.text; body = t.text;
      for (const f of new Set([...s.missing, ...t.missing])) checks.push(f === 'opener' ? 'No opener was found on their website, so that line was left out.' : `There's no ${f.replace('_', ' ')} for them, so it was left out.`);
    }
    let inReplyTo = null;
    if (previous.length) { inReplyTo = previous[previous.length - 1].messageId; if (!subject) subject = /^re:/i.test(previous[0].subject) ? previous[0].subject : `Re: ${previous[0].subject}`; }
    if (!subject) checks.push('Add a subject.');
    const d = { id: newId('em_'), prospectId: p.id, sequenceId: seq.id, stepId: step.id, stepNo: p.step + 1, steps: seq.steps.length, subject, body, checks, facts, inReplyTo, state: 'draft', createdAt: this.iso() };
    this.data.drafts.push(d);
    return d;
  }
  /** Writes drafts and to-dos for steps that are due. */
  async prepare(limit = 20) {
    const due = this.data.prospects.filter((p) => p.state === 'active' && Date.parse(p.nextAt) <= this.now() && !this.pending(p.id)).slice(0, limit);
    let made = 0;
    for (const p of due) {
      const seq = this.data.sequences.find((s) => s.id === p.sequenceId);
      if (!seq) { this.halt(p, 'stopped'); continue; }
      const step = seq.steps[p.step];
      if (!step) { p.state = 'finished'; p.endedAt = this.iso(); continue; }
      if (this.suppressed(p.email)) { this.halt(p, 'unsubscribed'); continue; }
      if (step.kind === 'linkedin') this.data.tasks.push({ id: newId('td_'), prospectId: p.id, sequenceId: seq.id, stepId: step.id, stepNo: p.step + 1, action: step.action, note: step.note, state: 'open', createdAt: this.iso() });
      else await this.draftFor(p, seq, step);
      made++;
    }
    if (made) { this.store.save(); this.log('ok', `Got ${made} step${made === 1 ? '' : 's'} ready for you.`); }
    return made;
  }
  editDraft(id, b) {
    const d = this.store.draft(id);
    if (!PENDING.includes(d.state)) throw new InputError('That email has already gone, or was skipped.');
    if ('subject' in b) d.subject = clean(b.subject, 150);
    if ('body' in b) d.body = longText(b.body, 6000);
    d.state = 'draft';
    d.edited = true;
    if (b.approve) { this.approve([id]); return d; }
    this.store.save();
    return d;
  }
  approve(ids) {
    let n = 0;
    for (const id of ids ?? []) {
      const d = this.store.draft(id);
      if (d.state !== 'draft') continue;
      const p = this.data.prospects.find((x) => x.id === d.prospectId);
      if (!d.subject || !d.body) throw new InputError(`The email to ${p ? this.nameOf(p) : 'this prospect'} needs a subject and a message before it can be approved.`);
      d.state = 'approved';
      d.approvedAt = this.iso();
      d.order = this.data.approvals = (this.data.approvals ?? 0) + 1;
      n++;
    }
    this.store.save();
    return n;
  }
  skipDraft(id) {
    const d = this.store.draft(id);
    if (!PENDING.includes(d.state)) throw new InputError('That email has already gone, or was skipped.');
    d.state = 'skipped';
    const p = this.data.prospects.find((x) => x.id === d.prospectId);
    if (p) this.advance(p);
    this.store.save();
  }
  finishTask(id, done) {
    const t = this.store.task(id);
    if (t.state !== 'open') throw new InputError('That to-do is already done.');
    t.state = done ? 'done' : 'skipped';
    t.doneAt = this.iso();
    const p = this.data.prospects.find((x) => x.id === t.prospectId);
    if (p) this.advance(p);
    this.store.save();
  }

  /* ------------------------------------------------------------ sending */
  open_(ms = this.now()) { const s = this.settings, l = local(ms, s.tz); return s.days.includes(l.weekday) && l.time >= s.start && l.time < s.end; }
  sentToday() { const tz = this.settings.tz, today = local(this.now(), tz).date; return this.data.drafts.filter((d) => d.state === 'sent' && local(Date.parse(d.sentAt), tz).date === today).length; }
  lastSent() { let t = 0; for (const d of this.data.drafts) if (d.state === 'sent') t = Math.max(t, Date.parse(d.sentAt)); return t; }
  /** When the next approved email can go, or why it can't. */
  nextSend() {
    const r = this.readiness();
    if (!r.ready) return { at: null, why: r.missing[0] };
    if (!this.data.drafts.some((d) => d.state === 'approved')) return { at: null, why: 'Nothing is approved and waiting.' };
    if (this.sentToday() >= this.settings.dailyCap) return { at: null, why: `Today's ${this.settings.dailyCap} have gone. The rest go tomorrow.` };
    let t = Math.max(this.now(), this.lastSent() + this.settings.gapMinutes * MIN);
    for (let i = 0; i < 7 * 24 * 4 && !this.open_(t); i++) t = Math.ceil((t + 1) / (15 * MIN)) * 15 * MIN;
    return { at: this.iso(t), why: '' };
  }
  async unsubscribeUrl(email) { return `${this.publicUrl || 'https://pointman.example'}/u/${b64url(email)}.${(await hmacHex(this.secret, `unsub:${email}`)).slice(0, 32)}`; }
  async emailFromToken(token) {
    const m = /^([A-Za-z0-9_-]{4,400})\.([0-9a-f]{32})$/.exec(String(token ?? ''));
    if (!m) return null;
    const email = unb64url(m[1]);
    if (!cleanEmail(email)) return null;
    const want = (await hmacHex(this.secret, `unsub:${email}`)).slice(0, 32);
    let diff = 0;
    for (let i = 0; i < 32; i++) diff |= want.charCodeAt(i) ^ m[2].charCodeAt(i);
    return diff === 0 ? email : null;
  }
  async footer(email) {
    const s = this.settings;
    return `\n\n${s.senderName}\n${s.company}\n\n--\n${s.address}\nIf you'd rather not hear from me, reply "no thanks" or unsubscribe here: ${await this.unsubscribeUrl(email)}`;
  }
  /** Sends the next approved email, if it's time. */
  async sendDue() {
    const n = this.nextSend();
    if (!n.at || Date.parse(n.at) > this.now()) return null;
    const queue = this.data.drafts.filter((d) => d.state === 'approved').sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    for (const d of queue) {
      const p = this.data.prospects.find((x) => x.id === d.prospectId);
      if (!p || p.state !== 'active') { d.state = 'cancelled'; continue; }
      if (this.suppressed(p.email)) { this.halt(p, 'unsubscribed'); continue; }
      const s = this.settings, from = fromAddress(s.mail.from);
      const name = this.nameOf(p);
      const text = `${d.body}${await this.footer(p.email)}`;
      const messageId = `${newId('pm.', 16)}@${from.email.split('@')[1]}`;
      try {
        if (!this.sender) throw new Error('Sending isn\'t set up on this server.');
        await this.sender.email({ host: s.mail.host, port: s.mail.port, user: s.mail.user, pass: await this.open(s.mail.pass) }, { from: s.mail.from, to: name !== p.email ? `"${name.replace(/"/g, '')}" <${p.email}>` : p.email, replyTo: s.mail.replyTo, subject: d.subject, text, messageId, inReplyTo: d.inReplyTo, unsubscribe: await this.unsubscribeUrl(p.email) });
      } catch (e) {
        if (e.permanent || e.code === 'RECIPIENTS') {
          d.state = 'failed'; d.error = e.message;
          this.halt(p, 'bounced');
          this.addSuppress([p.email], 'bounced');
          this.log('warn', `${p.email} was turned down by the mail server, so ${name} is off the list: ${e.message}`);
        } else {
          d.tries = (d.tries ?? 0) + 1;
          if (d.tries >= 3) { d.state = 'failed'; d.error = e.message; }
          this.log('warn', `Couldn't send to ${name}${d.tries >= 3 ? ' after 3 tries, so it was set aside' : ''}: ${e.message}`);
        }
        this.store.save();
        return null;
      }
      Object.assign(d, { state: 'sent', sentAt: this.iso(), messageId, to: p.email });
      this.advance(p);
      this.store.save();
      this.log('ok', `${this.demo ? '(Demo, nothing was really sent) ' : ''}Sent step ${d.stepNo} to ${name}.`);
      return d;
    }
    this.store.save();
    return null;
  }
  async testEmail(to) {
    const e = cleanEmail(to);
    if (!e) throw new InputError('Write the address to send the test to.');
    const s = this.settings;
    if (!s.mail.host || !s.mail.from) throw new InputError('Add your mail server and From address first.');
    if (this.demo) return { ok: true };
    await this.sender.email({ host: s.mail.host, port: s.mail.port, user: s.mail.user, pass: await this.open(s.mail.pass) }, { from: s.mail.from, to: e, replyTo: s.mail.replyTo, subject: 'Pointman test', text: 'This is a test from Pointman. Your mail server works.', messageId: `${newId('pm.', 16)}@${fromAddress(s.mail.from).email.split('@')[1]}` }).catch((err) => { throw new InputError(err.message); });
    return { ok: true };
  }

  /* ------------------------------------------------------------ replies, bounces, unsubscribes */
  /** Something happened to an address: reply, bounce or unsubscribe. */
  event({ type, email, how = 'from your other tools' }) {
    const e = cleanEmail(email);
    if (!e) throw new InputError('Send the email address the event is about.');
    const people = this.data.prospects.filter((p) => p.email === e);
    if (type === 'reply') { for (const p of people) this.markReplied(p.id, how); return { matched: people.length }; }
    if (type === 'bounce') { this.addSuppress([e], 'bounced'); for (const p of people) if (p.state !== 'bounced') { this.halt(p, 'bounced'); this.log('warn', `${e} bounced, so ${this.nameOf(p)} is off the list.`); } this.store.save(); return { matched: people.length }; }
    if (type === 'unsubscribe') return this.unsubscribe(e, how);
    throw new InputError('The type is reply, bounce or unsubscribe.');
  }
  unsubscribe(email, how = 'with the link') {
    const e = cleanEmail(email);
    if (!e) return { matched: 0 };
    const x = this.data.suppress.find((y) => y.value === e);
    if (x) x.reason = 'unsubscribed'; else this.data.suppress.unshift({ value: e, reason: 'unsubscribed', at: this.iso() });
    const people = this.data.prospects.filter((p) => p.email === e);
    for (const p of people) if (p.state !== 'unsubscribed') this.halt(p, 'unsubscribed');
    this.store.save();
    this.log('ok', `${e} unsubscribed ${how}. They won't get anything else.`);
    return { matched: people.length };
  }
  /** Reads new mail in your inbox for replies and bounces. */
  async checkInbox() {
    const s = this.settings.inbox;
    if (!s.on || !this.inbox) return null;
    const since = s.checkedAt ? Date.parse(s.checkedAt) - DAY : this.now() - 14 * DAY;
    let msgs;
    try { msgs = await this.inbox({ host: s.host, port: s.port, user: s.user, pass: await this.open(s.pass) }, { since: new Date(since) }); } catch (e) { this.log('warn', `Couldn't read your inbox: ${e.message}`); return null; }
    s.checkedAt = this.iso();
    const byId = new Map(this.data.drafts.filter((d) => d.messageId).map((d) => [d.messageId, d.prospectId]));
    let replies = 0, bounces = 0;
    for (const m of msgs) {
      if (m.bounce !== null && m.bounce !== undefined) { if (m.bounce && this.data.prospects.some((p) => p.email === m.bounce)) { this.event({ type: 'bounce', email: m.bounce }); bounces++; } continue; }
      if (m.auto) continue;
      const pid = m.inReplyTo?.map((id) => byId.get(id)).find(Boolean);
      const p = pid ? this.data.prospects.find((x) => x.id === pid) : this.data.prospects.find((x) => x.email === m.from && this.data.drafts.some((d) => d.prospectId === x.id && d.state === 'sent'));
      if (p && p.state === 'active') { this.markReplied(p.id, 'seen in your inbox'); replies++; }
    }
    this.store.save();
    return { replies, bounces, read: msgs.length };
  }
  /** One round: read the inbox (every 10 minutes), get due steps ready, send one email if it's time. */
  async tick({ inbox = true } = {}) {
    if (this.busy) return null;
    this.busy = true;
    try {
      const s = this.settings.inbox;
      if (inbox && s.on && (!s.checkedAt || this.now() - Date.parse(s.checkedAt) >= 10 * MIN)) await this.checkInbox();
      const made = await this.prepare();
      const sent = await this.sendDue();
      return { made, sent: sent ? 1 : 0 };
    } finally { this.busy = false; }
  }

  /* ------------------------------------------------------------ the dashboard's view */
  async state() {
    const s = this.settings, next = this.nextSend();
    const recent = this.data.drafts.filter((d) => !PENDING.includes(d.state)).sort((a, b) => (b.sentAt ?? b.createdAt).localeCompare(a.sentAt ?? a.createdAt)).slice(0, 300);
    return {
      demo: this.demo, settings: await this.settingsView(), readiness: this.readiness(), writes: this.writes(),
      today: { sent: this.sentToday(), cap: s.dailyCap, open: this.open_(), next: next.at, why: next.why, label: next.at ? label(Date.parse(next.at), s.tz) : '' },
      prospects: this.data.prospects, sequences: this.data.sequences,
      drafts: [...this.data.drafts.filter((d) => PENDING.includes(d.state)), ...recent],
      tasks: this.data.tasks.filter((t) => t.state === 'open').concat(this.data.tasks.filter((t) => t.state !== 'open').slice(-100)),
      suppress: this.data.suppress, logs: this.data.logs.slice(0, 200),
      states: STATES, actions: ACTIONS, fields: FIELDS, now: this.iso(),
    };
  }
}

/** The dashboard's routes. Returns { status, data } or null for an unknown route. */
export async function dashboard(pm, method, path, body = {}) {
  const ok = (data = { ok: true }) => ({ status: 200, data });
  try {
    let m;
    if (method === 'GET' && path === '/api/state') return ok(await pm.state());
    if (method === 'POST' && path === '/api/settings') return ok(await pm.saveSettings(body));
    if (method === 'POST' && path === '/api/test-email') return ok(await pm.testEmail(body.to));
    if (method === 'POST' && path === '/api/run') return ok(await pm.tick({ inbox: true }));
    if (method === 'POST' && path === '/api/prospects') return ok(pm.addProspect(body));
    if (method === 'POST' && path === '/api/prospects/import') return ok(pm.importProspects(body));
    if (method === 'POST' && path === '/api/prospects/enroll') return ok(pm.enroll(body));
    if ((m = /^\/api\/prospects\/(pr_[a-z0-9]+)(?:\/(stop|replied))?$/.exec(path))) {
      if (method === 'DELETE' && !m[2]) { pm.deleteProspect(m[1]); return ok(); }
      if (method === 'POST' && !m[2]) return ok(pm.updateProspect(m[1], body));
      if (method === 'POST' && m[2] === 'stop') return ok(pm.stop(m[1]));
      if (method === 'POST' && m[2] === 'replied') return ok(pm.markReplied(m[1]));
    }
    if (method === 'POST' && path === '/api/sequences') return ok(pm.saveSequence(body));
    if ((m = /^\/api\/sequences\/(sq_[a-z0-9]+)$/.exec(path)) && method === 'DELETE') { pm.deleteSequence(m[1]); return ok(); }
    if (method === 'POST' && path === '/api/drafts/approve') return ok({ approved: pm.approve(body.ids) });
    if ((m = /^\/api\/drafts\/(em_[a-z0-9]+)(?:\/(skip))?$/.exec(path)) && method === 'POST') {
      if (m[2] === 'skip') { pm.skipDraft(m[1]); return ok(); }
      return ok(pm.editDraft(m[1], body));
    }
    if ((m = /^\/api\/tasks\/(td_[a-z0-9]+)\/(done|skip)$/.exec(path)) && method === 'POST') { pm.finishTask(m[1], m[2] === 'done'); return ok(); }
    if (method === 'POST' && path === '/api/suppress') return ok({ added: pm.addSuppress(body.values) });
    if (method === 'DELETE' && path === '/api/suppress') { pm.removeSuppress(body.value); return ok(); }
    return null;
  } catch (e) {
    if (e instanceof InputError) return { status: e.status, data: { error: e.message } };
    throw e;
  }
}
