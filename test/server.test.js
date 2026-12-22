import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer, staticFile } from '../server.mjs';
import { NOW } from './helpers.js';
import * as sim from '../src/sim.js';

async function start(env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pointman-'));
  const sender = sim.fakeSender();
  const server = await createServer({ env: { POINTMAN_PASSWORD: 'correct horse', POINTMAN_PUBLIC_URL: 'https://pm.example', ...env }, dataDir: dir, log: () => {}, now: () => NOW, fetch: sim.fakeFetch(), sender, writer: sim.fakeWriter(), inbox: async () => [] });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const call = async (method, p, body, headers = {}) => {
    const res = await fetch(base + p, { method, redirect: 'manual', headers: { 'X-Pointman': '1', ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let data = null; try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, headers: res.headers };
  };
  return { server, base, call, sender, stop: () => new Promise((r) => server.close(r)) };
}

test('sign in, a sequence, a prospect, approve, send, and nobody can approve without signing in', async () => {
  const { server, call, sender, stop } = await start();
  try {
    assert.equal((await call('GET', '/api/state')).status, 401);
    assert.equal((await call('POST', '/api/drafts/approve', { ids: [] })).status, 401);
    assert.equal((await call('POST', '/api/login', { password: 'nope' })).status, 401);
    assert.equal((await call('POST', '/api/login', { password: 'correct horse' })).status, 200);
    assert.equal((await call('POST', '/api/settings', { company: 'x' }, { 'X-Pointman': '' })).status, 403);
    const s = await call('POST', '/api/settings', { ...sim.SETTINGS, claude: { key: 'sk-ant-secret-key', model: 'some-model' } });
    assert.equal(s.data.mail.pass, true);
    assert.equal(s.data.claude.key, true);
    const seq = (await call('POST', '/api/sequences', { name: 'One', steps: [{ kind: 'email', mode: 'write', brief: 'Short first email.' }] })).data;
    const p = (await call('POST', '/api/prospects', { email: 'tom@northpaw.co', first: 'Tom', company: 'Northpaw Creative' })).data;
    assert.equal((await call('POST', '/api/prospects/enroll', { ids: [p.id], sequenceId: seq.id })).data.enrolled, 1);
    await call('POST', '/api/run');
    let st = (await call('GET', '/api/state')).data;
    const d = st.drafts.find((x) => x.state === 'draft');
    assert.match(d.body, /video production agency in Denver/);
    assert.equal(sender.sent.length, 0);
    assert.equal((await call('POST', `/api/drafts/${d.id}`, { body: `${d.body}\n\nP.S. Loved the Boulder studio news.`, approve: true })).status, 200);
    await call('POST', '/api/run');
    assert.equal(sender.sent.length, 1);
    assert.match(sender.sent[0].text, /P\.S\. Loved the Boulder studio news\./);
    st = (await call('GET', '/api/state')).data;
    assert.ok(!JSON.stringify(st).includes('sk-ant-secret-key'));
    assert.ok(!JSON.stringify(st).includes('demo-password'));
    assert.equal(server.store.data.settings.mail.pass.startsWith('v1.'), true);
  } finally { await stop(); }
});

test('the unsubscribe page, one-click unsubscribe, and events from other tools', async () => {
  const { server, base, call, stop } = await start();
  try {
    await call('POST', '/api/login', { password: 'correct horse' });
    await call('POST', '/api/settings', sim.SETTINGS);
    for (const e of ['tom@northpaw.co', 'priya@copperline.agency', 'lena@brighthollow.com']) await call('POST', '/api/prospects', { email: e });
    const url = await server.pm.unsubscribeUrl('tom@northpaw.co');
    const link = url.replace('https://pm.example', base);
    const page = await fetch(link);
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /won't get any more emails from Tallyhouse at <strong>tom@northpaw\.co<\/strong>/);
    assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
    assert.equal(server.pm.suppressed('tom@northpaw.co'), null, 'opening the page alone does nothing');
    // A mail app's one-click unsubscribe (RFC 8058): a form POST with no cookie.
    const one = await fetch(link, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
    assert.equal(one.status, 200);
    assert.ok(server.pm.suppressed('tom@northpaw.co'));
    assert.equal((await fetch(link.replace(/.$/, (c) => (c === 'a' ? 'b' : 'a')))).status, 404);
    // Events with the API key.
    const key = (await call('GET', '/api/state')).data.settings.apiKey;
    assert.equal((await call('POST', '/api/v1/events', { type: 'reply', email: 'priya@copperline.agency' }, { Authorization: 'Bearer nope' })).status, 401);
    const r = await call('POST', '/api/v1/events', { events: [{ type: 'reply', email: 'priya@copperline.agency' }, { type: 'bounce', email: 'lena@brighthollow.com' }, { type: 'nope', email: 'a@b.co' }] }, { Authorization: `Bearer ${key}` });
    assert.deepEqual(r.data.results.map((x) => x.ok), [true, true, false]);
    const st = (await call('GET', '/api/state')).data;
    assert.deepEqual(st.prospects.map((p) => p.state), ['unsubscribed', 'replied', 'bounced']);
  } finally { await stop(); }
});

test('static files stay inside site/, and a bad public address is refused', async () => {
  assert.equal(staticFile('/../server.mjs'), null);
  assert.equal(staticFile('/app/../../package.json'), null);
  assert.ok(staticFile('/public.css'));
  await assert.rejects(createServer({ env: { POINTMAN_PUBLIC_URL: 'ftp://x' }, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'pointman-')), log: () => {} }), /https:\/\//);
});
