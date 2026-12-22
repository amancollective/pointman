// Reading a prospect's website, and filling in an email template. Only the page's own words are
// kept, so whatever writes the email can only use what the prospect says about themselves.

export const FREE_MAIL = ['gmail.com', 'googlemail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'icloud.com', 'me.com', 'aol.com', 'proton.me', 'protonmail.com', 'gmx.com', 'mail.com', 'yandex.com', 'zoho.com', 'fastmail.com', 'hey.com'];
const DOMAIN = /^(?=.{3,200}$)([a-z0-9-]+\.)+[a-z]{2,}$/;

/** "fernway.studio" from "https://www.Fernway.studio/about". Empty for nothing, null for nonsense. */
export function cleanDomain(v) {
  const d = String(v ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/?#:].*$/, '');
  if (!d) return '';
  return DOMAIN.test(d) ? d : null;
}

/** The website to read for a prospect: the one you gave, or their work email's domain. */
export function siteFor(p) {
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
export function pageText(html) {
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
export async function readSite(f, domain, { timeoutMs = 12000 } = {}) {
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

export const FIELDS = ['first_name', 'last_name', 'company', 'title', 'opener', 'my_name', 'my_company'];

/** Checks a template's {{fields}}. Returns the unknown ones. */
export function unknownFields(text) {
  return [...String(text ?? '').matchAll(/\{\{\s*([\w]+)\s*\}\}/g)].map((m) => m[1]).filter((f) => !FIELDS.includes(f));
}

/** Fills in {{first_name}} and the rest. A missing value is left out and reported. */
export function render(text, vars) {
  const missing = [];
  const out = String(text ?? '').replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => {
    const v = String(vars[k] ?? '').trim();
    if (!v) { missing.push(k); return k === 'first_name' ? 'there' : ''; }
    return v;
  }).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/ {2,}/g, ' ').trim();
  return { text: out, missing: [...new Set(missing)] };
}
