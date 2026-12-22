// Runs Pointman.
//   /app/                        the dashboard: emails to approve, to-dos, prospects, sequences
//   /u/<link>                    the unsubscribe page linked from every email (and its one-click POST)
//   /api/v1/events               tell Pointman about a reply, bounce or unsubscribe from another tool
// Settings:
//   PORT, HOST                   where to listen (default 127.0.0.1:8080; set HOST=0.0.0.0 on a server)
//   POINTMAN_PASSWORD            the dashboard password (needed when not on your own computer)
//   POINTMAN_SECRET              encrypts your mail password and Claude key, and signs links and sign-ins
//   POINTMAN_PUBLIC_URL          the https address of this server, for unsubscribe links (needed to send)
//   POINTMAN_DATA_DIR            where everything is kept (default ./data)
//   POINTMAN_TRUST_PROXY         set to 1 behind a proxy such as Render's
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { fileStore, InputError } from './src/store.js';
import { Pointman, dashboard } from './src/core.js';
import { claudeWriter } from './src/claude.js';
import { readInbox } from './src/imap.js';
import { askPage, donePage, badPage } from './src/pages.js';
import * as send from './src/send.js';
import { sameText, loadSecret, sessions, readCookie, sessionCookie, limiter, COOKIE } from './src/auth.js';
const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(here, 'site');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const PUBLIC_CSP = "default-src 'none'; img-src 'self'; style-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const LOOPBACK = (ip) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';

export function staticFile(urlPath) {
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch { return null; }
  if (rel.endsWith('/')) rel += 'index.html';
  const parts = rel.split('/').filter(Boolean);
  if (!parts.length || !['app', 'shared', 'fonts', 'logo.svg', 'favicon.svg', 'index.html', 'docs.css', 'public.css', 'example.png'].includes(parts[0])) return null;
  if (parts.some((p) => p === '..' || p.startsWith('.'))) return null;
  const file = path.join(SITE, ...parts);
  return file.startsWith(SITE + path.sep) ? file : null;
}

export async function createServer({ env = process.env, dataDir, log = console.log, now = () => Date.now(), fetch: f = globalThis.fetch, sender, inbox, writer } = {}) {
  const dir = dataDir ?? env.POINTMAN_DATA_DIR ?? path.join(here, 'data');
  const store = await fileStore(dir, { now });
  const password = env.POINTMAN_PASSWORD || '';
  const trustProxy = env.POINTMAN_TRUST_PROXY === '1';
  const secret = loadSecret(env, dir);
  const auth = sessions(secret, { now });
  const version = crypto.createHash('sha256').update(password).digest('hex').slice(0, 12);
  const loginLimit = limiter({ max: 10, windowMs: 15 * 60e3, now });
  const publicUrl = String(env.POINTMAN_PUBLIC_URL || '').replace(/\/$/, '');
  if (publicUrl && !/^https:\/\/[^\s/]+/.test(publicUrl) && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(publicUrl)) throw new Error('POINTMAN_PUBLIC_URL has to be an https:// address.');
  let cached = null;
  const write = writer ?? (async (x) => {
    const c = pm.settings.claude;
    if (!c.key || !c.model) return null;
    if (!cached || cached.sealed !== c.key || cached.model !== c.model) cached = { sealed: c.key, model: c.model, fn: claudeWriter({ apiKey: await pm.open(c.key), model: c.model, log: (level, text) => pm.log(level, text) }) };
    return cached.fn(x);
  });
  const pm = await Pointman.create({ store, secret: secret.toString('base64'), now, fetch: f, publicUrl, send: sender ?? { email: send.email }, inbox: inbox ?? readInbox, writer: write, log: (level, text) => { if (level !== 'ok') log(text); } });
  const sample = store.data.settings.mail.pass ?? store.data.settings.claude.key ?? store.data.settings.inbox.pass;
  if (sample) { try { await pm.open(sample); } catch { throw new Error('Pointman can\'t read its saved passwords with this POINTMAN_SECRET. Use the secret they were saved with, or enter your mail password and Claude key again.'); } }
  const apiLimit = limiter({ max: 600, windowMs: 60 * 60e3, now });
  const unsubLimit = limiter({ max: 60, windowMs: 60 * 60e3, now });
  const json = (res, status, data, extra = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
    res.end(JSON.stringify(data));
  };
  const html = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': PUBLIC_CSP }); res.end(body); };
  const remoteOf = (req) => (trustProxy ? String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress : req.socket.remoteAddress);
  const signedIn = (req) => {
    const ses = auth.read(readCookie(req.headers.cookie, COOKIE));
    if (ses?.who === 'owner' && password && ses.version === version) return true;
    return !password && LOOPBACK(remoteOf(req)) && !(req.headers['x-forwarded-for'] && !trustProxy);
  };
  async function readRaw(req, max) {
    const chunks = [];
    let total = 0;
    for await (const c of req) { total += c.length; if (total > max) throw new InputError('That\'s too big.', 413); chunks.push(c); }
    return Buffer.concat(chunks);
  }
  const readJson = async (req, max = 3e6) => { const t = (await readRaw(req, max)).toString('utf8'); try { return JSON.parse(t || '{}'); } catch { throw new InputError("The request isn't valid JSON."); } };

  /** The unsubscribe link. GET shows a button; POST (the button, or a mail app's one-click) unsubscribes. */
  async function unsubscribe(req, res, token) {
    if (!unsubLimit.take(remoteOf(req))) return html(res, 429, badPage());
    const email = await pm.emailFromToken(token);
    if (!email) return html(res, 404, badPage());
    if (req.method === 'POST') {
      await readRaw(req, 2000).catch(() => null);
      pm.unsubscribe(email, req.headers['content-type']?.includes('form') && !req.headers.origin && !req.headers.referer ? 'with one click in their mail app' : 'with the link');
      return html(res, 200, donePage(pm.settings.company, email));
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, POST' }); return res.end(); }
    return html(res, 200, askPage(pm.settings.company, email, token));
  }

  /** Events from your other tools: POST { type: reply | bounce | unsubscribe, email } or { events: [...] }. */
  async function apiEvents(req, res, url) {
    const key = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    if (!apiLimit.take(remoteOf(req))) return json(res, 429, { error: 'Too many requests. Wait a while.' });
    if (!key || key.length !== pm.settings.apiKey.length || !sameText(key, pm.settings.apiKey)) return json(res, 401, { error: 'Send your Pointman API key as "Authorization: Bearer <key>". It\'s under Settings.' });
    if (url.pathname !== '/api/v1/events' || req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }); return res.end(); }
    const b = await readJson(req, 200000);
    const out = [];
    for (const e of (Array.isArray(b.events) ? b.events : [b]).slice(0, 500)) {
      try { out.push({ ok: true, ...pm.event({ type: e.type, email: e.email, how: 'from your other tools' }) }); } catch (err) { if (!(err instanceof InputError)) throw err; out.push({ ok: false, error: err.message }); }
    }
    return json(res, 200, { results: out });
  }

  async function dash(req, res, url) {
    const method = req.method;
    const route = url.pathname.replace(/\/+$/, '');
    if (route === '/api/login' && method === 'POST') {
      if (req.headers['x-pointman'] !== '1') return json(res, 403, { error: 'Sign in from the dashboard.' });
      if (!loginLimit.take(remoteOf(req))) return json(res, 429, { error: 'Too many tries. Wait 15 minutes and try again.' });
      const b = await readJson(req, 10000);
      if (!password || !sameText(String(b.password ?? ''), password)) return json(res, 401, { error: password ? 'That password isn\'t right.' : 'Set POINTMAN_PASSWORD to sign in from another device.' });
      return json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(auth.make('owner', version), { secure: trustProxy || req.socket.encrypted, days: 30 }) });
    }
    if (route === '/api/logout' && method === 'POST') return json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', {}) });
    if (!signedIn(req)) return json(res, 401, { error: 'Please sign in.' });
    if (method !== 'GET' && req.headers['x-pointman'] !== '1') return json(res, 403, { error: 'Changes must come from the dashboard.' });
    const body = method === 'GET' ? {} : await readJson(req, 5e6);
    const r = await dashboard(pm, method, route, body);
    if (r) return json(res, r.status, r.data);
    return json(res, 404, { error: 'Not found.' });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let m;
    try {
      if (url.pathname === '/health') return json(res, 200, { ok: true });
      if ((m = /^\/u\/([^/]+)\/?$/.exec(url.pathname))) return await unsubscribe(req, res, m[1]);
      if (url.pathname.startsWith('/api/v1/')) return await apiEvents(req, res, url);
      if (url.pathname.startsWith('/api/')) return await dash(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
      if (url.pathname === '/' || url.pathname === '/app') { res.writeHead(302, { Location: '/app/' }); return res.end(); }
      const file = staticFile(url.pathname);
      if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found.'); }
      const headers = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
      if (file.endsWith('.html')) headers['Content-Security-Policy'] = CSP;
      res.writeHead(200, headers);
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      const status = e instanceof InputError ? e.status : 500;
      if (status === 500) log(e);
      if (res.headersSent) return res.end();
      json(res, status, { error: status === 500 ? 'Something went wrong.' : e.message });
    }
  });
  server.on('close', () => store.flush());
  Object.assign(server, { store, pm, password, publicUrl });
  // Every minute: read the inbox (every 10 minutes), get due steps ready, send one approved email if it's time.
  const timer = setInterval(() => pm.tick().catch((e) => log(e)), 60e3);
  timer.unref();
  server.on('close', () => clearInterval(timer));
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8080;
  let server;
  try { server = await createServer(); } catch (e) { console.error(e.message); process.exit(1); }
  server.listen(port, process.env.HOST || '127.0.0.1', () => {
    console.log(`Pointman is running at http://localhost:${port}/app/`);
    if (!server.password) console.log('  No POINTMAN_PASSWORD set, so the dashboard only works from this computer.');
    if (!server.publicUrl) console.log('  No POINTMAN_PUBLIC_URL set, so nothing will be sent: every email needs a working unsubscribe link.');
  });
  const stop = () => { server.store.flush(); process.exit(0); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
