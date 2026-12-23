"""Draws the Vira Systems Discord art into bot/assets.

    python scripts/make-assets.py

Makes the animated welcome banner, a static PNG icon per role (Discord role
icons must be static) and an animated GIF badge per role for the #roles panel.
Needs Pillow and the Windows fonts (Segoe UI Black, Segoe UI Emoji).
"""
from __future__ import annotations

import math
import random
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets"
LOGO_SOURCE = ROOT.parent / "web" / "public" / "icon-512.png"
FONTS = Path("C:/Windows/Fonts")

ICE = (181, 214, 255)
INK = (12, 33, 66)
STRONG = (42, 100, 224)
BLUE = (63, 114, 236)
WHITE = (255, 255, 255)

# Keep in step with ROLES in src/roles.ts.
ROLES = [
    ("owner", "👑", "#f5c542", "#ffe9a8"),
    ("team-management", "👥", "#ff8a3d", "#ffc59a"),
    ("community-manager", "📣", "#c45bd0", "#ecb6f2"),
    ("admin", "⚡", "#ef4560", "#ffa3b1"),
    ("moderation", "🔨", "#3f72ec", "#a9c4ff"),
    ("support", "🛟", "#12cfa0", "#9ef0db"),
    ("contributor", "🛠", "#6ccf00", "#c4f08f"),
    ("supporter", "💎", "#ff6fb5", "#ffc2e0"),
    ("community", "🎧", "#7fb4ff", "#d6e8ff"),
]


def font(name: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(str(FONTS / name), size)


def hex_rgb(value: str) -> tuple[int, int, int]:
    value = value.lstrip("#")
    return tuple(int(value[i:i + 2], 16) for i in (0, 2, 4))  # type: ignore[return-value]


def mix(a, b, t: float):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def linear_gradient(size, start, end, angle_deg: float = 0) -> Image.Image:
    """Gradient across the image at the given angle (0 = left to right)."""
    w, h = size
    angle = math.radians(angle_deg)
    dx, dy = math.cos(angle), math.sin(angle)
    span = abs(w * dx) + abs(h * dy)
    # Build it small and scale up: smooth and fast.
    sw, sh = max(2, w // 8), max(2, h // 8)
    small = Image.new("RGB", (sw, sh))
    px = small.load()
    for y in range(sh):
        for x in range(sw):
            proj = ((x / sw - 0.5) * w * dx + (y / sh - 0.5) * h * dy) / span + 0.5
            px[x, y] = mix(start, end, min(1, max(0, proj)))
    return small.resize(size, Image.BICUBIC)


def logo_mask(height: int) -> Image.Image:
    """The Vira mark, taken from the app icon (the dark ink shape)."""
    icon = Image.open(LOGO_SOURCE).convert("RGB")
    lum = icon.convert("L")
    mask = lum.point(lambda v: 255 if v < 110 else 0)
    mask = mask.crop(mask.getbbox())
    width = round(mask.width * height / mask.height)
    return mask.resize((width, height), Image.LANCZOS)


def emoji_mask(char: str, size: int) -> Image.Image:
    """Silhouette of an emoji glyph, used as a white icon."""
    f = ImageFont.truetype(str(FONTS / "seguiemj.ttf"), 109)
    canvas = Image.new("RGBA", (220, 220), (0, 0, 0, 0))
    ImageDraw.Draw(canvas).text((110, 110), char, font=f, embedded_color=True, anchor="mm")
    alpha = canvas.getchannel("A")
    alpha = alpha.crop(alpha.getbbox())
    scale = size / max(alpha.size)
    return alpha.resize((max(1, round(alpha.width * scale)), max(1, round(alpha.height * scale))), Image.LANCZOS)


def rounded_mask(size, radius: int) -> Image.Image:
    scale = 4
    big = Image.new("L", (size[0] * scale, size[1] * scale), 0)
    ImageDraw.Draw(big).rounded_rectangle((0, 0, big.width - 1, big.height - 1), radius * scale, fill=255)
    return big.resize(size, Image.LANCZOS)


def save_gif(frames: list[Image.Image], path: Path, duration: int, transparent_mask: Image.Image | None = None, dither: bool = False) -> None:
    """One shared palette for every frame, so colours do not flicker between frames."""
    palette_source = frames[len(frames) // 2].convert("RGB")
    palette = palette_source.quantize(colors=255 if transparent_mask else 256, method=Image.Quantize.MEDIANCUT)
    out = []
    for frame in frames:
        q = frame.convert("RGB").quantize(palette=palette, dither=Image.Dither.FLOYDSTEINBERG if dither else Image.Dither.NONE)
        if transparent_mask is not None:
            hard = transparent_mask.point(lambda v: 255 if v >= 128 else 0)
            q.paste(255, mask=ImageChops.invert(hard))
            q.info["transparency"] = 255
        out.append(q)
    kwargs = {"transparency": 255, "disposal": 2} if transparent_mask is not None else {}
    out[0].save(path, save_all=True, append_images=out[1:], duration=duration, loop=0, optimize=True, **kwargs)


# ---------------------------------------------------------------- banner

def make_banner() -> None:
    W, H = 960, 320
    FRAMES = 36
    rng = random.Random(7)

    base = linear_gradient((W, H), INK, STRONG, angle_deg=18)
    # Slow drifting light blobs.
    glows = [(0.18, 0.2, 170, ICE, 0.22), (0.78, 0.75, 210, BLUE, 0.45), (0.55, 0.05, 140, ICE, 0.15)]
    particles = [(rng.random(), rng.random(), rng.uniform(1.2, 3.2), rng.uniform(0.25, 0.9), rng.random()) for _ in range(70)]

    title_font = font("seguibl.ttf", 150)
    word_font = font("seguibl.ttf", 40)
    pill_font = font("segoeuib.ttf", 21)

    mark = logo_mask(38)
    title_xy = (46, 150)

    # Text mask for the title, reused for the shine sweep.
    title_mask = Image.new("L", (W, H), 0)
    ImageDraw.Draw(title_mask).text(title_xy, "Welcome", font=title_font, fill=255, anchor="lm")
    title_shadow = title_mask.filter(ImageFilter.GaussianBlur(10))

    frames = []
    for i in range(FRAMES):
        t = i / FRAMES
        frame = base.copy()

        glow_layer = Image.new("RGB", (W, H), (0, 0, 0))
        gd = ImageDraw.Draw(glow_layer)
        for gx, gy, r, colour, strength in glows:
            cx = (gx + 0.04 * math.sin(2 * math.pi * (t + gx))) * W
            cy = (gy + 0.06 * math.cos(2 * math.pi * (t + gy))) * H
            gd.ellipse((cx - r, cy - r, cx + r, cy + r), fill=tuple(round(c * strength) for c in colour))
        frame = ImageChops.add(frame, glow_layer.filter(ImageFilter.GaussianBlur(70)))

        # Drifting particles, wrapping so the loop is seamless.
        dots = Image.new("L", (W, H), 0)
        dd = ImageDraw.Draw(dots)
        for px_, py_, r, speed, phase in particles:
            y = ((py_ + t * speed) % 1.0) * (H + 20) - 10
            x = px_ * W + 6 * math.sin(2 * math.pi * (t + phase))
            alpha = round(90 + 120 * (0.5 + 0.5 * math.sin(2 * math.pi * (t * 2 + phase))))
            dd.ellipse((x - r, y - r, x + r, y + r), fill=alpha)
        frame.paste(ICE, mask=dots.filter(ImageFilter.GaussianBlur(0.6)))

        # Title with soft shadow.
        frame.paste(INK, mask=title_shadow.point(lambda v: v * 0.55))
        frame.paste(WHITE, mask=title_mask)

        # Shine across the title in the first part of the loop.
        sweep = (t / 0.45) if t < 0.45 else None
        if sweep is not None:
            band = Image.new("L", (W, H), 0)
            cx = -150 + sweep * (W * 0.85)
            ImageDraw.Draw(band).polygon([(cx, 0), (cx + 70, 0), (cx - 30, H), (cx - 100, H)], fill=255)
            band = band.filter(ImageFilter.GaussianBlur(26)).point(lambda v: v * 0.55)
            frame.paste(ICE, mask=ImageChops.multiply(band, title_mask))

        draw = ImageDraw.Draw(frame)
        # Brand, bottom left.
        frame.paste(ICE, (50, H - 70), mark)
        draw.text((50 + mark.width + 12, H - 51), "Vira", font=word_font, fill=WHITE, anchor="lm")

        # Pills, bottom right.
        x = W - 40
        for label in ["vira.wtf", "Discord"]:
            tw = draw.textlength(label, font=pill_font)
            pw = tw + 46
            box = (x - pw, H - 72, x, H - 30)
            draw.rounded_rectangle(box, 21, fill=ICE)
            draw.ellipse((box[0] + 14, H - 55, box[0] + 22, H - 47), fill=STRONG)
            draw.text((box[0] + 30, H - 51), label, font=pill_font, fill=INK, anchor="lm")
            x -= pw + 12

        frames.append(frame)

    save_gif(frames, OUT / "welcome-banner.gif", duration=70, dither=True)


# ---------------------------------------------------------------- roles

def role_tile(size: int, emoji: str, colour, light, shine: float | None = None, lift: float = 0) -> Image.Image:
    tile = linear_gradient((size, size), light, colour, angle_deg=70)
    # Gentle inner highlight at the top.
    hl = Image.new("L", (size, size), 0)
    ImageDraw.Draw(hl).ellipse((-size * 0.3, -size * 0.9, size * 1.3, size * 0.45), fill=70)
    tile.paste(WHITE, mask=hl.filter(ImageFilter.GaussianBlur(size / 10)))

    glyph = emoji_mask(emoji, round(size * 0.56))
    gx = (size - glyph.width) // 2
    gy = (size - glyph.height) // 2 - round(lift)
    shadow = Image.new("L", (size, size), 0)
    shadow.paste(glyph, (gx, gy + max(2, size // 32)))
    tile.paste(mix(colour, INK, 0.55), mask=shadow.filter(ImageFilter.GaussianBlur(size / 28)).point(lambda v: v * 0.7))
    tile.paste(WHITE, (gx, gy), glyph)

    if shine is not None:
        band = Image.new("L", (size, size), 0)
        cx = -size * 0.4 + shine * size * 1.8
        ImageDraw.Draw(band).polygon([(cx, 0), (cx + size * 0.18, 0), (cx - size * 0.12, size), (cx - size * 0.3, size)], fill=150)
        tile.paste(WHITE, mask=band.filter(ImageFilter.GaussianBlur(size / 20)))

    rgba = tile.convert("RGBA")
    rgba.putalpha(rounded_mask((size, size), round(size * 0.24)))
    return rgba


def make_roles() -> None:
    (OUT / "roles").mkdir(parents=True, exist_ok=True)
    for slug, emoji, colour_hex, light_hex in ROLES:
        colour, light = hex_rgb(colour_hex), hex_rgb(light_hex)
        role_tile(128, emoji, colour, light).save(OUT / "roles" / f"{slug}.png", optimize=True)

        size, frames_n = 128, 30
        frames = []
        for i in range(frames_n):
            t = i / frames_n
            shine = t / 0.5 if t < 0.5 else None
            lift = 3 * math.sin(2 * math.pi * t)
            frames.append(role_tile(size, emoji, colour, light, shine=shine, lift=lift))
        save_gif(frames, OUT / "roles" / f"{slug}.gif", duration=60, transparent_mask=rounded_mask((size, size), round(size * 0.24)))


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    make_banner()
    make_roles()
    for path in sorted(OUT.rglob("*")):
        if path.is_file():
            print(f"{path.relative_to(ROOT)}  {path.stat().st_size // 1024} KB")
