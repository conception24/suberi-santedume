const DAY = 86400000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const IMAGE_RE = /^assets\/daily-hardest\/\d{4}-\d{2}-\d{2}\.png$/;

function jstDate(ms = Date.now()) {
  return new Date(ms + 9 * 3600000).toISOString().slice(0, 10);
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function replaceMetaProperty(html, property, content) {
  const escaped = escapeHtml(content);
  const re = new RegExp(`(<meta\\s+property="${property}"\\s+content=")[^"]*(">)`, 'i');
  return html.replace(re, (_, prefix, suffix) => `${prefix}${escaped}${suffix}`);
}

function replaceMetaName(html, name, content) {
  const escaped = escapeHtml(content);
  const re = new RegExp(`(<meta\\s+name="${name}"\\s+content=")[^"]*(">)`, 'i');
  return html.replace(re, (_, prefix, suffix) => `${prefix}${escaped}${suffix}`);
}

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  if ((request.method !== 'GET' && request.method !== 'HEAD') || url.pathname !== '/' || !env?.ASSETS) {
    return env.ASSETS.fetch(request);
  }

  try {
    const htmlRes = await env.ASSETS.fetch(new URL('/', url.origin).href);
    if (!htmlRes.ok) return env.ASSETS.fetch(request);

    const rawCard = url.searchParams.get('card');
    const cardParam = rawCard && DATE_RE.test(rawCard) ? rawCard : '';
    const targetDate = cardParam || jstDate(Date.now() - DAY);

    const metaRes = await env.ASSETS.fetch(new URL('/daily-hardest.json', url.origin).href);
    if (!metaRes.ok) return htmlRes;

    const meta = await metaRes.json();
    const entry = meta?.days?.[targetDate];
    if (!entry || entry.available !== true || typeof entry.image !== 'string' || !IMAGE_RE.test(entry.image)) {
      return htmlRes;
    }

    const imgUrl = `${url.origin}/${entry.image}`;
    const imgCheck = await env.ASSETS.fetch(imgUrl, { method: 'HEAD' });
    if (!imgCheck.ok) return htmlRes;

    let html = await htmlRes.text();
    const [, mStr, dStr] = targetDate.split('-');
    const labelDate = `${Number(mStr)}月${Number(dStr)}日`;
    const shareUrl = cardParam ? `${url.origin}/?card=${cardParam}` : `${url.origin}/`;

    html = replaceMetaProperty(html, 'og:title', `前日${labelDate}の難問 | すべり三手詰め`);
    html = replaceMetaProperty(html, 'og:description', '昨日みんなが一番悩んだ3手詰めはこちら！ぶつかるまで止まらない駒を3つ並べよう。');
    html = replaceMetaProperty(html, 'og:image:alt', `前日${labelDate}の難問盤面、すべり三手詰め`);
    html = replaceMetaProperty(html, 'og:url', shareUrl);
    html = replaceMetaProperty(html, 'og:image', imgUrl);
    html = replaceMetaName(html, 'twitter:image', imgUrl);

    const headers = new Headers(htmlRes.headers);
    headers.set('Content-Type', 'text/html; charset=utf-8');
    headers.set('Cache-Control', 'no-store');
    headers.delete('Content-Length');

    return new Response(request.method === 'HEAD' ? null : html, {
      status: htmlRes.status,
      headers,
    });
  } catch {
    return env.ASSETS.fetch(request);
  }
}
