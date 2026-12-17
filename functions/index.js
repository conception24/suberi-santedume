import { DATE_RE, resolveHardestEntry } from './_hardest.js';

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

    // Keep bare "/" on the stable default card so social crawlers never cache a stale rotating day.
    const rawCard = url.searchParams.get('card');
    const cardParam = rawCard && DATE_RE.test(rawCard) ? rawCard : '';
    if (!cardParam) return htmlRes;

    const resolved = await resolveHardestEntry({ date: cardParam, env, origin: url.origin });
    const entry = resolved?.entry;
    if (!entry || entry.available !== true) return htmlRes;

    let imgUrl = '';
    if (resolved.staticMatches) {
      const staticImgUrl = `${url.origin}/${entry.image}`;
      const imgCheck = await env.ASSETS.fetch(staticImgUrl, { method: 'HEAD' });
      if (imgCheck.ok) imgUrl = staticImgUrl;
    }
    if (!imgUrl && resolved.puzzle) {
      imgUrl = `${url.origin}/api/daily-hardest-card.png?date=${cardParam}`;
    }
    if (!imgUrl) return htmlRes;

    let html = await htmlRes.text();
    const [, mStr, dStr] = cardParam.split('-');
    const labelDate = `${Number(mStr)}月${Number(dStr)}日`;
    const shareUrl = `${url.origin}/?card=${cardParam}`;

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
