import { isValidDate, jstDate, renderHardestCardPng, resolveHardestEntry, yesterdayDate } from '../_hardest.js';

export async function onRequest({ request, env }) {
  if (!['GET', 'HEAD'].includes(request.method)) {
    return new Response('Method Not Allowed', { status: 405 });
  }
  const url = new URL(request.url);
  const targetDate = url.searchParams.get('date') || yesterdayDate();
  if (!isValidDate(targetDate) || targetDate > jstDate()) {
    return new Response('Invalid date', { status: 400 });
  }

  const resolved = await resolveHardestEntry({ date: targetDate, env, origin: url.origin });
  if (!resolved?.entry?.available || !resolved.puzzle) {
    return new Response('Not Found', { status: 404 });
  }

  const png = await renderHardestCardPng({
    date: targetDate,
    puzzle: resolved.puzzle,
    env,
    origin: url.origin,
  });
  if (!png) {
    return new Response('Card template unavailable', { status: 500 });
  }

  const cacheAge = targetDate < jstDate() ? 86400 : 300;
  return new Response(request.method === 'HEAD' ? null : png, {
    status: 200,
    headers: {
      'Content-Type': 'image/png',
      'Cache-Control': `public, max-age=${cacheAge}`,
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
