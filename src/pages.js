// The page someone sees when they click the unsubscribe link in an email. One click on the button
// takes them off the list; nothing else is asked. Server only.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function page(title, inner) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)}</title>
<link rel="stylesheet" href="/public.css">
</head>
<body>
<main class="card">
${inner}
</main>
</body>
</html>
`;
}

export function askPage(company, email, token) {
  return page(`Unsubscribe from ${company}`, `<h1>Unsubscribe from ${esc(company)}</h1>
<p>Press the button and you won't get any more emails from ${esc(company)} at <strong>${esc(email)}</strong>.</p>
<form method="post" action="/u/${esc(token)}">
<button type="submit">Unsubscribe</button>
</form>`);
}

export function donePage(company, email) {
  return page('You\'re unsubscribed', `<h1>You're unsubscribed</h1>
<p>${esc(company)} won't email <strong>${esc(email)}</strong> again. Sorry for the bother.</p>`);
}

export function badPage() {
  return page('That link doesn\'t work', `<h1>That link doesn't work</h1>
<p>It may have been cut short when it was copied. Reply to the email with "unsubscribe" and you'll be taken off the list.</p>`);
}
