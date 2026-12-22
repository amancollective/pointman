// Made from src/ by scripts/build.mjs. Don't edit this copy; run "npm run build".
(function () {
'use strict';
var mods = {};
mods["crypto"] = (function () {
// Random ids, hashes, and sealing your mail password and AI key with WebCrypto, so the same
// code runs in Node and in the browser demo.
const subtle = () => globalThis.crypto.subtle;
const enc = new TextEncoder();
const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

const ABC = 'abcdefghijklmnopqrstuvwxyz0123456789';
/** A random id such as acc_k3j9x2m1q8w4. */
function newId(prefix, n = 12) {
  const a = new Uint8Array(n);
  globalThis.crypto.getRandomValues(a);
  return prefix + Array.from(a, (b) => ABC[b % 36]).join('');
}
/** A long random secret, as URL-safe base64. */
function newSecret(n = 32) {
  const a = new Uint8Array(n);
  globalThis.crypto.getRandomValues(a);
  let s = '';
  for (const b of a) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Hex(text) { return hex(await subtle().digest('SHA-256', enc.encode(String(text)))); }

async function hmacHex(secret, text) {
  const key = await subtle().importKey('raw', enc.encode(String(secret)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await subtle().sign('HMAC', key, enc.encode(String(text))));
}

const b64 = (u8) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Seals and opens account secrets (your mail password and AI key) with AES-256-GCM. */
async function sealer(secret) {
  const raw = await subtle().digest('SHA-256', enc.encode(`pointman-tokens:${secret}`));
  const key = await subtle().importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  return {
    async seal(obj) {
      const iv = new Uint8Array(12);
      globalThis.crypto.getRandomValues(iv);
      const ct = await subtle().encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj)));
      return `v1.${b64(iv)}.${b64(new Uint8Array(ct))}`;
    },
    async open(sealed) {
      const [v, iv, ct] = String(sealed ?? '').split('.');
      if (v !== 'v1') throw new Error('This token is in a format Pointman doesn\'t know.');
      try {
        const pt = await subtle().decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(ct));
        return JSON.parse(new TextDecoder().decode(pt));
      } catch { throw new Error('Pointman couldn\'t open a saved token. Was POINTMAN_SECRET changed?'); }
    },
  };
}

return { newId, newSecret, sha256Hex, hmacHex, sealer };
})();
mods["store"] = (function () {
// Your settings, prospects, sequences, drafts and to-dos, kept in one JSON file (or in memory,
// for the demo). Your mail password and Claude key are kept encrypted.

class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const defaultSettings = () => ({
  company: 'Your company', senderName: '', tz: 'America/New_York',
  offer: '', voice: '', address: '',
  mail: { host: '', port: 587, user: '', from: '', pass: null, replyTo: '' },
  inbox: { host: '', port: 993, user: '', pass: null, on: false, checkedAt: null },
  days: [1, 2, 3, 4, 5], start: '09:00', end: '17:00',
  dailyCap: 30, gapMinutes: 4,
  claude: { key: null, model: '' },
  apiKey: '',
});

class Store {
  constructor({ now = () => Date.now(), persist = null } = {}) {
    this.now = now;
    this.persist = persist;
    const saved = persist?.load() ?? null;
    this.data = { version: 1, settings: defaultSettings(), prospects: [], sequences: [], drafts: [], tasks: [], suppress: [], logs: [], ...(saved ?? {}) };
    const d = defaultSettings();
    this.data.settings = { ...d, ...this.data.settings, mail: { ...d.mail, ...this.data.settings.mail }, inbox: { ...d.inbox, ...this.data.settings.inbox } };
  }
  save() { this.persist?.save(this.data); }
  iso(ms = this.now()) { return new Date(ms).toISOString(); }
  get settings() { return this.data.settings; }
  find(kind, id, what) { const x = this.data[kind].find((y) => y.id === id); if (!x) throw new InputError(`That ${what} isn't here any more.`, 404); return x; }
  prospect(id) { return this.find('prospects', id, 'prospect'); }
  sequence(id) { return this.find('sequences', id, 'sequence'); }
  draft(id) { return this.find('drafts', id, 'email'); }
  task(id) { return this.find('tasks', id, 'to-do'); }
  log(level, text) {
    this.data.logs.unshift({ at: this.iso(), level, text: String(text).slice(0, 500) });
    if (this.data.logs.length > 500) this.data.logs.length = 500;
    this.save();
  }
}

/** Keeps the store in pointman.json in a folder. Writes are gathered for a second. */
async function fileStore(dir, opts = {}) {
  const fs = await import('node:fs');
  const path = await import('node:path');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, 'pointman.json');
  let timer = null, latest = null;
  const flush = () => { if (!latest) return; const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(latest), { mode: 0o600 }); fs.renameSync(tmp, file); latest = null; clearTimeout(timer); timer = null; };
  const store = new Store({ ...opts, persist: {
    load: () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } },
    save: (d) => { latest = d; if (!timer) { timer = setTimeout(flush, 1000); timer.unref?.(); } },
  } });
  store.flush = flush;
  return store;
}

return { InputError, defaultSettings, Store, fileStore };
})();
mods["contacts"] = (function () {
// Cleaning contact details, and reading a CSV of clients.

const cleanEmail = (s) => {
  const v = String(s ?? '').trim().toLowerCase();
  if (!v) return '';
  return /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[a-z]{2,}$/.test(v) && v.length <= 200 ? v : null;
};

/** Phone numbers as +15551234567. A number without a country code gets the default one. */
function cleanPhone(s, country = '1') {
  const raw = String(s ?? '').trim();
  if (!raw) return '';
  const digits = raw.replace(/[^\d]/g, '');
  if (raw.startsWith('+')) return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  if (country === '1' && digits.length === 10) return `+1${digits}`;
  if (country === '1' && digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return digits.length >= 8 && digits.length <= 15 ? `+${country}${digits.replace(/^0/, '')}` : null;
}

const firstName = (name) => String(name ?? '').trim().split(/\s+/)[0] ?? '';

/** Rows from CSV text, as objects keyed by the header row (lower case). Handles quotes. */
function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  const s = String(text ?? '').replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',' || c === ';' || c === '\t') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const data = rows.filter((r) => r.some((x) => x.trim()));
  if (!data.length) return [];
  const head = data[0].map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, '_'));
  return data.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}

/** Pulls the usual columns out of a CSV row, whatever the export called them. */
function fromRow(r) {
  const pick = (...keys) => { for (const k of keys) if (r[k]) return r[k]; return ''; };
  const name = pick('name', 'full_name', 'contact', 'contact_name') || [pick('first_name', 'firstname', 'first'), pick('last_name', 'lastname', 'last')].filter(Boolean).join(' ');
  return { name, email: pick('email', 'email_address', 'e_mail'), phone: pick('phone', 'phone_number', 'mobile', 'cell'), company: pick('company', 'business', 'organization', 'organisation'), notes: pick('notes', 'note', 'message') };
}

return { cleanEmail, cleanPhone, firstName, parseCsv, fromRow };
})();
mods["when"] = (function () {
// Dates and times in a time zone: yours, or the person you're calling.

const fmts = new Map();
function fmt(tz) {
  if (!fmts.has(tz)) fmts.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' }));
  return fmts.get(tz);
}
function validZone(tz) { try { fmt(tz); return true; } catch { return false; } }
/** The wall clock in a time zone. */
function local(ms, tz) {
  const p = Object.fromEntries(fmt(tz).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, hour: +p.hour, minute: +p.minute, weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
}
/** The moment a wall-clock date and time happens in a time zone. */
function at(date, time, tz) {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const want = Date.UTC(y, mo - 1, d, h, mi);
  let guess = want;
  for (let i = 0; i < 3; i++) {
    const l = local(guess, tz);
    const [ly, lm, ld] = l.date.split('-').map(Number);
    const [lh, lmi] = l.time.split(':').map(Number);
    guess += want - Date.UTC(ly, lm - 1, ld, lh, lmi);
  }
  return guess;
}
const addDays = (date, n) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** The Monday of the week a date is in. */
function monday(date) { const wd = new Date(`${date}T12:00:00Z`).getUTCDay(); return addDays(date, wd === 0 ? -6 : 1 - wd); }
/** "Tue 8:00 AM" in a time zone. */
function label(ms, tz, { long = false } = {}) {
  const o = long ? { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: tz } : { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: tz };
  return new Intl.DateTimeFormat('en-US', o).format(new Date(ms)).replace(',', '');
}

return { validZone, local, at, addDays, monday, label };
})();
mods["research"] = (function () {
// Reading a prospect's website, and filling in an email template. Only the page's own words are
// kept, so whatever writes the email can only use what the prospect says about themselves.

const FREE_MAIL = ['gmail.com', 'googlemail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'icloud.com', 'me.com', 'aol.com', 'proton.me', 'protonmail.com', 'gmx.com', 'mail.com', 'yandex.com', 'zoho.com', 'fastmail.com', 'hey.com'];
const DOMAIN = /^(?=.{3,200}$)([a-z0-9-]+\.)+[a-z]{2,}$/;

/** "fernway.studio" from "https://www.Fernway.studio/about". Empty for nothing, null for nonsense. */
function cleanDomain(v) {
  const d = String(v ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/?#:].*$/, '');
  if (!d) return '';
  return DOMAIN.test(d) ? d : null;
}

/** The website to read for a prospect: the one you gave, or their work email's domain. */
function siteFor(p) {
  const own = cleanDomain(p.website);
  if (own) return own;
  const d = String(p.email ?? '').split('@')[1] ?? '';
  return d && !FREE_MAIL.includes(d) ? d : '';
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', mdash: '-', ndash: '-', hellip: '...' };
const decode = (s) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => {
  if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 31 && n < 0x10ffff ? String.fromCodePoint(n) : ' '; }
  return ENTITIES[e.toLowerCase()] ?? m;
});

/** The title, description and visible text of a web page. */
function pageText(html) {
  const h = String(html ?? '').slice(0, 2e6);
  const title = decode((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(h)?.[1] ?? '').replace(/\s+/g, ' ').trim()).slice(0, 200);
  const meta = /<meta[^>]+(?:name|property)=["'](?:description|og:description)["'][^>]*>/i.exec(h)?.[0] ?? '';
  const description = decode(/content=["']([^"']*)["']/i.exec(meta)?.[1] ?? '').replace(/\s+/g, ' ').trim().slice(0, 400);
  const text = decode(h
    .replace(/<(script|style|noscript|svg|template|iframe|nav|footer|title|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|h[1-6]|li|section|article|br|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' '))
    .split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter((l) => l.length > 2).join('\n').slice(0, 6000);
  return { title, description, text };
}

/** Reads a prospect's home page. Returns null if it can't be read. */
async function readSite(f, domain, { timeoutMs = 12000 } = {}) {
  if (!f || !domain) return null;
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
  try {
    const res = await f(`https://${domain}/`, { headers: { Accept: 'text/html', 'User-Agent': 'Pointman (+https://github.com/amancollective/pointman)' }, redirect: 'follow', signal: ctl?.signal });
    if (!res.ok) return null;
    if (!/html/i.test(res.headers.get('content-type') ?? 'text/html')) return null;
    const page = pageText(await res.text());
    return page.text || page.description ? { url: `https://${domain}/`, ...page } : null;
  } catch { return null; } finally { if (timer) clearTimeout(timer); }
}

const FIELDS = ['first_name', 'last_name', 'company', 'title', 'opener', 'my_name', 'my_company'];

/** Checks a template's {{fields}}. Returns the unknown ones. */
function unknownFields(text) {
  return [...String(text ?? '').matchAll(/\{\{\s*([\w]+)\s*\}\}/g)].map((m) => m[1]).filter((f) => !FIELDS.includes(f));
}

/** Fills in {{first_name}} and the rest. A missing value is left out and reported. */
function render(text, vars) {
  const missing = [];
  const out = String(text ?? '').replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => {
    const v = String(vars[k] ?? '').trim();
    if (!v) { missing.push(k); return k === 'first_name' ? 'there' : ''; }
    return v;
  }).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/ {2,}/g, ' ').trim();
  return { text: out, missing: [...new Set(missing)] };
}

return { FREE_MAIL, cleanDomain, siteFor, pageText, readSite, FIELDS, unknownFields, render };
})();
mods["core"] = (function () {
// Pointman: an AI sales development rep you run yourself. You add prospects and a sequence of
// steps. When a step is due, Pointman reads the prospect's website and has Claude write the email
// (or fills in your template), and the draft waits for you. Nothing is sent until you approve it.
// Approved emails go out from your own mailbox inside your sending hours, a few minutes apart,
// up to a daily limit. A reply, a bounce or an unsubscribe stops the sequence for that person.
// LinkedIn steps come to you as to-dos; Pointman never signs in to LinkedIn.
// Also the dashboard's routes, shared by the server and the demo.
const { newId, newSecret, sealer, hmacHex } = mods["crypto"];
const { InputError } = mods["store"];
const { cleanEmail, parseCsv } = mods["contacts"];
const { local, validZone, label } = mods["when"];
const { siteFor, readSite, render, unknownFields, cleanDomain, FIELDS } = mods["research"];

const clean = (s, max = 200) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const longText = (s, max = 4000) => String(s ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').trim().slice(0, max);
const DAY = 864e5, MIN = 6e4;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const b64url = (s) => { let x = ''; for (const b of new TextEncoder().encode(s)) x += String.fromCharCode(b); return btoa(x).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64url = (s) => { try { return new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))); } catch { return ''; } };

const STATES = { new: 'Not started', active: 'In a sequence', replied: 'Replied', finished: 'Finished', stopped: 'Stopped', unsubscribed: 'Unsubscribed', bounced: 'Bounced' };
const ACTIONS = { visit: 'Visit their profile', connect: 'Send a connection request', message: 'Send a message' };
const PENDING = ['draft', 'approved'];

/** The address part of "Maya Ortiz <maya@tallyhouse.co>". */
function fromAddress(v) {
  const s = String(v ?? '').trim();
  const m = /^(.*?)<([^>]+)>$/.exec(s);
  const email = cleanEmail(m ? m[2] : s);
  if (!email) return null;
  return { email, name: m ? m[1].replace(/"/g, '').trim() : '' };
}

class Pointman {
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
async function dashboard(pm, method, path, body = {}) {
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

return { STATES, ACTIONS, fromAddress, Pointman, dashboard };
})();
mods["sim"] = (function () {
// A made-up agency-bookkeeping business, its prospects and their websites, and a stand-in for
// Claude that writes from the website's description. Used by the demo and the tests. Nothing in
// it is real and nothing is sent.
const { at } = mods["when"];

const TZ = 'America/New_York';
const DEMO_NOW = at('2026-12-15', '10:20', TZ);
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
function fakeFetch() {
  return async (url) => {
    const host = new URL(url).hostname.replace(/^www\./, '');
    const s = SITES[host];
    const res = (status, body) => ({ ok: status < 400, status, headers: { get: (h) => (h.toLowerCase() === 'content-type' ? 'text/html; charset=utf-8' : null) }, text: async () => body });
    if (!s) return res(503, 'Service unavailable');
    return res(200, `<html><head><title>${s[0]}</title><meta name="description" content="${s[1]}"></head><body><nav>Home Work About</nav><h1>${s[0]}</h1><p>${s[1]}</p>${s[2].split('\n').map((l) => `<p>${l}</p>`).join('')}<script>track()</script></body></html>`);
  };
}

/** A stand-in for Claude: writes a short email from the site's description, and nothing else. */
function fakeWriter() {
  return async ({ mode, prospect: p, page }) => {
    const fact = page?.description ?? '';
    const said = fact.replace(/\.$/, '');
    if (mode === 'opener') return { opener: fact ? `I read on your site that ${said}.` : '', facts: fact ? [fact] : [] };
    if (!fact) return { subject: `month-end at ${p.company || 'your agency'}`, body: `Hi ${p.first || 'there'},\n\nI help agencies close their books each month without the owner chasing receipts. Is month-end a headache for you at the moment?\n\nIf it is, I'd be glad to walk you through how it works in 15 minutes.`, facts: [], unsure: true };
    return { subject: `month-end at ${p.company}`, body: `Hi ${p.first},\n\nI read on your site that ${said}. Agencies at that stage often find month-end takes a few days of someone's time, between client retainers, contractor bills and receipts.\n\nIs that a headache for you at the moment? If it is, I'd be glad to show you how we handle it in 15 minutes.`, facts: [fact], unsure: false };
  };
}

/** Records what would have been sent. */
function fakeSender(sent = []) {
  return { sent, email: async (server, msg) => { sent.push({ to: msg.to, subject: msg.subject, text: msg.text, inReplyTo: msg.inReplyTo }); return { accepted: [msg.to] }; } };
}

const SEQUENCE = {
  name: 'Agency owners',
  steps: [
    { kind: 'email', wait: 0, mode: 'write', brief: 'A short first email. Mention one specific thing from their website, then ask whether month-end close is a headache for them. Offer a 15-minute call.' },
    { kind: 'linkedin', wait: 2, action: 'connect', note: 'Send a connection request without a note.' },
    { kind: 'email', wait: 3, mode: 'template', subject: '', body: 'Hi {{first_name}},\n\nFollowing up on my note last week. Most agency owners I talk to lose a few days every month to chasing receipts and matching client retainers to invoices. We take that off your plate for a fixed monthly fee.\n\nWould a quick call next week be worth it?' },
    { kind: 'email', wait: 4, mode: 'template', subject: '', body: 'Hi {{first_name}},\n\nI\'ll leave it here. If month-end ever starts eating into your week at {{company}}, reply to this and I\'ll send over how we work with agencies.' },
  ],
};

const PROSPECTS = [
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

const SETTINGS = {
  company: 'Tallyhouse', senderName: 'Maya Ortiz', tz: TZ,
  offer: 'Tallyhouse does month-end bookkeeping for design and marketing agencies: reconciling client retainers, contractor bills and receipts, and a closed set of books by the 5th, for a fixed monthly fee.',
  voice: 'Warm, plain and brief. No hype.',
  address: '120 Congress Ave, Suite 400, Austin, TX 78701',
  mail: { host: 'smtp.example.com', port: 587, user: 'maya@tallyhouse.co', from: 'Maya Ortiz <maya@tallyhouse.co>', pass: 'demo-password' },
  dailyCap: 30, gapMinutes: 4,
};

/** Builds the demo's week: earlier sends, a reply, an unsubscribe, to-dos, and drafts waiting today. */
async function demoSetup(pm, clock) {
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

return { DEMO_NOW, fakeFetch, fakeWriter, fakeSender, SEQUENCE, PROSPECTS, SETTINGS, demoSetup };
})();
window.PointmanEngine = mods;
})();
