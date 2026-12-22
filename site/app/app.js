/* Pointman's dashboard: emails to approve, LinkedIn to-dos, prospects, sequences and settings.
   On GitHub Pages (or with #demo) it runs a demo: the same code, with a made-up business,
   prospects and websites, kept in this tab. Nothing in it is real and no email is sent. */
(function () {
  'use strict';
  var E = window.PointmanEngine;
  if (location.hash.indexOf('#demo') === 0) { try { sessionStorage.setItem('pointman-demo', '1'); } catch (e) { /* private mode */ } history.replaceState(null, '', location.pathname + '#/'); }
  var DEMO = location.hostname.endsWith('github.io') || location.protocol === 'file:' || (function () { try { return sessionStorage.getItem('pointman-demo') === '1'; } catch (e) { return false; } })();
  var S = null, D = null, CLOCK = null;
  var ui = { busy: false, q: '', pstate: 'all', picked: {}, edit: null, edits: {} };
  var DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var $ = function (id) { return document.getElementById(id); };
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'text') n.textContent = v; else if (k === 'class') n.className = v; else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v; else if (k === 'checked' || k === 'disabled' || k === 'selected') n[k] = Boolean(v); else n.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(function (c) { if (c !== null && c !== undefined && c !== false) n.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c); });
    return n;
  }
  function toast(t) { var x = $('toast'); x.textContent = t; x.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { x.hidden = true; }, 6500); }
  function head(title, acts, sub) { return el('div', { class: 'head' }, [el('div', {}, [el('h1', { text: title }), sub ? el('p', { class: 'meta', text: sub }) : null]), el('div', { class: 'acts' }, acts || [])]); }
  function field(label, input, hint) { return el('label', {}, [label, hint ? el('span', { class: 'hint', text: hint }) : null, input]); }
  function btn(text, onclick, cls, extra) { return el('button', Object.assign({ class: 'btn ' + (cls || ''), type: 'button', text: text, onclick: onclick }, extra || {})); }
  function now() { return DEMO ? CLOCK.t : Date.now(); }
  function ago(iso) { var s = Math.round((now() - Date.parse(iso)) / 1000); if (s < 3600) return Math.max(1, Math.round(s / 60)) + ' min ago'; if (s < 86400) return Math.round(s / 3600) + ' h ago'; var d = Math.round(s / 86400); return d === 1 ? 'yesterday' : d + ' days ago'; }
  function when(iso) { return iso ? new Date(iso).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: S.settings.tz }) : ''; }
  function copy(text) { navigator.clipboard.writeText(text).then(function () { toast('Copied.'); }, function () { toast('Your browser didn\'t allow copying. Select it instead.'); }); }
  function initials(n) { return String(n || '').split(/\s+/).map(function (w) { return w[0] || ''; }).slice(0, 2).join('').toUpperCase(); }
  function prospect(id) { return S.prospects.find(function (p) { return p.id === id; }); }
  function sequence(id) { return S.sequences.find(function (q) { return q.id === id; }); }
  function nameOf(p) { return p ? ([p.first, p.last].filter(Boolean).join(' ') || p.email) : 'A deleted prospect'; }
  function st(k, label) { return el('span', { class: 'st ' + k, text: label || S.states[k] || k }); }
  function plural(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }

  async function call(method, path, body) {
    var r;
    if (DEMO) {
      r = await E.core.dashboard(D, method, path, body || {});
      if (!r) r = { status: 404, data: { error: 'Not found.' } };
      r = JSON.parse(JSON.stringify(r));
    } else {
      var res = await fetch(path, { method: method, credentials: 'same-origin', headers: Object.assign({ 'X-Pointman': '1' }, body !== undefined ? { 'Content-Type': 'application/json' } : {}), body: body === undefined ? undefined : JSON.stringify(body) });
      var data = {};
      try { data = await res.json(); } catch (e) { /* not JSON */ }
      if (res.status === 401) { showLogin(); throw new Error(data.error || 'Please sign in.'); }
      r = { status: res.status, data: data };
    }
    if (r.status >= 400) throw new Error(r.data.error || 'Something went wrong. Try again.');
    return r.data;
  }
  async function act(method, path, body, done) {
    if (ui.busy) return null;
    ui.busy = true;
    try { var r = await call(method, path, body); S = await call('GET', '/api/state'); var msg = typeof done === 'function' ? done(r) : done; if (msg) toast(msg); return r; } catch (e) { toast(e.message); return null; } finally { ui.busy = false; render(); }
  }
  async function demoSetup() {
    CLOCK = { t: E.sim.DEMO_NOW };
    var sent = [];
    D = await E.core.Pointman.create({ store: new E.store.Store({ now: function () { return CLOCK.t; } }), now: function () { return CLOCK.t; }, secret: 'demo-secret', demo: true, publicUrl: 'https://pointman.example', fetch: E.sim.fakeFetch(), writer: E.sim.fakeWriter(), send: E.sim.fakeSender(sent) });
    await E.sim.demoSetup(D, CLOCK);
    S = await D.state();
  }
  function run() {
    if (DEMO) { CLOCK.t += S.settings.gapMinutes * 60e3; }
    act('POST', '/api/run', {}, function (r) {
      var bits = [];
      if (r.made) bits.push('Got ' + plural(r.made, 'step') + ' ready.');
      if (r.sent) bits.push(DEMO ? 'Sent one email (in the demo, nothing really goes).' : 'Sent one email.');
      if (!bits.length) bits.push(S.today.why || 'Nothing was due.');
      return (DEMO ? 'The demo clock moved on ' + S.settings.gapMinutes + ' minutes. ' : '') + bits.join(' ');
    });
  }

  function route() { var h = location.hash.replace(/^#\/?/, ''); return (h || 'today').split('/'); }
  function render() {
    if (!S) return;
    $('shell').hidden = false;
    $('demo-bar').hidden = !DEMO;
    var v = route();
    var nav = { prospect: 'prospects', sequence: 'sequences' }[v[0]] || v[0];
    document.querySelectorAll('[data-nav]').forEach(function (a) { a.classList.toggle('on', a.getAttribute('data-nav') === nav); });
    var n = S.drafts.filter(function (d) { return d.state === 'draft'; }).length + S.tasks.filter(function (t) { return t.state === 'open'; }).length;
    $('n-today').textContent = n ? String(n) : ''; $('n-today').hidden = !n;
    var main = $('main');
    var keep = document.activeElement && main.contains(document.activeElement) ? document.activeElement.id : null;
    main.textContent = '';
    var page;
    if (v[0] === 'prospects') page = prospectsPage();
    else if (v[0] === 'prospect' && prospect(v[1])) page = prospectPage(prospect(v[1]));
    else if (v[0] === 'sequences') page = sequencesPage();
    else if (v[0] === 'sent') page = sentPage();
    else if (v[0] === 'settings') page = settingsPage();
    else if (v[0] === 'logs') page = logsPage();
    else page = todayPage();
    main.appendChild(page);
    if (keep && $(keep)) $(keep).focus();
  }

  /* -------------------------------------------------------------------- today */
  function who(p, extra) {
    return el('div', { class: 'who' }, [el('span', { class: 'av', text: initials(nameOf(p)) }), el('div', {}, [el('a', { href: '#/prospect/' + (p ? p.id : ''), class: 'plain' }, [el('b', { text: nameOf(p) })]), el('p', { class: 'meta', text: [p && p.title, p && p.company].filter(Boolean).join(', ') + (extra ? ' · ' + extra : '') })])]);
  }
  function footerPreview(p) {
    var s = S.settings;
    return el('p', { class: 'footer-preview', text: s.senderName + '\n' + s.company + '\n\n--\n' + (s.address || '(your postal address)') + '\nIf you\'d rather not hear from me, reply "no thanks" or unsubscribe here: (a link just for ' + (p ? p.email : 'them') + ')' });
  }
  function draftCard(d) {
    var p = prospect(d.prospectId), q = sequence(d.sequenceId);
    var subj = el('input', { id: 'sub-' + d.id, class: 'subject', value: d.subject, 'aria-label': 'Subject' });
    var body = el('textarea', { id: 'body-' + d.id, value: d.body, 'aria-label': 'Email', rows: 9 });
    var send = function (approve) { return act('POST', '/api/drafts/' + d.id, { subject: subj.value, body: body.value, approve: approve }, approve ? 'Approved. It goes out in your sending hours, in the order you approve.' : 'Saved.'); };
    return el('article', { class: 'card draft-card' }, [
      el('div', { class: 'row' }, [who(p, 'step ' + d.stepNo + ' of ' + d.steps + (q ? ' in ' + q.name : '')), d.inReplyTo ? el('span', { class: 'meta', text: 'Follow-up in the same thread' }) : null]),
      d.checks.length ? el('ul', { class: 'checks-list' }, d.checks.map(function (c) { return el('li', { text: c }); })) : null,
      el('div', { class: 'fields' }, [subj, body, footerPreview(p)]),
      d.facts && d.facts.length ? el('p', { class: 'facts' }, ['Written from their website: ', el('q', { text: d.facts.join(' ') })]) : null,
      el('div', { class: 'acts' }, [btn('Approve', function () { send(true); }, 'primary'), btn('Save changes', function () { send(false); }), btn('Skip this step', function () { act('POST', '/api/drafts/' + d.id + '/skip', {}, 'Skipped. The sequence moves on to the next step.'); }), btn('Stop for ' + (p ? (p.first || 'them') : 'them'), function () { act('POST', '/api/prospects/' + d.prospectId + '/stop', {}, 'Stopped. Nothing more goes to them.'); }, 'small danger')]),
    ]);
  }
  function todoRow(t) {
    var p = prospect(t.prospectId);
    return el('div', { class: 'todo' }, [who(p, S.actions[t.action]), el('div', { class: 'acts' }, [t.note ? el('span', { class: 'meta', text: t.note }) : null, p && p.linkedin ? el('a', { class: 'btn small', href: p.linkedin, target: '_blank', rel: 'noopener noreferrer', text: 'Open their profile' }) : el('span', { class: 'meta', text: 'No LinkedIn profile saved' }), btn('Done', function () { act('POST', '/api/tasks/' + t.id + '/done', {}, 'Done. The sequence moves on.'); }, 'small primary'), btn('Skip', function () { act('POST', '/api/tasks/' + t.id + '/skip', {}, 'Skipped.'); }, 'small')])]);
  }
  function todayPage() {
    var drafts = S.drafts.filter(function (d) { return d.state === 'draft'; });
    var waiting = S.drafts.filter(function (d) { return d.state === 'approved'; });
    var tasks = S.tasks.filter(function (t) { return t.state === 'open'; });
    var s = S.settings;
    var hours = s.days.map(function (d) { return DAYS[d]; }).join(', ') + ', ' + s.start + ' to ' + s.end;
    return el('div', {}, [
      head('Today', [btn(DEMO ? 'Run now (moves the demo clock)' : 'Run now', run)], drafts.length || tasks.length ? plural(drafts.length, 'email') + ' to approve and ' + plural(tasks.length, 'LinkedIn to-do') + '.' : 'Nothing needs you right now.'),
      !S.readiness.ready ? el('div', { class: 'card' }, [el('h2', { text: 'Before anything can be sent' }), el('ul', {}, S.readiness.missing.map(function (m) { return el('li', { text: m }); }))]) : null,
      el('div', { class: 'card status' }, [
        el('div', { class: 'cell' }, [el('span', { class: 'big', text: S.today.sent + ' / ' + S.today.cap }), el('span', { class: 'meta', text: 'sent today' })]),
        el('div', { class: 'cell' }, [el('span', { class: 'big', text: String(waiting.length) }), el('span', { class: 'meta', text: 'approved and waiting' })]),
        el('div', { class: 'cell' }, [el('b', { text: S.today.next ? 'Next email: ' + S.today.label : S.today.why }), el('span', { class: 'meta', text: 'Sending hours: ' + hours + ', ' + s.gapMinutes + ' minutes apart.' })]),
      ]),
      drafts.length ? el('div', { class: 'row', style: null }, [el('h2', { text: 'To approve' }), drafts.length > 1 ? btn('Approve all ' + drafts.length, function () { if (confirm('Approve all ' + drafts.length + ' emails as they are now? Changes you haven\'t saved are left out.')) act('POST', '/api/drafts/approve', { ids: drafts.filter(function (d) { return d.subject && d.body; }).map(function (d) { return d.id; }) }, function (r) { return 'Approved ' + plural(r.approved, 'email') + '.'; }); }) : null]) : null,
      el('div', {}, drafts.map(draftCard)),
      tasks.length ? el('div', { class: 'card' }, [el('h2', { text: 'LinkedIn to-dos' }), el('p', { class: 'meta', text: 'Pointman doesn\'t sign in to LinkedIn. Do these yourself, then press Done and the sequence moves on.' })].concat(tasks.map(todoRow))) : null,
      waiting.length ? el('div', { class: 'card' }, [el('h2', { text: 'Approved and waiting to go' })].concat(waiting.map(function (d) { var p = prospect(d.prospectId); return el('div', { class: 'todo' }, [who(p, d.subject), btn('Take back', function () { act('POST', '/api/drafts/' + d.id, {}, 'Taken back. It\'s waiting for your approval again.'); }, 'small')]); }))) : null,
    ]);
  }

  /* ---------------------------------------------------------------- prospects */
  function seqSelect(id, value, empty) {
    return el('select', { id: id }, [el('option', { value: '', text: empty || 'Choose a sequence' })].concat(S.sequences.map(function (q) { return el('option', { value: q.id, text: q.name, selected: q.id === value }); })));
  }
  function nextLabel(p) {
    if (p.state !== 'active') return '';
    var q = sequence(p.sequenceId);
    var pending = S.drafts.some(function (d) { return d.prospectId === p.id && (d.state === 'draft' || d.state === 'approved'); }) || S.tasks.some(function (t) { return t.prospectId === p.id && t.state === 'open'; });
    if (pending) return 'Waiting for you';
    return 'Step ' + (p.step + 1) + (q ? ' of ' + q.steps.length : '') + ', ' + when(p.nextAt);
  }
  function prospectsPage() {
    var q = el('input', { id: 'p-search', type: 'search', placeholder: 'Find a person or company', value: ui.q, oninput: function () { ui.q = q.value; render(); } });
    var list = S.prospects.filter(function (p) { return (ui.pstate === 'all' || p.state === ui.pstate) && (!ui.q || (nameOf(p) + ' ' + p.email + ' ' + p.company).toLowerCase().indexOf(ui.q.toLowerCase()) >= 0); });
    var tabs = [['all', 'All']].concat(Object.keys(S.states).map(function (k) { return [k, S.states[k]]; }));
    var picked = list.filter(function (p) { return ui.picked[p.id]; });
    var enrollSel = seqSelect('enroll-seq', '');
    var f = { email: el('input', { id: 'np-email', type: 'email', required: true }), first: el('input', { id: 'np-first' }), last: el('input', { id: 'np-last' }), company: el('input', { id: 'np-company' }), title: el('input', { id: 'np-title' }), website: el('input', { id: 'np-web', placeholder: 'northpaw.co' }), linkedin: el('input', { id: 'np-li', placeholder: 'https://www.linkedin.com/in/...' }) };
    var csv = el('textarea', { id: 'p-csv', rows: 3, placeholder: 'first_name,last_name,email,company,title,website,linkedin_url' });
    var file = el('input', { type: 'file', accept: '.csv,text/csv', 'aria-label': 'CSV file', onchange: function () { var x = file.files[0]; if (x) x.text().then(function (t) { csv.value = t; }); } });
    var impSeq = seqSelect('imp-seq', '', 'Don\'t start a sequence yet');
    return el('div', {}, [head('Prospects', [q], plural(S.prospects.length, 'person') .replace('persons', 'people') + ' on your list.'),
      el('div', { class: 'tabs', role: 'group', 'aria-label': 'Show' }, tabs.map(function (t) { return el('button', { type: 'button', class: ui.pstate === t[0] ? 'on' : '', 'aria-pressed': ui.pstate === t[0] ? 'true' : 'false', text: t[1], onclick: function () { ui.pstate = t[0]; render(); } }); })),
      el('div', { class: 'card table-wrap' }, [
        list.length ? el('table', {}, [el('thead', {}, [el('tr', {}, [el('th', {}, [el('input', { type: 'checkbox', 'aria-label': 'Pick all shown', checked: picked.length === list.length, onchange: function (e) { list.forEach(function (p) { ui.picked[p.id] = e.target.checked; }); render(); } })]), el('th', { text: 'Name' }), el('th', { text: 'Company' }), el('th', { text: 'State' }), el('th', { text: 'Next' })])]), el('tbody', {}, list.map(function (p) {
          return el('tr', {}, [el('td', {}, [el('input', { type: 'checkbox', 'aria-label': 'Pick ' + nameOf(p), checked: !!ui.picked[p.id], onchange: function (e) { ui.picked[p.id] = e.target.checked; render(); } })]), el('td', {}, [el('a', { href: '#/prospect/' + p.id, text: nameOf(p) }), el('div', { class: 'meta', text: p.title || p.email })]), el('td', { text: p.company }), el('td', {}, [st(p.state)]), el('td', { class: 'meta', text: nextLabel(p) })]);
        }))]) : el('p', { class: 'meta', text: 'None here.' }),
        el('div', { class: 'inline', style: null }, [el('span', { class: 'meta', text: picked.length ? plural(picked.length, 'person').replace('persons', 'people') + ' picked.' : 'Pick people to start them on a sequence.' }), enrollSel, btn('Start sequence', function () { if (!picked.length) return toast('Pick some people first.'); act('POST', '/api/prospects/enroll', { ids: picked.map(function (p) { return p.id; }), sequenceId: enrollSel.value }, function (r) { ui.picked = {}; return 'Started ' + r.enrolled + '. Their first step is waiting for you on Today.' + (r.skipped.length ? ' Left out: ' + r.skipped.join(' ') : ''); }); }, 'primary')]),
      ]),
      el('form', { class: 'card stack wide', onsubmit: function (e) { e.preventDefault(); var b = {}; Object.keys(f).forEach(function (k) { b[k] = f[k].value; }); act('POST', '/api/prospects', b, 'Added.'); } }, [el('h2', { text: 'Add a person' }), el('div', { class: 'two-col' }, [field('Email', f.email), field('Company', f.company)]), el('div', { class: 'two-col' }, [field('First name', f.first), field('Last name', f.last)]), el('div', { class: 'two-col' }, [field('Job title', f.title), field('Website', f.website, 'Read for the email. Left empty, Pointman uses their work email\'s domain.')]), field('LinkedIn profile', f.linkedin), el('div', {}, [el('button', { class: 'btn primary', type: 'submit', text: 'Add' })])]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Import a CSV' }), el('p', { class: 'meta', text: 'From Apollo, a spreadsheet or anything else: email, and first_name, last_name, company, title, website and linkedin_url if you have them. People already here or on your do-not-contact list are left out.' }), file, csv, field('Then', impSeq), el('div', {}, [btn('Import', function () { act('POST', '/api/prospects/import', { csv: csv.value, sequenceId: impSeq.value || undefined }, function (r) { return 'Added ' + r.added + (r.enrolled ? ' and started ' + r.enrolled + ' on the sequence' : '') + '.' + (r.skipped.length ? ' Skipped ' + r.skipped.length + ': ' + r.skipped.slice(0, 3).map(function (x) { return 'row ' + x.row + ', ' + x.reason; }).join(' ') : ''); }); })])]),
    ]);
  }
  function prospectPage(p) {
    var f = { email: el('input', { id: 'pp-email', type: 'email', value: p.email }), first: el('input', { id: 'pp-first', value: p.first }), last: el('input', { id: 'pp-last', value: p.last }), company: el('input', { id: 'pp-company', value: p.company }), title: el('input', { id: 'pp-title', value: p.title }), website: el('input', { id: 'pp-web', value: p.website }), linkedin: el('input', { id: 'pp-li', value: p.linkedin }), notes: el('textarea', { id: 'pp-notes', rows: 2, value: p.notes }) };
    var mails = S.drafts.filter(function (d) { return d.prospectId === p.id; }).sort(function (a, b) { return (a.sentAt || a.createdAt).localeCompare(b.sentAt || b.createdAt); });
    var todos = S.tasks.filter(function (t) { return t.prospectId === p.id; });
    var q = sequence(p.sequenceId);
    var r = p.research;
    return el('div', {}, [head(nameOf(p), [p.state === 'active' ? btn('They replied', function () { act('POST', '/api/prospects/' + p.id + '/replied', {}, 'Marked as replied. Their follow-ups stopped.'); }, 'primary') : null, p.state === 'active' ? btn('Stop', function () { act('POST', '/api/prospects/' + p.id + '/stop', {}, 'Stopped.'); }) : null], [p.title, p.company, p.email].filter(Boolean).join(' · ')),
      el('div', { class: 'card' }, [el('div', { class: 'row' }, [el('h2', { text: 'Where they are' }), st(p.state)]), el('p', { text: q ? (p.state === 'active' ? 'In ' + q.name + '. ' + nextLabel(p) + '.' : 'Was in ' + q.name + '.') : 'Not in a sequence.' }),
        el('ul', { class: 'history' }, mails.map(function (d) { return el('li', {}, [st(d.state), ' Step ' + d.stepNo + ': ' + (d.subject || '(no subject)') + (d.sentAt ? ', sent ' + when(d.sentAt) : '')]); }).concat(todos.map(function (t) { return el('li', {}, [st(t.state === 'open' ? 'draft' : t.state, t.state === 'open' ? 'To do' : t.state === 'done' ? 'Done' : 'Skipped'), ' Step ' + t.stepNo + ': ' + S.actions[t.action] + ' on LinkedIn']); }))),
        p.repliedAt ? el('p', { class: 'ok-text', text: 'Replied ' + when(p.repliedAt) + '.' }) : null]),
      el('div', { class: 'card' }, [el('h2', { text: 'Their website' }), r && r.page ? el('div', {}, [el('b', { text: r.page.title }), el('p', { text: r.page.description }), el('p', { class: 'meta', text: 'Read ' + ago(r.at) + ' from ' + r.page.url + '. Only this page\'s words are used to write to them.' })]) : el('p', { class: 'meta', text: r ? 'Couldn\'t be read ' + ago(r.at) + '.' : 'Not read yet. It\'s read when an email to them is written.' })]),
      el('form', { class: 'card stack wide', onsubmit: function (e) { e.preventDefault(); var b = {}; Object.keys(f).forEach(function (k) { b[k] = f[k].value; }); act('POST', '/api/prospects/' + p.id, b, 'Saved.'); } }, [el('h2', { text: 'Details' }), el('div', { class: 'two-col' }, [field('Email', f.email), field('Company', f.company)]), el('div', { class: 'two-col' }, [field('First name', f.first), field('Last name', f.last)]), el('div', { class: 'two-col' }, [field('Job title', f.title), field('Website', f.website)]), field('LinkedIn profile', f.linkedin), field('Notes', f.notes, 'Claude reads these when it writes to them'), el('div', { class: 'row left' }, [el('button', { class: 'btn', type: 'submit', text: 'Save' }), btn('Delete', function () { if (confirm('Delete ' + nameOf(p) + '? Emails already sent stay in Sent.')) act('DELETE', '/api/prospects/' + p.id).then(function (x) { if (x) location.hash = '#/prospects'; }); }, 'small danger')])]),
    ]);
  }

  /* ---------------------------------------------------------------- sequences */
  function blankStep(kind) { return kind === 'linkedin' ? { kind: 'linkedin', wait: 2, action: 'connect', note: '' } : { kind: 'email', wait: 3, mode: 'write', brief: '', subject: '', body: '' }; }
  function stepEditor(x, i, all) {
    var change = function (k) { return function (e) { x[k] = e.target.type === 'number' ? Number(e.target.value) : e.target.value; if (k === 'mode' || k === 'kind') render(); }; };
    var kids = [el('div', { class: 'row' }, [el('h3', { text: 'Step ' + (i + 1) }), el('div', { class: 'acts' }, [i > 0 ? btn('Move up', function () { all.splice(i - 1, 0, all.splice(i, 1)[0]); render(); }, 'small') : null, btn('Remove', function () { all.splice(i, 1); render(); }, 'small danger')])]),
      el('div', { class: 'inline' }, [field('Kind', el('select', { id: 'k-' + i, onchange: function (e) { all[i] = blankStep(e.target.value); render(); } }, [el('option', { value: 'email', text: 'Email', selected: x.kind === 'email' }), el('option', { value: 'linkedin', text: 'LinkedIn to-do', selected: x.kind === 'linkedin' })])), field(i === 0 ? 'Days after they start' : 'Days after the step before', el('input', { id: 'w-' + i, type: 'number', min: 0, max: 60, class: 'w90', value: x.wait, oninput: change('wait') }))])];
    if (x.kind === 'linkedin') {
      kids.push(el('div', { class: 'two-col' }, [field('What to do', el('select', { id: 'a-' + i, onchange: change('action') }, Object.keys(S.actions).map(function (k) { return el('option', { value: k, text: S.actions[k], selected: x.action === k }); }))), field('Note to yourself', el('input', { id: 'n-' + i, value: x.note || '', oninput: change('note') }))]));
    } else {
      kids.push(field('How it\'s written', el('select', { id: 'm-' + i, onchange: change('mode') }, [el('option', { value: 'write', text: 'Claude writes it for each person', selected: x.mode === 'write' }), el('option', { value: 'template', text: 'My template, filled in', selected: x.mode === 'template' })])));
      if (x.mode === 'write') kids.push(field('What this email is for', el('textarea', { id: 'b-' + i, rows: 3, value: x.brief || '', oninput: change('brief') }), 'Claude reads this, your offer and their website. For example: "Short first email. Mention one thing from their site, then ask if month-end is a headache."'));
      else kids.push(field('Subject', el('input', { id: 's-' + i, value: x.subject || '', oninput: change('subject') }), i > 0 ? 'Leave empty to send it as a reply in the same thread' : ''), field('Email', el('textarea', { id: 'e-' + i, rows: 6, value: x.body || '', oninput: change('body') })), el('div', { class: 'fieldchips' }, ['Fields: '].concat(S.fields.map(function (k) { return el('code', { text: '{{' + k + '}}' }); }))), el('p', { class: 'meta', text: '{{opener}} is one sentence Claude writes from their website. Your signature, postal address and the unsubscribe line are added to every email.' }));
    }
    return el('div', { class: 'step' }, kids);
  }
  function sequencesPage() {
    if (ui.edit) {
      var e = ui.edit;
      var name = el('input', { id: 'sq-name', value: e.name, oninput: function () { e.name = name.value; } });
      return el('div', {}, [head(e.id ? 'Edit ' + e.name : 'New sequence', [btn('Cancel', function () { ui.edit = null; render(); }), btn('Save', function () { act('POST', '/api/sequences', e, 'Saved.').then(function (r) { if (r) ui.edit = null; render(); }); }, 'primary')]),
        el('div', { class: 'card stack wide' }, [field('Name', name), el('div', { class: 'stack wide' }, e.steps.map(function (x, i) { return stepEditor(x, i, e.steps); })), el('div', { class: 'acts' }, [btn('Add an email', function () { e.steps.push(blankStep('email')); render(); }), btn('Add a LinkedIn to-do', function () { e.steps.push(blankStep('linkedin')); render(); })])]),
        el('p', { class: 'meta', text: 'Changes apply to people already in the sequence from their next step. A reply, bounce or unsubscribe always ends it.' })]);
    }
    return el('div', {}, [head('Sequences', [btn('New sequence', function () { ui.edit = { name: '', steps: [blankStep('email')] }; ui.edit.steps[0].wait = 0; render(); }, 'primary')], 'The steps each person goes through, and how long to wait between them.'),
      S.sequences.length ? el('div', {}, S.sequences.map(function (q) {
        var active = S.prospects.filter(function (p) { return p.sequenceId === q.id && p.state === 'active'; }).length;
        var replied = S.prospects.filter(function (p) { return p.sequenceId === q.id && p.state === 'replied'; }).length;
        return el('div', { class: 'card' }, [el('div', { class: 'row' }, [el('h2', { text: q.name }), el('div', { class: 'acts' }, [btn('Edit', function () { ui.edit = JSON.parse(JSON.stringify(q)); render(); }, 'small'), btn('Delete', function () { if (confirm('Delete ' + q.name + '?')) act('DELETE', '/api/sequences/' + q.id, undefined, 'Deleted.'); }, 'small danger')])]), el('p', { class: 'meta', text: active + ' in it now, ' + replied + ' replied.' }), el('ol', {}, q.steps.map(function (x) { return el('li', { text: (x.kind === 'linkedin' ? 'LinkedIn: ' + S.actions[x.action] : x.mode === 'write' ? 'Email written by Claude: ' + x.brief : 'Email: ' + (x.subject || 'reply in the same thread')) + (x.wait ? ' (after ' + plural(x.wait, 'day') + ')' : '') }); }))]);
      })) : el('p', { class: 'card meta', text: 'No sequences yet.' }),
    ]);
  }

  /* --------------------------------------------------------------------- sent */
  function sentPage() {
    var list = S.drafts.filter(function (d) { return ['sent', 'failed'].indexOf(d.state) >= 0; });
    return el('div', {}, [head('Sent', [], 'The emails that went out, newest first, as you approved them. Each also had your signature, address and an unsubscribe link.'),
      el('div', { class: 'card' }, list.length ? list.map(function (d) { var p = prospect(d.prospectId); return el('details', { class: 'sent-item' }, [el('summary', {}, [el('span', {}, [el('b', { text: nameOf(p) }), ' · ' + d.subject]), el('span', { class: 'meta' }, [d.state === 'failed' ? st('failed', 'Not sent') : null, ' ' + when(d.sentAt || d.createdAt)])]), el('pre', { text: d.body }), d.error ? el('p', { class: 'bad-text', text: d.error }) : null]); }) : [el('p', { class: 'meta', text: 'Nothing sent yet.' })]),
    ]);
  }

  /* ---------------------------------------------------------- settings, logs */
  function settingsPage() {
    var s = S.settings;
    var inp = function (id, v, extra) { return el('input', Object.assign({ id: id, value: v == null ? '' : String(v) }, extra || {})); };
    var area = function (id, v, rows) { return el('textarea', { id: id, rows: rows || 3, value: v || '' }); };
    var pw = function (id, saved) { return el('input', { id: id, type: 'password', autocomplete: 'off', placeholder: saved ? 'Saved. Type a new one to change it.' : '' }); };
    var f = { senderName: inp('s-name', s.senderName), company: inp('s-co', s.company), offer: area('s-offer', s.offer, 4), voice: area('s-voice', s.voice, 2), address: area('s-addr', s.address, 2), host: inp('s-host', s.mail.host, { placeholder: 'smtp.gmail.com' }), port: inp('s-port', s.mail.port, { type: 'number', class: 'w90' }), user: inp('s-user', s.mail.user), pass: pw('s-pass', s.mail.pass), from: inp('s-from', s.mail.from, { placeholder: 'Maya Ortiz <maya@example.com>' }), replyTo: inp('s-reply', s.mail.replyTo), start: inp('s-start', s.start, { type: 'time' }), end: inp('s-end', s.end, { type: 'time' }), cap: inp('s-cap', s.dailyCap, { type: 'number', class: 'w90' }), gap: inp('s-gap', s.gapMinutes, { type: 'number', class: 'w90' }), tz: inp('s-tz', s.tz), ihost: inp('s-ihost', s.inbox.host, { placeholder: 'imap.gmail.com' }), iuser: inp('s-iuser', s.inbox.user), ipass: pw('s-ipass', s.inbox.pass), ion: el('input', { id: 's-ion', type: 'checkbox', checked: s.inbox.on }), key: pw('s-key', s.claude.key), model: inp('s-model', s.claude.model, { placeholder: 'A model ID from Anthropic\'s models page' }) };
    var days = DAYS.map(function (d, i) { return el('input', { type: 'checkbox', id: 's-d' + i, checked: s.days.indexOf(i) >= 0 }); });
    var testTo = el('input', { id: 's-test', type: 'email', placeholder: 'you@example.com' });
    var dnc = el('textarea', { id: 's-dnc', rows: 2, placeholder: 'One email address or domain per line' });
    var submit = function (e) {
      e.preventDefault();
      var b = { senderName: f.senderName.value, company: f.company.value, offer: f.offer.value, voice: f.voice.value, address: f.address.value, start: f.start.value, end: f.end.value, dailyCap: Number(f.cap.value), gapMinutes: Number(f.gap.value), tz: f.tz.value, days: days.map(function (x, i) { return x.checked ? i : -1; }).filter(function (i) { return i >= 0; }), mail: { host: f.host.value, port: Number(f.port.value), user: f.user.value, from: f.from.value, replyTo: f.replyTo.value }, inbox: { host: f.ihost.value, user: f.iuser.value, on: f.ion.checked }, claude: { model: f.model.value } };
      if (!DEMO) { if (f.pass.value) b.mail.pass = f.pass.value; if (f.ipass.value) b.inbox.pass = f.ipass.value; if (f.key.value) b.claude.key = f.key.value; }
      act('POST', '/api/settings', b, 'Saved.');
    };
    var base = DEMO ? 'https://pointman.example' : location.origin;
    return el('form', { onsubmit: submit }, [head('Settings', [el('button', { class: 'btn primary', type: 'submit', text: 'Save' })]),
      DEMO ? el('p', { class: 'note', text: 'In the demo, the mail server, inbox and Claude are pretend, and passwords and keys aren\'t saved.' }) : null,
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'You' }), el('div', { class: 'two-col' }, [field('Your name', f.senderName, 'Signs every email'), field('Company', f.company)]), field('What you offer', f.offer, 'Claude reads this when it writes. A few plain sentences: who it\'s for, what you do, what it costs them not to.'), field('How you write', f.voice, 'For example: warm, plain and brief. No hype.'), field('Postal address', f.address, 'Added to every email. Marketing email law in the US (CAN-SPAM) and elsewhere asks for it.')]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Your mailbox' }), el('div', { class: 'inline' }, [field('Mail server (SMTP)', f.host), field('Port', f.port, '587 or 465')]), el('div', { class: 'two-col' }, [field('User name', f.user), field('Password', f.pass, 'For Gmail and Google Workspace, an app password')]), el('div', { class: 'two-col' }, [field('From', f.from), field('Replies to', f.replyTo, 'Optional')]), el('div', { class: 'inline' }, [field('Send a test to', testTo), btn('Send test', function () { act('POST', '/api/test-email', { to: testTo.value }, 'Sent. Check that it arrived, and not in spam.'); })]), el('p', { class: 'meta', text: 'Use a mailbox on a domain you own with SPF, DKIM and DMARC set up. For cold email, many people use a second domain so their main one is protected.' })]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'When to send' }), el('div', { class: 'checks' }, DAYS.map(function (d, i) { return el('label', { class: 'check' }, [days[i], d]); })), el('div', { class: 'inline' }, [field('From', f.start), field('Until', f.end), field('Time zone', f.tz)]), el('div', { class: 'inline' }, [field('Most emails a day', f.cap, 'New mailboxes do best with 20 to 30'), field('Minutes between emails', f.gap)])]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Notice replies (optional)' }), el('p', { class: 'meta', text: 'Pointman can read your inbox every 10 minutes over IMAP to see replies and bounces, and stop those people\'s follow-ups. It opens the inbox read-only: it doesn\'t mark, move or delete anything. Without it, press "They replied" on the person.' }), el('label', { class: 'check' }, [f.ion, 'Watch my inbox']), el('div', { class: 'two-col' }, [field('IMAP server', f.ihost, 'Port 993'), field('User name', f.iuser)]), field('Password', f.ipass)]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Claude' }), el('p', { class: 'meta', text: 'Claude writes the emails for steps set to "Claude writes it", and the {{opener}} line in templates. Each email is one request on your Anthropic account. Without a key, you write those steps yourself.' }), el('div', { class: 'two-col' }, [field('API key', f.key, 'From console.anthropic.com'), field('Model', f.model, 'The model ID, as Anthropic lists it')])]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Do not contact' }), el('p', { class: 'meta', text: 'Nobody on this list is emailed or added again. People who unsubscribe are added for good.' }), dnc, el('div', {}, [btn('Add to the list', function () { act('POST', '/api/suppress', { values: dnc.value }, function (r) { return 'Added ' + r.added + '.'; }); })]),
        S.suppress.length ? el('table', {}, [el('tbody', {}, S.suppress.slice(0, 200).map(function (x) { return el('tr', {}, [el('td', { text: x.value }), el('td', { class: 'meta', text: { unsubscribed: 'Unsubscribed', bounced: 'Bounced', added: 'Added by you' }[x.reason] || x.reason }), el('td', { class: 'meta', text: when(x.at) }), el('td', {}, [x.reason !== 'unsubscribed' ? btn('Remove', function () { act('DELETE', '/api/suppress', { value: x.value }, 'Removed.'); }, 'small', { 'aria-label': 'Remove ' + x.value }) : null])]); }))]) : null]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Replies and bounces from your other tools' }), el('p', { class: 'meta', text: 'If your mail provider or a Zapier step can tell you about replies, bounces or unsubscribes, POST them to ' + base + '/api/v1/events as {"type": "reply", "email": "dana@example.com"} with this key.' }), el('div', { class: 'linkbox' }, [el('code', { text: s.apiKey }), btn('Copy', function () { copy(s.apiKey); }, 'small'), btn('Make a new key', function () { if (confirm('Make a new key? The old one stops working.')) act('POST', '/api/settings', { newApiKey: true }, 'New key made.'); }, 'small')])]),
    ]);
  }
  function logsPage() {
    return el('div', {}, [head('Logs'), el('div', { class: 'card table-wrap' }, [S.logs.length ? el('table', {}, [el('tbody', {}, S.logs.map(function (l) { return el('tr', {}, [el('td', { class: 'meta nowrap', text: when(l.at) }), el('td', { class: l.level === 'warn' ? 'bad-text' : '', text: l.text })]); }))]) : el('p', { class: 'meta', text: 'Nothing yet.' })])]);
  }

  function showLogin() { $('shell').hidden = true; $('login').hidden = false; $('login-password').focus(); }
  $('login-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var res = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Pointman': '1' }, body: JSON.stringify({ password: $('login-password').value }) });
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) { $('login-error').textContent = data.error || 'That didn\'t work.'; return; }
    $('login').hidden = true;
    start();
  });
  window.addEventListener('hashchange', function () { ui.edit = null; render(); $('main').focus(); });
  async function start() {
    try { if (DEMO) await demoSetup(); else S = await call('GET', '/api/state'); render(); } catch (e) { if (!$('login').hidden) return; toast(e.message); }
  }
  start();
})();
