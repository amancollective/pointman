// Building an email and sending it through your own mail server (SMTP). Plain text, which reads
// like a person wrote it, with the headers mail providers look for: a one-click unsubscribe, and
// In-Reply-To so a follow-up lands in the same thread as the first email.
import { sendMail } from './smtp.js';

const enc = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
const b64 = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const wrap = (s) => b64(s).replace(/.{76}/g, '$&\r\n');
const addr = (s) => (/<([^>]+)>/.exec(s)?.[1] ?? s).trim();
const oneLine = (s) => String(s ?? '').replace(/[\r\n]+/g, ' ').trim();

export function compose({ from, to, replyTo, subject, text, messageId, inReplyTo, unsubscribe, date = new Date() }) {
  return [
    `From: ${oneLine(from)}`, `To: ${oneLine(to)}`, replyTo ? `Reply-To: ${oneLine(replyTo)}` : null, `Subject: ${enc(oneLine(subject))}`, `Date: ${date.toUTCString()}`,
    `Message-ID: <${messageId}>`, inReplyTo ? `In-Reply-To: <${inReplyTo}>` : null, inReplyTo ? `References: <${inReplyTo}>` : null, 'MIME-Version: 1.0',
    unsubscribe ? `List-Unsubscribe: <${unsubscribe}>` : null, unsubscribe ? 'List-Unsubscribe-Post: List-Unsubscribe=One-Click' : null,
    'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', wrap(text.replace(/\r?\n/g, '\r\n')), '',
  ].filter((l) => l !== null).join('\r\n');
}

/** Sends one email. msg.messageId is used as the Message-ID, so replies can be matched. */
export async function email(server, msg) {
  return sendMail(server, { from: addr(msg.from), recipients: [addr(msg.to)], raw: compose(msg) });
}
