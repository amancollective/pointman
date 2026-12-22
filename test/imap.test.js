import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { readInbox, readMessage, decodeWords } from '../src/imap.js';

/** A pretend IMAP server with three messages. Records the commands it got. */
function fakeImap({ password = 'pw' } = {}) {
  const got = [];
  const msgs = {
    7: ['From: "Dana W" <dana@fernway.studio>\r\nSubject: Re: month-end at Fernway Studio\r\nIn-Reply-To: <pm.abc@tallyhouse.co>\r\n\r\n', 'Yes, let\'s talk.'],
    8: ['From: Mail Delivery System <MAILER-DAEMON@mx.example>\r\nSubject: Undelivered Mail Returned to Sender\r\nContent-Type: multipart/report; report-type=delivery-status\r\n\r\n', 'Final-Recipient: rfc822; tom@northpaw.co\r\nAction: failed\r\n'],
    9: ['From: priya@copperline.agency\r\nSubject: =?UTF-8?Q?Automatic_reply:_Out_of_office?=\r\nAuto-Submitted: auto-replied\r\n\r\n', 'Back Monday.'],
  };
  const server = net.createServer((sock) => {
    sock.write('* OK IMAP ready\r\n');
    let buf = '';
    sock.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        got.push(line);
        const [tag, cmd] = line.split(' ');
        if (cmd === 'LOGIN') sock.write(line.includes(`"${password}"`) ? `${tag} OK signed in\r\n` : `${tag} NO [AUTHENTICATIONFAILED] nope\r\n`);
        else if (cmd === 'EXAMINE') sock.write(`* 3 EXISTS\r\n${tag} OK [READ-ONLY] done\r\n`);
        else if (cmd === 'UID' && line.includes('SEARCH')) sock.write(`* SEARCH 7 8 9\r\n${tag} OK done\r\n`);
        else if (cmd === 'UID' && line.includes('FETCH')) {
          for (const [uid, [h, b]] of Object.entries(msgs)) sock.write(`* ${uid - 6} FETCH (UID ${uid} BODY[HEADER.FIELDS (FROM SUBJECT IN-REPLY-TO REFERENCES CONTENT-TYPE AUTO-SUBMITTED)] {${Buffer.byteLength(h)}}\r\n${h} BODY[TEXT]<0> {${Buffer.byteLength(b)}}\r\n${b})\r\n`);
          sock.write(`${tag} OK done\r\n`);
        } else if (cmd === 'LOGOUT') { sock.write(`* BYE\r\n${tag} OK bye\r\n`); sock.end(); }
        else sock.write(`${tag} BAD what\r\n`);
      }
    });
  });
  return { server, got };
}

test('reads replies and bounces without changing the inbox', async () => {
  const { server, got } = fakeImap();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const connect = () => net.connect(server.address().port, '127.0.0.1');
  try {
    const out = await readInbox({ host: 'imap.example.com', user: 'maya@tallyhouse.co', pass: 'pw', connect }, { since: new Date('2026-12-08T00:00:00Z') });
    assert.deepEqual(out.map((m) => [m.uid, m.from, m.auto, m.bounce]), [[7, 'dana@fernway.studio', false, null], [8, 'mailer-daemon@mx.example', false, 'tom@northpaw.co'], [9, 'priya@copperline.agency', true, null]]);
    assert.deepEqual(out[0].inReplyTo, ['pm.abc@tallyhouse.co']);
    assert.ok(got.some((l) => / EXAMINE INBOX$/.test(l)), 'opens the inbox read-only');
    assert.ok(got.some((l) => /UID SEARCH SINCE 8-Dec-2026$/.test(l)));
    assert.ok(got.filter((l) => / UID FETCH /.test(l)).every((l) => l.includes('BODY.PEEK')), 'never marks anything as read');
    assert.ok(!got.some((l) => /STORE|EXPUNGE|COPY|MOVE|SELECT/.test(l)));
    await assert.rejects(readInbox({ host: 'imap.example.com', user: 'maya', pass: 'wrong', connect }, { since: new Date() }), /didn't accept the user name or password/);
    await assert.rejects(readInbox({ host: 'imap.example.com', port: 143, user: 'maya', pass: 'pw' }, { since: new Date() }), /port 993/);
  } finally { server.close(); }
});

test('reading message headers', () => {
  assert.equal(decodeWords('=?UTF-8?B?w4lsaXNl?= <e@x.fr>'), 'Élise <e@x.fr>');
  const m = readMessage('From: Postmaster <postmaster@x.com>\r\nSubject: Delivery Status Notification (Failure)\r\n', 'no recipient line here');
  assert.equal(m.bounce, '');
  assert.equal(readMessage('From: a@b.co\r\nSubject: Out of office\r\n').auto, true);
});
