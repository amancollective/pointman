// A small IMAP reader (RFC 9051), so Pointman can notice replies and bounces in your inbox and
// stop follow-ups. It opens the inbox read-only (EXAMINE), reads the headers and the start of
// recent messages, and changes nothing: no message is marked as read, moved or deleted.
// It runs on the server only, and only over TLS (port 993).

export class ImapError extends Error {
  constructor(message, code = 'IMAP') { super(message); this.name = 'ImapError'; this.code = code; }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const quote = (s) => `"${String(s).replace(/[\\"]/g, '\\$&')}"`;

async function open({ host, port, connect, servername }) {
  if (connect) return connect();
  const tls = await import('node:tls');
  return new Promise((res, rej) => {
    const s = tls.connect({ host, port, servername: servername ?? host }, () => res(s));
    s.once('error', (e) => rej(new ImapError(`Couldn't reach ${host}: ${e.message}`, 'NETWORK')));
  });
}

class Conn {
  constructor(sock, host, timeoutMs) {
    this.sock = sock; this.host = host; this.buf = Buffer.alloc(0); this.wake = null; this.err = null; this.n = 0;
    sock.on('data', (d) => { this.buf = Buffer.concat([this.buf, d]); this.wake?.(); });
    sock.on('error', (e) => { this.err = new ImapError(`The connection to ${host} failed: ${e.message}`, 'NETWORK'); this.wake?.(); });
    sock.on('close', () => { this.err ??= new ImapError(`${host} closed the connection.`, 'CLOSED'); this.wake?.(); });
    sock.setTimeout?.(timeoutMs, () => { this.err = new ImapError(`${host} stopped answering.`, 'TIMEOUT'); this.wake?.(); sock.destroy(); });
  }
  async more() { if (this.err) throw this.err; await new Promise((r) => { this.wake = r; }); this.wake = null; if (this.err && !this.buf.length) throw this.err; }
  /** One response line, with any {n} literals pulled in: { text, literals }. */
  async line() {
    let text = '';
    const literals = [];
    for (;;) {
      let i;
      while ((i = this.buf.indexOf('\r\n')) < 0) await this.more();
      const part = this.buf.subarray(0, i).toString('latin1');
      this.buf = this.buf.subarray(i + 2);
      const m = /\{(\d+)\}$/.exec(part);
      if (!m) return { text: text + part, literals };
      const n = Number(m[1]);
      while (this.buf.length < n) await this.more();
      literals.push(this.buf.subarray(0, n).toString('latin1'));
      this.buf = this.buf.subarray(n);
      text += part.slice(0, -m[0].length) + `\u0000${literals.length - 1}\u0000`;
    }
  }
  async run(cmd, what) {
    const tag = `p${++this.n}`;
    this.sock.write(`${tag} ${cmd}\r\n`);
    const untagged = [];
    for (;;) {
      const l = await this.line();
      if (l.text.startsWith(`${tag} `)) {
        if (!/^\S+ OK/i.test(l.text)) throw new ImapError(`${this.host} couldn't ${what}: ${l.text.slice(tag.length + 1)}`, /LOGIN/.test(cmd) ? 'AUTH' : 'IMAP');
        return untagged;
      }
      untagged.push(l);
    }
  }
}

const header = (block, name) => {
  const m = new RegExp(`^${name}:[ \\t]*((?:.*)(?:\\r?\\n[ \\t].*)*)`, 'im').exec(block);
  return m ? m[1].replace(/\r?\n[ \t]+/g, ' ').trim() : '';
};
/** Decodes =?UTF-8?B?...?= and =?UTF-8?Q?...?= words in a header. */
export function decodeWords(s) {
  return String(s).replace(/=\?([\w-]+)\?([bq])\?([^?]*)\?=/gi, (m, cs, how, data) => {
    try {
      const bytes = how.toLowerCase() === 'b' ? Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
        : Uint8Array.from(data.replace(/_/g, ' ').replace(/=([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), (c) => c.charCodeAt(0));
      return new TextDecoder(cs).decode(bytes);
    } catch { return m; }
  });
}
export const addressOf = (s) => (/<([^>]+)>/.exec(s)?.[1] ?? String(s).split(/\s/).find((w) => w.includes('@')) ?? '').trim().toLowerCase();

/** Turns one message's headers and the start of its text into what Pointman needs. */
export function readMessage(head, body = '') {
  const from = addressOf(decodeWords(header(head, 'From')));
  const subject = decodeWords(header(head, 'Subject'));
  const ids = (h) => [...header(head, h).matchAll(/<([^>]+)>/g)].map((m) => m[1]);
  const type = header(head, 'Content-Type').toLowerCase();
  const auto = /^(auto|out of office|automatic reply|abwesenheit|absence)/i.test(subject) || /auto-(replied|generated)/i.test(header(head, 'Auto-Submitted'));
  let bounce = null;
  if (type.includes('report') || /^(mailer-daemon|postmaster)@/.test(from) || /undeliver|delivery status|failure notice|returned mail/i.test(subject)) {
    const r = /(?:Final|Original)-Recipient:\s*rfc822;\s*<?([^\s>]+@[^\s>]+)>?/i.exec(body);
    bounce = r ? r[1].toLowerCase() : '';
  }
  return { from, subject, inReplyTo: [...ids('In-Reply-To'), ...ids('References')], auto: auto && bounce === null, bounce };
}

/**
 * Reads messages that arrived on or after `since` (a Date) in INBOX, without changing them.
 * server: { host, port = 993, user, pass, connect, timeoutMs }. Returns [{ uid, from, subject, inReplyTo, auto, bounce }].
 */
export async function readInbox(server, { since, max = 300 } = {}) {
  const { host, port = 993, user, pass } = server;
  if (port !== 993 && !server.connect) throw new ImapError('Pointman reads your inbox over TLS only, on port 993.', 'NO_TLS');
  const sock = await open({ host, port, connect: server.connect, servername: server.servername });
  const c = new Conn(sock, host, server.timeoutMs ?? 30000);
  try {
    const hello = await c.line();
    if (!/^\* (OK|PREAUTH)/i.test(hello.text)) throw new ImapError(`${host} didn't greet like a mail server: ${hello.text.slice(0, 120)}`);
    try { await c.run(`LOGIN ${quote(user)} ${quote(pass)}`, 'sign in'); } catch (e) { throw new ImapError(`${host} didn't accept the user name or password for ${user}.`, 'AUTH'); }
    await c.run('EXAMINE INBOX', 'open the inbox');
    const d = new Date(since);
    const found = await c.run(`UID SEARCH SINCE ${d.getUTCDate()}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()}`, 'search the inbox');
    const uids = found.filter((l) => /^\* SEARCH/i.test(l.text)).flatMap((l) => l.text.replace(/^\* SEARCH/i, '').trim().split(/\s+/)).filter(Boolean).map(Number).slice(-max);
    const out = [];
    for (let i = 0; i < uids.length; i += 50) {
      const set = uids.slice(i, i + 50).join(',');
      const rows = await c.run(`UID FETCH ${set} (UID BODY.PEEK[HEADER.FIELDS (FROM SUBJECT IN-REPLY-TO REFERENCES CONTENT-TYPE AUTO-SUBMITTED)] BODY.PEEK[TEXT]<0.4000>)`, 'read the messages');
      for (const r of rows) {
        const uid = Number(/UID (\d+)/i.exec(r.text)?.[1]);
        if (!uid) continue;
        const lit = (label) => { const m = new RegExp(`${label}[^\\u0000]*?\\u0000(\\d+)\\u0000`, 'i').exec(r.text); return m ? r.literals[Number(m[1])] : ''; };
        out.push({ uid, ...readMessage(lit('HEADER\\.FIELDS'), lit('BODY\\[TEXT\\]')) });
      }
    }
    sock.write('p0 LOGOUT\r\n');
    sock.end();
    return out;
  } catch (e) { sock.destroy(); throw e; }
}
