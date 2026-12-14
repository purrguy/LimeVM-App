const NOT_FOUND = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>404 — LimeVM</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0c0a;
color:#e6eee2;font:15px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif;text-align:center}
main{padding:32px}img{width:56px;height:56px;margin-bottom:16px}
h1{font-size:48px;line-height:1;margin:0}
p{color:#93a38d;margin:10px 0 20px}
a{color:#b6ff1f;text-decoration:none}a:hover{text-decoration:underline}
</style></head><body><main>
<img src="https://lime.purrguy.me/logo.png" alt="LimeVM">
<h1>404</h1><p>Nothing here.</p>
<a href="https://lime.purrguy.me/">LimeVM</a></main></body></html>`;

function isBrowser(request) {
  const ua = (request.headers.get('user-agent') || '').toLowerCase();
  const accept = (request.headers.get('accept') || '').toLowerCase();
  const sec = (request.headers.get('sec-fetch-mode') || '').toLowerCase();
  return ua.includes('mozilla/') || accept.includes('text/html')
    || sec === 'navigate' || sec === 'nested-navigate' || sec === 'iframe';
}

export async function onRequest(context) {
  const { request } = context;
  if (!['GET', 'HEAD'].includes(request.method)) {
    return new Response('Method not allowed', { status: 405 });
  }
  const url = new URL(request.url);
  const raw = ['1', 'true', 'yes'].includes(
    (url.searchParams.get('raw') || '').toLowerCase());

  // Normal browser visits see a plain 404 page. Executor/loadstring requests
  // (non-browser UA or ?raw=1) are proxied to the script host.
  if (isBrowser(request) && !raw) {
    return new Response(NOT_FOUND, {
      status: 404,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex',
      },
    });
  }

  const target = 'https://purrguy.pythonanywhere.com' + url.pathname + url.search;
  const headers = new Headers();
  for (const [key, value] of request.headers) {
    const k = key.toLowerCase();
    if (k === 'host' || k === 'connection' || k === 'content-length') continue;
    headers.set(key, value);
  }
  const resp = await fetch(target, {
    method: request.method,
    headers,
    redirect: 'manual',
  });
  const out = new Headers(resp.headers);
  out.set('Cache-Control', 'no-store');
  out.set('X-Robots-Tag', 'noindex');
  out.set('Access-Control-Allow-Origin', '*');
  return new Response(resp.body, {
    status: resp.status,
    statusText: resp.statusText,
    headers: out,
  });
}
