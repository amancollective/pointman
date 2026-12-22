// Your settings, prospects, sequences, drafts and to-dos, kept in one JSON file (or in memory,
// for the demo). Your mail password and Claude key are kept encrypted.

export class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export const defaultSettings = () => ({
  company: 'Your company', senderName: '', tz: 'America/New_York',
  offer: '', voice: '', address: '',
  mail: { host: '', port: 587, user: '', from: '', pass: null, replyTo: '' },
  inbox: { host: '', port: 993, user: '', pass: null, on: false, checkedAt: null },
  days: [1, 2, 3, 4, 5], start: '09:00', end: '17:00',
  dailyCap: 30, gapMinutes: 4,
  claude: { key: null, model: '' },
  apiKey: '',
});

export class Store {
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
export async function fileStore(dir, opts = {}) {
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
