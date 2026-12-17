import { resolveHardestEntry, yesterdayDate } from '../_hardest.js';

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    },
  });
}

export async function onRequest({ request, env }) {
  if (!['GET', 'HEAD'].includes(request.method)) {
    return json({ error: 'この操作には対応していません。' }, 405);
  }
  const url = new URL(request.url);
  const requested = url.searchParams.get('date');
  const targetDate = requested || yesterdayDate();
  const resolved = await resolveHardestEntry({ date: targetDate, env, origin: url.origin });
  if (!resolved) {
    return json({ error: '日付が正しくありません。' }, 400);
  }

  const days = { ...(resolved.staticMeta?.days || {}) };
  days[targetDate] = resolved.entry;
  const availableDates = Object.keys(days).filter(k => days[k]?.available === true);
  const payload = {
    latestDate: availableDates.length ? availableDates.sort().at(-1) : (resolved.staticMeta?.latestDate || ''),
    updatedAt: `${new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 19)}+09:00`,
    days,
  };
  return request.method === 'HEAD' ? new Response(null, { status: 200, headers: json(payload).headers }) : json(payload);
}
