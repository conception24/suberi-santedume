export const DAY = 86400000;
export const BANK_VERSION = 'neutreeko-mixed65-20261104-v3';
export const LEGACY_BANK_VERSION = 'neutreeko-200-20261022-v1';
export const MIXED_DAILY_START = '2026-11-04';
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const IMAGE_RE = /^assets\/daily-hardest\/\d{4}-\d{2}-\d{2}\.png$/;

const DIRS = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];

export function jstDate(ms = Date.now()) {
  return new Date(ms + 9 * 3600000).toISOString().slice(0, 10);
}

export function yesterdayDate(ms = Date.now()) {
  const t = Date.parse(`${jstDate(ms)}T00:00:00Z`);
  return Number.isFinite(t) ? new Date(t - DAY).toISOString().slice(0, 10) : jstDate(ms - DAY);
}

export function isValidDate(dateStr) {
  return typeof dateStr === 'string' && DATE_RE.test(dateStr)
    && Number.isFinite(Date.parse(dateStr)) && new Date(dateStr).toISOString().slice(0, 10) === dateStr;
}

export function bankVersionForDate(dateStr) {
  return dateStr < MIXED_DAILY_START ? LEGACY_BANK_VERSION : BANK_VERSION;
}

function moves(a, b) {
  const occ = new Set([...a, ...b]);
  const out = [];
  for (const p of a) {
    for (const [dx, dy] of DIRS) {
      let x = p % 5;
      let y = Math.floor(p / 5);
      while (x + dx >= 0 && x + dx < 5 && y + dy >= 0 && y + dy < 5 && !occ.has(x + dx + 5 * (y + dy))) {
        x += dx;
        y += dy;
      }
      const q = x + 5 * y;
      if (q !== p) out.push({ from: p, to: q });
    }
  }
  return out;
}

function moved(a, m) {
  return a.map(p => (p === m.from ? m.to : p));
}

function won(a) {
  const s = new Set(a);
  return a.some(p => [[1, 0], [0, 1], [1, 1], [-1, 1]].some(([dx, dy]) =>
    p % 5 + 2 * dx >= 0 && p % 5 + 2 * dx < 5
    && Math.floor(p / 5) + 2 * dy >= 0 && Math.floor(p / 5) + 2 * dy < 5
    && s.has(p + dx + 5 * dy) && s.has(p + 2 * dx + 10 * dy)
  ));
}

function isCounterThreat(puzzle) {
  return moves(puzzle.own, puzzle.other).some(first => {
    const a = moved(puzzle.own, first);
    return moves(puzzle.other, a).some(reply => won(moved(puzzle.other, reply)));
  });
}

function hashSeed(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seededRandom(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffledWith(items, random) {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function dailyOrder(dateStr, puzzles) {
  const canonical = puzzles.map((_, i) => i).sort((a, b) => puzzles[a].id - puzzles[b].id);
  const random = seededRandom(hashSeed(`${bankVersionForDate(dateStr)}:${dateStr}`));
  if (dateStr < MIXED_DAILY_START) {
    return shuffledWith(canonical.filter(i => puzzles[i].id <= 200), random).slice(0, 5);
  }
  const count = random() < 0.75 ? 3 : 4;
  const threat = shuffledWith(canonical.filter(i => isCounterThreat(puzzles[i])), random);
  const regular = shuffledWith(canonical.filter(i => !isCounterThreat(puzzles[i])), random);
  return shuffledWith([...threat.slice(0, count), ...regular.slice(0, 5 - count)], random);
}

function roundHalfToEven(val) {
  const floor = Math.floor(val);
  const frac = val - floor;
  if (frac === 0.5) return floor % 2 === 0 ? floor : floor + 1;
  return Math.round(val);
}

export function selectHardestRound(entries) {
  const rounds = [[], [], [], [], []];
  for (const item of entries) {
    const rms = item?.roundMs;
    if (Array.isArray(rms) && rms.length === 5 && rms.every(v => Number.isInteger(v) && v >= 0)) {
      for (let idx = 0; idx < 5; idx++) rounds[idx].push(rms[idx]);
    }
  }
  if (!rounds[0].length) return null;

  let best = null;
  for (let idx = 0; idx < 5; idx++) {
    const vals = [...rounds[idx]].sort((a, b) => a - b);
    const mid = vals.length >> 1;
    const med = vals.length % 2 === 1 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2;
    const avg = vals.reduce((sum, v) => sum + v, 0) / vals.length;
    const mx = vals[vals.length - 1];
    const better = !best
      || med > best.med
      || (med === best.med && (
        avg > best.avg
        || (avg === best.avg && (mx > best.mx || (mx === best.mx && idx < best.idx)))
      ));
    if (better) {
      best = { med, avg, mx, idx, round: idx + 1, medianMs: roundHalfToEven(med), players: vals.length };
    }
  }
  return { round: best.round, medianMs: best.medianMs, players: best.players };
}

export async function fetchAssetJson(env, origin, path) {
  if (!env?.ASSETS) return null;
  const res = await env.ASSETS.fetch(new URL(path, origin).href);
  if (!res.ok) return null;
  return res.json();
}

export async function queryDailyHardestFromDb({ date, env, puzzles }) {
  if (!env?.LEADERBOARD_DB || !isValidDate(date) || !Array.isArray(puzzles) || !puzzles.length) {
    return null;
  }
  const bank = bankVersionForDate(date);
  const { results } = await env.LEADERBOARD_DB.prepare(
    'SELECT round_ms FROM leaderboard_entries_v2 WHERE date = ? AND bank = ? AND round_ms IS NOT NULL ORDER BY created_at, client_hash'
  ).bind(date, bank).all();

  const parsedEntries = [];
  for (const row of results || []) {
    try {
      const roundMs = typeof row.round_ms === 'string' ? JSON.parse(row.round_ms) : row.round_ms;
      parsedEntries.push({ roundMs });
    } catch {}
  }

  const picked = selectHardestRound(parsedEntries);
  if (!picked) {
    return { entry: { available: false, date, players: 0 }, puzzle: null };
  }
  const order = dailyOrder(date, puzzles);
  const puzzle = puzzles[order[picked.round - 1]];
  if (!puzzle) {
    return { entry: { available: false, date, players: 0 }, puzzle: null };
  }
  return {
    entry: {
      available: true,
      date,
      bank,
      round: picked.round,
      puzzleId: puzzle.id,
      players: picked.players,
      medianMs: picked.medianMs,
      image: `assets/daily-hardest/${date}.png`,
    },
    puzzle,
  };
}

export async function resolveHardestEntry({ date, env, origin }) {
  if (!isValidDate(date)) return null;
  const [meta, puzzles] = await Promise.all([
    fetchAssetJson(env, origin, '/daily-hardest.json').catch(() => null),
    fetchAssetJson(env, origin, '/puzzles-v2.json').catch(() => null),
  ]);
  const staticEntry = meta?.days?.[date] || null;
  const dbResult = (env?.LEADERBOARD_DB && date <= jstDate() && Array.isArray(puzzles))
    ? await queryDailyHardestFromDb({ date, env, puzzles }).catch(() => null)
    : null;

  let entry = null;
  let puzzle = dbResult?.puzzle || null;
  if (dbResult?.entry?.available) {
    entry = dbResult.entry;
  } else if (staticEntry?.available === true && Number.isInteger(staticEntry.puzzleId)) {
    entry = staticEntry;
  }
  if (!entry) {
    return { entry: dbResult?.entry || staticEntry || { available: false, date, players: 0 }, puzzle: null, staticMeta: meta, staticMatches: false };
  }
  if (!puzzle && Array.isArray(puzzles)) {
    puzzle = puzzles.find(p => p.id === entry.puzzleId) || null;
  }
  const staticMatches = Boolean(
    staticEntry?.available === true
    && staticEntry.puzzleId === entry.puzzleId
    && typeof staticEntry.image === 'string'
    && IMAGE_RE.test(staticEntry.image)
  );
  return { entry, puzzle, staticMeta: meta, staticMatches };
}

// --- Fast 8-bit indexed PNG renderer for dynamic Cloudflare edge fallback ---
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(buf) {
  let s1 = 1;
  let s2 = 0;
  for (let i = 0; i < buf.length;) {
    let n = Math.min(buf.length - i, 5552);
    while (n--) {
      s1 += buf[i++];
      s2 += s1;
    }
    s1 %= 65521;
    s2 %= 65521;
  }
  return ((s2 << 16) | s1) >>> 0;
}

function pngChunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function decodeBase64Bytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function zlibStored(raw) {
  const maxBlk = 65535;
  const blocks = Math.ceil(raw.length / maxBlk);
  const out = new Uint8Array(2 + raw.length + blocks * 5 + 4);
  out[0] = 0x78;
  out[1] = 0x01;
  let pos = 2;
  let off = 0;
  while (off < raw.length) {
    const len = Math.min(maxBlk, raw.length - off);
    out[pos++] = off + len >= raw.length ? 1 : 0;
    out[pos++] = len & 0xff;
    out[pos++] = (len >>> 8) & 0xff;
    const nlen = (~len) & 0xffff;
    out[pos++] = nlen & 0xff;
    out[pos++] = (nlen >>> 8) & 0xff;
    out.set(raw.subarray(off, off + len), pos);
    pos += len;
    off += len;
  }
  new DataView(out.buffer).setUint32(pos, adler32(raw));
  return out;
}

export async function renderHardestCardPng({ date, puzzle, env, origin }) {
  if (!env?.ASSETS || !puzzle || !isValidDate(date)) return null;
  const [tplRes, packRes] = await Promise.all([
    env.ASSETS.fetch(new URL('/assets/hardest-template.bin', origin).href),
    env.ASSETS.fetch(new URL('/assets/hardest-pack.json', origin).href),
  ]);
  if (!tplRes.ok || !packRes.ok) return null;

  const [tplBuf, pack] = await Promise.all([tplRes.arrayBuffer(), packRes.json()]);
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  writer.write(new Uint8Array(tplBuf));
  writer.close();
  const rawBuf = new Uint8Array(await new Response(ds.readable).arrayBuffer());
  const stride = pack.w + 1;

  function stamp(sprite, dstX, dstY, clip) {
    const sw = sprite.w;
    const sh = sprite.h;
    const px = decodeBase64Bytes(sprite.b64);
    const xStart = clip ? Math.max(0, clip.minX - dstX) : 0;
    const xEnd = clip ? Math.min(sw, clip.maxX - dstX) : sw;
    const yStart = clip ? Math.max(0, clip.minY - dstY) : 0;
    const yEnd = clip ? Math.min(sh, clip.maxY - dstY) : sh;
    if (xStart >= xEnd || yStart >= yEnd) return;
    for (let y = yStart; y < yEnd; y++) {
      const srcOff = y * sw;
      const dstOff = (dstY + y) * stride + 1 + dstX;
      rawBuf.set(px.subarray(srcOff + xStart, srcOff + xEnd), dstOff + xStart);
    }
  }

  const [, mStr, dStr] = date.split('-');
  const keys = ['前日', ...String(Number(mStr)), '月', ...String(Number(dStr)), '日の難問'];
  const parts = keys.map(k => pack.tokens[k]).filter(Boolean);
  const totalW = parts.reduce((sum, p) => sum + p.w, 0);
  let x = Math.round(pack.pillCenterX - totalW / 2);
  for (const part of parts) {
    stamp(part, x, pack.pillTop);
    x += part.w;
  }

  const b = pack.board;
  for (const [pieces, isOwn] of [[puzzle.own, true], [puzzle.other, false]]) {
    for (const pos of pieces) {
      const r = Math.floor(pos / 5);
      const c = pos % 5;
      const sp = pack.stones[`${isOwn ? 'own' : 'other'}${pos % 2 === 1 ? 'Odd' : 'Even'}`];
      const cx = Math.round(b.bx + (c + 0.5) * b.cell);
      const cy = Math.round(b.by + (r + 0.5) * b.cell);
      stamp(sp, cx - b.ox, cy - b.oy, b);
    }
  }

  const ihdr = new Uint8Array(13);
  const ihdrDv = new DataView(ihdr.buffer);
  ihdrDv.setUint32(0, pack.w);
  ihdrDv.setUint32(4, pack.h);
  ihdr[8] = 8;
  ihdr[9] = 3;

  const chunks = [
    Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('PLTE', decodeBase64Bytes(pack.palette)),
    pngChunk('IDAT', zlibStored(rawBuf)),
    pngChunk('IEND', new Uint8Array(0)),
  ];
  const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}
