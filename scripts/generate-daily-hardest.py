#!/usr/bin/env python3
"""Fetch daily leaderboard results, select the hardest puzzle, and render its X card image."""

import argparse
import base64
import datetime as dt
import json
import os
import statistics
import time
import urllib.parse
import urllib.request
import zlib
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

BANK_VERSION = "neutreeko-mixed65-20261104-v3"
LEGACY_BANK_VERSION = "neutreeko-200-20261022-v1"
MIXED_DAILY_START = "2026-11-04"
DEFAULT_API_BASE = "https://suberi-santedume.pages.dev/api/leaderboard"
KEEP_DAYS = 14
DAY_PREP_START_HOUR = 18
CARD_COMPARE_KEYS = ("available", "date", "bank", "round", "puzzleId", "players", "medianMs", "image")

W, H = 1200, 630
S = 3
SW, SH = W * S, H * S

INK = "#211b3c"
STONE_INK = "#30204e"
LEMON = "#ffe62d"
MINT = "#58f0bd"
PAPER = "#fffaf3"
CELL_LIGHT = "#fff9ee"
CELL_TINT = "#fce6f2"
GRID_LINE = "#d8c5d4"

DIRS = [(-1, -1), (0, -1), (1, -1), (-1, 0), (1, 0), (-1, 1), (0, 1), (1, 1)]


def jst_now() -> dt.datetime:
    return dt.datetime.now(dt.timezone(dt.timedelta(hours=9)))


def jst_date_str(days_offset: int = 0) -> str:
    return (jst_now() + dt.timedelta(days=days_offset)).strftime("%Y-%m-%d")


def find_font_path() -> str:
    env_font = os.environ.get("HARDEST_FONT_PATH", "").strip()
    candidates = [
        env_font,
        r"C:\Windows\Fonts\meiryob.ttc",
        r"C:\Windows\Fonts\YuGothB.ttc",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
        "/usr/share/fonts/noto-cjk/NotoSansCJK-Bold.ttc",
        "/usr/share/fonts/opentype/noto/NotoSansCJKjp-Bold.otf",
        "/usr/share/fonts/truetype/noto/NotoSansCJK-Bold.ttc",
    ]
    for path in candidates:
        if path and os.path.exists(path):
            return path
    raise FileNotFoundError(
        "日本語太字フォントが見つかりません。HARDEST_FONT_PATH を指定するか fonts-noto-cjk を入れてください。"
    )


# --- Exact dailyOrder / rules parity with dist/app.js ---
def moves(a: list[int], b: list[int]) -> list[tuple[int, int]]:
    occ = set(a) | set(b)
    out = []
    for p in a:
        for dx, dy in DIRS:
            x, y = p % 5, p // 5
            while 0 <= x + dx < 5 and 0 <= y + dy < 5 and (x + dx + 5 * (y + dy)) not in occ:
                x += dx
                y += dy
            q = x + 5 * y
            if q != p:
                out.append((p, q))
    return out


def moved(a: list[int], m: tuple[int, int]) -> list[int]:
    return [m[1] if p == m[0] else p for p in a]


def won(a: list[int]) -> bool:
    s = set(a)
    for p in a:
        px, py = p % 5, p // 5
        for dx, dy in ((1, 0), (0, 1), (1, 1), (-1, 1)):
            if 0 <= px + 2 * dx < 5 and 0 <= py + 2 * dy < 5:
                if (p + dx + 5 * dy) in s and (p + 2 * dx + 10 * dy) in s:
                    return True
    return False


def is_counter_threat(puzzle: dict) -> bool:
    own, other = puzzle["own"], puzzle["other"]
    for first in moves(own, other):
        nxt = moved(own, first)
        for reply in moves(other, nxt):
            if won(moved(other, reply)):
                return True
    return False


def hash_seed(text: str) -> int:
    h = 2166136261
    for ch in text:
        h ^= ord(ch)
        h = ((h * 16777619) & 0xFFFFFFFF)
    return h


def u32(x: int) -> int:
    return x & 0xFFFFFFFF


def i32(x: int) -> int:
    x &= 0xFFFFFFFF
    return x - 0x100000000 if (x & 0x80000000) else x


def imul32(a: int, b: int) -> int:
    return i32(u32(a) * u32(b))


def seeded_random(seed: int):
    state = i32(seed)

    def rng() -> float:
        nonlocal state
        state = i32(state + 0x6D2B79F5)
        t = imul32(state ^ (u32(state) >> 15), 1 | state)
        t = i32(t + imul32(t ^ (u32(t) >> 7), 61 | t)) ^ t
        return u32(t ^ (u32(t) >> 14)) / 4294967296.0

    return rng


def shuffled_with(items: list[int], rng) -> list[int]:
    a = list(items)
    for i in range(len(a) - 1, 0, -1):
        j = int(rng() * (i + 1))
        a[i], a[j] = a[j], a[i]
    return a


def bank_version_for_date(date_str: str) -> str:
    return LEGACY_BANK_VERSION if date_str < MIXED_DAILY_START else BANK_VERSION


def daily_order(date_str: str, puzzles: list[dict]) -> list[int]:
    canonical = sorted(range(len(puzzles)), key=lambda i: puzzles[i]["id"])
    rng = seeded_random(hash_seed(bank_version_for_date(date_str) + ":" + date_str))
    if date_str < MIXED_DAILY_START:
        return shuffled_with([i for i in canonical if puzzles[i]["id"] <= 200], rng)[:5]
    count = 3 if rng() < 0.75 else 4
    threat = shuffled_with([i for i in canonical if is_counter_threat(puzzles[i])], rng)
    regular = shuffled_with([i for i in canonical if not is_counter_threat(puzzles[i])], rng)
    return shuffled_with(threat[:count] + regular[: 5 - count], rng)


# --- Card renderer ---
def make_gradient(width: int, height: int) -> Image.Image:
    gw, gh = 160, 84
    g = Image.new("RGB", (gw, gh))
    px = g.load()
    c0, c1, c2 = (0x79, 0x2B, 0xFF), (0xD3, 0x13, 0xC6), (0xFF, 0x3E, 0x88)
    for y in range(gh):
        for x in range(gw):
            t = (x / (gw - 1)) * 0.62 + (y / (gh - 1)) * 0.38
            if t < 0.54:
                u = t / 0.54
                col = tuple(int(c0[i] + (c1[i] - c0[i]) * u) for i in range(3))
            else:
                u = (t - 0.54) / 0.46
                col = tuple(int(c1[i] + (c2[i] - c1[i]) * u) for i in range(3))
            px[x, y] = col
    return g.resize((width, height), Image.Resampling.BILINEAR).convert("RGBA")


def draw_shadow_round_rect(draw, box, r, fill, outline=INK, lw=4.0, dx=5, dy=6):
    x0, y0, x1, y1 = [v * S for v in box]
    r_s = r * S
    draw.rounded_rectangle([x0 + dx * S, y0 + dy * S, x1 + dx * S, y1 + dy * S], radius=r_s, fill=INK)
    draw.rounded_rectangle([x0, y0, x1, y1], radius=r_s, fill=fill, outline=outline, width=int(round(lw * S)))


def draw_ice_icon(draw, x, y, size):
    cx, cy = (x + size * 0.5) * S, (y + size * 0.5) * S
    r = size * 0.44 * S
    top = [(cx, cy - r), (cx + r * 0.9, cy - r * 0.48), (cx, cy + r * 0.04), (cx - r * 0.9, cy - r * 0.48)]
    left = [(cx - r * 0.9, cy - r * 0.48), (cx, cy + r * 0.04), (cx, cy + r), (cx - r * 0.9, cy + r * 0.48)]
    right = [(cx + r * 0.9, cy - r * 0.48), (cx, cy + r * 0.04), (cx, cy + r), (cx + r * 0.9, cy + r * 0.48)]
    draw.polygon(top, fill="#d8f5ff", outline="#193b68")
    draw.polygon(left, fill="#8ad8ff", outline="#193b68")
    draw.polygon(right, fill="#49b6f5", outline="#193b68")
    for poly in (top, left, right):
        draw.line(poly + [poly[0]], fill="#193b68", width=3 * S, joint="curve")
    draw.line([(cx - r * 0.45, cy - r * 0.48), (cx + r * 0.25, cy - r * 0.7)], fill="#ffffff", width=3 * S)
    dx, dy, dr = cx - r * 0.85, cy + r * 0.78, 5 * S
    draw.ellipse([dx - dr, dy - dr, dx + dr, dy + dr], fill="#b9ecff", outline="#193b68", width=2 * S)


def draw_stone(img: Image.Image, cx: float, cy: float, r: float, is_own: bool):
    draw = ImageDraw.Draw(img, "RGBA")
    cx_s, cy_s, r_s = cx * S, cy * S, r * S
    draw.ellipse([cx_s - r_s, cy_s - r_s + 8 * S, cx_s + r_s, cy_s + r_s + 8 * S], fill=(33, 27, 60, 70))
    base_col = "#372375" if is_own else "#c6a980"
    draw.ellipse([cx_s - r_s, cy_s - r_s + 5 * S, cx_s + r_s, cy_s + r_s + 5 * S], fill=base_col)
    fill_col = "#7e5ef3" if is_own else "#fffaf0"
    draw.ellipse([cx_s - r_s, cy_s - r_s, cx_s + r_s, cy_s + r_s], fill=fill_col, outline=STONE_INK, width=3 * S)
    hi_col = (176, 152, 255, 130) if is_own else (255, 255, 255, 210)
    draw.ellipse([cx_s - r_s * 0.68, cy_s - r_s * 0.72, cx_s + r_s * 0.55, cy_s + r_s * 0.35], fill=hi_col)
    ir = r_s * 0.62
    ring_col = (255, 255, 255, 75) if is_own else (180, 155, 115, 70)
    draw.ellipse([cx_s - ir, cy_s - ir, cx_s + ir, cy_s + ir], outline=ring_col, width=2 * S)


def _draw_card_base(font_path: str) -> tuple[Image.Image, dict]:
    """Render static card layout without dynamic date text or puzzle stones."""
    def get_font(size: int):
        return ImageFont.truetype(font_path, size * S, index=0)

    img = make_gradient(SW, SH)
    draw = ImageDraw.Draw(img, "RGBA")

    # Left column
    draw_ice_icon(draw, 52, 42, 62)
    f_logo = get_font(46)
    draw.text((128 * S, 46 * S), "すべり", font=f_logo, fill=LEMON, stroke_width=4 * S, stroke_fill=INK)
    w_suberi = draw.textlength("すべり", font=f_logo)
    draw.text((128 * S + w_suberi + 6 * S, 46 * S), "三手詰め", font=f_logo, fill=MINT, stroke_width=4 * S, stroke_fill=INK)

    f_copy = get_font(42)
    stroke_copy = int(round(3.5 * S))
    draw.text((52 * S, 138 * S), "昨日みんなが一番悩んだ", font=f_copy, fill=PAPER, stroke_width=stroke_copy, stroke_fill=INK)
    draw.text((52 * S, 198 * S), "配置はこれ！", font=f_copy, fill=LEMON, stroke_width=stroke_copy, stroke_fill=INK)

    draw.text((52 * S, 286 * S), "ぶつかるまで止まらない", font=f_copy, fill=PAPER, stroke_width=stroke_copy, stroke_fill=INK)
    draw.text((52 * S, 346 * S), "駒を３つ並べよう", font=f_copy, fill=MINT, stroke_width=stroke_copy, stroke_fill=INK)

    # Matchup panel at bottom-left
    draw_shadow_round_rect(draw, (52, 456, 580, 548), 20, PAPER, INK, 4, 5, 6)
    f_side = get_font(24)
    draw.text((88 * S, 502 * S), "あなた", font=f_side, fill=INK, anchor="lm")
    draw_stone(img, 210, 502, 22, True)
    draw = ImageDraw.Draw(img, "RGBA")
    draw.text((316 * S, 502 * S), "VS", font=get_font(23), fill="#7c6b8c", anchor="mm")
    draw_stone(img, 420, 502, 22, False)
    draw = ImageDraw.Draw(img, "RGBA")
    draw.text((542 * S, 502 * S), "相手", font=f_side, fill=INK, anchor="rm")

    # Right column
    pad = 14
    bsize = 412
    outer_x0 = 678
    outer_x1 = outer_x0 + bsize + pad * 2
    bx = outer_x0 + pad
    by = 112 + pad
    board_center_x = (outer_x0 + outer_x1) / 2

    draw_shadow_round_rect(draw, (outer_x0, 30, outer_x1, 94), 17, PAPER, INK, 4, 6, 7)

    draw_shadow_round_rect(draw, (outer_x0, by - pad, outer_x1, by + bsize + pad), 23, LEMON, INK, 4.5, 7, 8)
    cell = bsize / 5.0
    board_img = Image.new("RGBA", (bsize * S, bsize * S), CELL_LIGHT)
    bdraw = ImageDraw.Draw(board_img, "RGBA")
    for i in range(25):
        r_idx, c_idx = divmod(i, 5)
        x0, y0 = c_idx * cell * S, r_idx * cell * S
        x1, y1 = (c_idx + 1) * cell * S, (r_idx + 1) * cell * S
        if i % 2 == 1:
            bdraw.rectangle([x0, y0, x1, y1], fill=CELL_TINT)
    for k in range(1, 5):
        pos = k * cell * S
        bdraw.line([(pos, 0), (pos, bsize * S)], fill=GRID_LINE, width=2 * S)
        bdraw.line([(0, pos), (bsize * S, pos)], fill=GRID_LINE, width=2 * S)

    mask = Image.new("L", (bsize * S, bsize * S), 0)
    mdraw = ImageDraw.Draw(mask)
    mdraw.rounded_rectangle([0, 0, bsize * S, bsize * S], radius=12 * S, fill=255)
    img.paste(board_img, (bx * S, by * S), mask)
    draw.rounded_rectangle([bx * S, by * S, (bx + bsize) * S, (by + bsize) * S], radius=12 * S, outline=INK, width=3 * S)

    f_turn = get_font(21)
    f_arr = get_font(21)
    s1, s2, s3, arr = "1 あなた", "2 相手", "3 あなた", "→"
    pill_px, pill_h, gap = 18, 42, 15
    w_s1 = draw.textlength(s1, font=f_turn) / S + pill_px * 2
    w_s2 = draw.textlength(s2, font=f_turn) / S + 14
    w_s3 = draw.textlength(s3, font=f_turn) / S + 14
    w_arr = draw.textlength(arr, font=f_arr) / S
    total_turn_w = w_s1 + gap + w_arr + gap + w_s2 + gap + w_arr + gap + w_s3

    tx = board_center_x - total_turn_w / 2
    ty_center = by + bsize + pad + 38

    draw_shadow_round_rect(draw, (tx, ty_center - pill_h / 2, tx + w_s1, ty_center + pill_h / 2), 17, MINT, INK, 3, 2, 3)
    draw.text(((tx + w_s1 / 2) * S, ty_center * S), s1, font=f_turn, fill=INK, anchor="mm")
    tx += w_s1 + gap
    draw.text(((tx + w_arr / 2) * S, ty_center * S), arr, font=f_arr, fill=LEMON, anchor="mm", stroke_width=2 * S, stroke_fill=INK)
    tx += w_arr + gap
    draw.text(((tx + w_s2 / 2) * S, ty_center * S), s2, font=f_turn, fill=PAPER, anchor="mm", stroke_width=2 * S, stroke_fill=INK)
    tx += w_s2 + gap
    draw.text(((tx + w_arr / 2) * S, ty_center * S), arr, font=f_arr, fill=LEMON, anchor="mm", stroke_width=2 * S, stroke_fill=INK)
    tx += w_arr + gap
    draw.text(((tx + w_s3 / 2) * S, ty_center * S), s3, font=f_turn, fill=PAPER, anchor="mm", stroke_width=2 * S, stroke_fill=INK)

    return img, {"bx": bx, "by": by, "bsize": bsize, "cell": cell, "board_center_x": board_center_x}


def render_card(date_str: str, own: list[int], other: list[int], out_path: Path, font_path: str):
    img, geom = _draw_card_base(font_path)
    draw = ImageDraw.Draw(img, "RGBA")

    def get_font(size: int):
        return ImageFont.truetype(font_path, size * S, index=0)

    _, m_str, d_str = date_str.split("-")
    top_label = f"前日{int(m_str)}月{int(d_str)}日の難問"
    f_top = get_font(31)
    while draw.textlength(top_label, font=f_top) > (geom["bsize"] - 8) * S:
        f_top = get_font(int(f_top.size / S) - 2)
    draw.text((geom["board_center_x"] * S, 62 * S), top_label, font=f_top, fill=INK, anchor="mm")

    cell = geom["cell"]
    bx, by = geom["bx"], geom["by"]
    stone_r = cell * 0.375
    for pos in own:
        r_idx, c_idx = divmod(pos, 5)
        draw_stone(img, bx + (c_idx + 0.5) * cell, by + (r_idx + 0.5) * cell, stone_r, True)
    for pos in other:
        r_idx, c_idx = divmod(pos, 5)
        draw_stone(img, bx + (c_idx + 0.5) * cell, by + (r_idx + 0.5) * cell, stone_r, False)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    img.convert("RGB").resize((W, H), Image.Resampling.LANCZOS).save(out_path, "PNG")


def build_edge_assets(dist: Path, font_path: str) -> tuple[Path, Path]:
    """Export quantized 8-bit card template and sprites for fast edge fallback PNG rendering."""
    base_hi, geom = _draw_card_base(font_path)
    base = base_hi.convert("RGB").resize((W, H), Image.Resampling.LANCZOS)

    cw, ch, ox, oy = 68, 74, 34, 33
    stone_r = geom["cell"] * 0.375

    def stone_sprite(is_own: bool, is_tint: bool) -> Image.Image:
        bg = CELL_TINT if is_tint else CELL_LIGHT
        im = Image.new("RGBA", (cw * S, ch * S), bg)
        draw_stone(im, ox, oy, stone_r, is_own)
        return im.convert("RGB").resize((cw, ch), Image.Resampling.LANCZOS)

    f_top = ImageFont.truetype(font_path, 31 * S, index=0)

    def token_sprite(tok: str) -> Image.Image:
        tmp = Image.new("RGBA", (10, 10))
        tw = max(1, round(ImageDraw.Draw(tmp).textlength(tok, font=f_top) / S))
        th = 46
        im = Image.new("RGBA", (tw * S, th * S), PAPER)
        ImageDraw.Draw(im, "RGBA").text((0, 23 * S), tok, font=f_top, fill=INK, anchor="lm")
        return im.convert("RGB").resize((tw, th), Image.Resampling.LANCZOS)

    stones = {
        "ownEven": stone_sprite(True, False),
        "ownOdd": stone_sprite(True, True),
        "otherEven": stone_sprite(False, False),
        "otherOdd": stone_sprite(False, True),
    }
    tokens = {t: token_sprite(t) for t in ["前日", "月", "日の難問", *(str(i) for i in range(10))]}

    sheet = Image.new("RGB", (W, H + 120), PAPER)
    sheet.paste(base, (0, 0))
    px_x = 0
    for s_img in stones.values():
        sheet.paste(s_img, (px_x, H))
        px_x += s_img.width + 4
    for t_img in tokens.values():
        sheet.paste(t_img, (px_x, H))
        px_x += t_img.width + 2

    pal_img = sheet.quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    base_q = base.quantize(palette=pal_img, dither=Image.Dither.FLOYDSTEINBERG)
    raw_base = base_q.tobytes()
    scanlines = bytearray()
    for row in range(H):
        scanlines.append(0)
        scanlines.extend(raw_base[row * W : (row + 1) * W])

    comp = zlib.compressobj(level=9, wbits=-15)
    tpl_bytes = comp.compress(bytes(scanlines)) + comp.flush()

    def pack_sprite(sp: Image.Image) -> dict:
        q = sp.quantize(palette=pal_img, dither=Image.Dither.NONE)
        return {"w": sp.width, "h": sp.height, "b64": base64.b64encode(q.tobytes()).decode("ascii")}

    pack = {
        "w": W,
        "h": H,
        "palette": base64.b64encode(bytes(pal_img.getpalette()[:768])).decode("ascii"),
        "pillCenterX": geom["board_center_x"],
        "pillTop": 62 - 23,
        "board": {
            "bx": geom["bx"],
            "by": geom["by"],
            "cell": geom["cell"],
            "minX": geom["bx"] + 2,
            "maxX": geom["bx"] + geom["bsize"] - 2,
            "minY": geom["by"] + 2,
            "maxY": geom["by"] + geom["bsize"] - 2,
            "ox": ox,
            "oy": oy,
        },
        "stones": {k: pack_sprite(v) for k, v in stones.items()},
        "tokens": {k: pack_sprite(v) for k, v in tokens.items()},
    }

    assets_dir = dist / "assets"
    assets_dir.mkdir(parents=True, exist_ok=True)
    tpl_path = assets_dir / "hardest-template.bin"
    pack_path = assets_dir / "hardest-pack.json"
    tpl_path.write_bytes(tpl_bytes)
    pack_path.write_text(json.dumps(pack, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    return tpl_path, pack_path


def fetch_entries(api_base: str, date_str: str, bank: str, retries: int = 3) -> list[dict]:
    query = urllib.parse.urlencode({"date": date_str, "bank": bank})
    url = f"{api_base}?{query}"
    last_err = None
    for attempt in range(retries):
        req = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": "suberi-daily-hardest/1.0"})
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            return data.get("entries", [])
        except Exception as exc:
            last_err = exc
            if attempt + 1 < retries:
                time.sleep(2 * (attempt + 1))
    raise last_err


def select_hardest_round(entries: list[dict]) -> dict | None:
    rounds = [[] for _ in range(5)]
    for item in entries:
        rms = item.get("roundMs")
        if isinstance(rms, list) and len(rms) == 5 and all(isinstance(v, int) and v >= 0 for v in rms):
            for idx, v in enumerate(rms):
                rounds[idx].append(v)
    if not rounds[0]:
        return None
    best = None
    for idx, vals in enumerate(rounds):
        med = statistics.median(vals)
        avg = sum(vals) / len(vals)
        mx = max(vals)
        score = (med, avg, mx, -idx)
        if best is None or score > best[0]:
            best = (score, idx, int(round(med)), len(vals))
    return {"round": best[1] + 1, "medianMs": best[2], "players": best[3]}


def resolve_target_date(now_jst: dt.datetime, explicit_date: str | None = None) -> str:
    if explicit_date:
        return explicit_date
    offset = 0 if now_jst.hour >= DAY_PREP_START_HOUR else -1
    return (now_jst + dt.timedelta(days=offset)).strftime("%Y-%m-%d")


def is_card_ready(entry: dict | None, dist: Path, root: Path) -> bool:
    if not isinstance(entry, dict) or entry.get("available") is not True:
        return False
    rel_img = entry.get("image")
    if not isinstance(rel_img, str) or not rel_img:
        return False
    return (dist / rel_img).is_file() and (root / rel_img).is_file()


def same_card_entry(a: dict | None, b: dict | None) -> bool:
    if not isinstance(a, dict) or not isinstance(b, dict):
        return False
    return all(a.get(k) == b.get(k) for k in CARD_COMPARE_KEYS)


def update_day_card(
    date_str: str,
    puzzles: list[dict],
    days: dict,
    dist: Path,
    root: Path,
    entries_override: list[dict] | None,
    api_base: str,
    *,
    force: bool = False,
    is_prep_window: bool = False,
    is_backup: bool = False,
) -> tuple[bool, dict]:
    """Fetch, select, and render one day's hardest puzzle card if needed."""
    existing_entry = days.get(date_str)
    if is_backup and not force and is_card_ready(existing_entry, dist, root):
        return False, {"date": date_str, "skipped": True, "reason": "already_ready"}

    bank = bank_version_for_date(date_str)
    entries = entries_override if entries_override is not None else fetch_entries(api_base, date_str, bank)
    picked = select_hardest_round(entries)

    if picked is None:
        if is_prep_window and not force and existing_entry is None:
            return False, {"date": date_str, "available": False, "skipped": True, "reason": "no_entries_yet"}
        new_entry = {"available": False, "date": date_str, "players": 0}
        if not force and existing_entry == new_entry:
            return False, {"date": date_str, "available": False, "skipped": True, "reason": "unchanged"}
        days[date_str] = new_entry
        return True, new_entry

    order = daily_order(date_str, puzzles)
    puzzle = puzzles[order[picked["round"] - 1]]
    rel_img = f"assets/daily-hardest/{date_str}.png"
    out_img = dist / rel_img
    candidate_entry = {
        "available": True,
        "date": date_str,
        "bank": bank,
        "round": picked["round"],
        "puzzleId": puzzle["id"],
        "players": picked["players"],
        "medianMs": picked["medianMs"],
        "image": rel_img,
    }
    if not force and same_card_entry(existing_entry, candidate_entry) and out_img.is_file():
        return False, {"date": date_str, "skipped": True, "reason": "unchanged"}

    font_path = find_font_path()
    render_card(date_str, puzzle["own"], puzzle["other"], out_img, font_path)
    days[date_str] = candidate_entry
    return True, candidate_entry


def prune_old_cards(days: dict, reference_date: str, dist: Path, root: Path) -> tuple[dict, bool]:
    """Keep only KEEP_DAYS recent entries and remove expired PNG files."""
    cutoff = (dt.datetime.strptime(reference_date, "%Y-%m-%d") - dt.timedelta(days=KEEP_DAYS)).strftime("%Y-%m-%d")
    kept_days = {k: v for k, v in sorted(days.items()) if k >= cutoff}
    pruned = len(kept_days) != len(days)
    for img_dir in (dist / "assets" / "daily-hardest", root / "assets" / "daily-hardest"):
        if img_dir.exists():
            for png in img_dir.glob("*.png"):
                if png.stem < cutoff:
                    png.unlink()
                    pruned = True
    return kept_days, pruned


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--date", help=f"Target JST date YYYY-MM-DD (default: today if >={DAY_PREP_START_HOUR}:00 JST else yesterday)")
    parser.add_argument("--entries-json", help="Optional local JSON file containing {entries: [...]} for offline/testing")
    parser.add_argument("--api-base", default=DEFAULT_API_BASE)
    parser.add_argument("--root", default=str(Path(__file__).resolve().parent.parent))
    parser.add_argument("--force", action="store_true", help="Regenerate even if an available card already exists")
    parser.add_argument("--build-edge-assets", action="store_true", help="Build quantized edge fallback template and sprites")
    args = parser.parse_args()

    root = Path(args.root)
    dist = root / "dist"
    if args.build_edge_assets:
        tpl_path, pack_path = build_edge_assets(dist, find_font_path())
        print(json.dumps({"edgeAssets": [str(tpl_path), str(pack_path)]}, ensure_ascii=False))
        return

    now_jst = jst_now()
    date_str = resolve_target_date(now_jst, args.date)
    is_prep_window = (not args.date) and (now_jst.hour >= DAY_PREP_START_HOUR)
    is_post_midnight_backup = (not args.date) and (now_jst.hour < DAY_PREP_START_HOUR)
    meta_path = dist / "daily-hardest.json"
    if meta_path.exists():
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
        except Exception:
            meta = {}
    else:
        meta = {}
    days = dict(meta.get("days")) if isinstance(meta.get("days"), dict) else {}

    puzzles = json.loads((dist / "puzzles-v2.json").read_text(encoding="utf-8"))
    entries_override = None
    if args.entries_json:
        entries_override = json.loads(Path(args.entries_json).read_text(encoding="utf-8")).get("entries", [])

    changed = False
    # During evening prep, backfill yesterday if a prior scheduled run was skipped.
    if is_prep_window and entries_override is None:
        yesterday_str = jst_date_str(-1)
        yesterday_entry = days.get(yesterday_str)
        if yesterday_entry is None or (yesterday_entry.get("available") is True and not is_card_ready(yesterday_entry, dist, root)):
            y_changed, _ = update_day_card(
                yesterday_str, puzzles, days, dist, root, None, args.api_base, force=args.force, is_backup=True
            )
            changed = changed or y_changed

    t_changed, result_summary = update_day_card(
        date_str,
        puzzles,
        days,
        dist,
        root,
        entries_override,
        args.api_base,
        force=args.force,
        is_prep_window=is_prep_window,
        is_backup=is_post_midnight_backup,
    )
    changed = changed or t_changed

    kept_days, pruned = prune_old_cards(days, date_str, dist, root)
    available_dates = [k for k, v in kept_days.items() if isinstance(v, dict) and v.get("available") is True]
    latest_date = max(available_dates) if available_dates else meta.get("latestDate", "")
    needs_meta_write = changed or pruned or (meta.get("latestDate", "") != latest_date) or (not meta_path.exists())

    if needs_meta_write:
        meta_out = {
            "latestDate": latest_date,
            "updatedAt": now_jst.isoformat(timespec="seconds"),
            "days": kept_days,
        }
        meta_path.write_text(json.dumps(meta_out, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(json.dumps(result_summary, ensure_ascii=False))


if __name__ == "__main__":
    main()
