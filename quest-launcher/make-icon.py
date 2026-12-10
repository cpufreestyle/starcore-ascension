#!/usr/bin/env python3
"""画 Quest 桌面图标的启动器图标（512²，另出各密度）。
糖果 MR 的识别特征：六色基础糖 + 特殊糖剪影，暗底高对比（VR launcher 缩略图要一眼认得出）。
两个变体：online（在线版，暖色）/ local（本地调试版，冷色 + DEV 角标），
这样在头显桌面上不看文字也能分清点哪个。
"""
import sys, os, math
from PIL import Image, ImageDraw, ImageFilter

S = 512
VARIANT = sys.argv[1] if len(sys.argv) > 1 else "online"
OUT = sys.argv[2] if len(sys.argv) > 2 else "."
os.makedirs(OUT, exist_ok=True)   # 调用方不必先建目录

CANDY = ["#ff4d6d", "#3ea8ff", "#38d17a", "#ffd23f", "#a86bff", "#ff9040"]  # 与 shared.json 六色一致


def rounded(d, box, r, fill):
    d.rounded_rectangle(box, radius=r, fill=fill)


img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

# 底：圆角方块 + 由内向外的辉光
mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(mask).rounded_rectangle([16, 16, S - 16, S - 16], radius=104, fill=255)
base = Image.new("RGBA", (S, S))
bd = ImageDraw.Draw(base)
top = (60, 22, 96) if VARIANT == "online" else (18, 40, 92)
bot = (18, 12, 34) if VARIANT == "online" else (10, 14, 30)
for y in range(S):
    t = y / S
    bd.line([(0, y), (S, y)], fill=(int(top[0] + (bot[0] - top[0]) * t),
                                    int(top[1] + (bot[1] - top[1]) * t),
                                    int(top[2] + (bot[2] - top[2]) * t), 255))
glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
gd = ImageDraw.Draw(glow)
c = (255, 120, 180) if VARIANT == "online" else (110, 190, 255)
gd.ellipse([S * 0.18, S * 0.16, S * 0.82, S * 0.80], fill=c + (90,))
glow = glow.filter(ImageFilter.GaussianBlur(70))
base = Image.alpha_composite(base, glow)
img = Image.composite(base, img, mask)

d = ImageDraw.Draw(img)


def candy(cx, cy, r, hexc, shape="ball"):
    rgb = tuple(int(hexc[i:i + 2], 16) for i in (1, 3, 5))
    dark = tuple(max(0, int(v * 0.45)) for v in rgb)
    if shape == "star":
        pts = []
        for k in range(10):
            ang = -1.5708 + k * 3.1416 / 5
            rad = r if k % 2 == 0 else r * 0.46
            pts.append((cx + rad * __import__("math").cos(ang), cy + rad * __import__("math").sin(ang)))
        d.polygon(pts, fill=rgb, outline=dark, width=max(2, int(r * 0.12)))
    elif shape == "wrap":
        d.rounded_rectangle([cx - r * 0.82, cy - r * 0.82, cx + r * 0.82, cy + r * 0.82],
                            radius=int(r * 0.3), fill=rgb, outline=dark, width=max(2, int(r * 0.12)))
        d.polygon([(cx - r * 0.82, cy), (cx - r * 1.4, cy - r * 0.5), (cx - r * 1.4, cy + r * 0.5)], fill=rgb)
        d.polygon([(cx + r * 0.82, cy), (cx + r * 1.4, cy - r * 0.5), (cx + r * 1.4, cy + r * 0.5)], fill=rgb)
    else:
        d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=rgb, outline=dark, width=max(2, int(r * 0.14)))
    # 高光：让糖看起来是糖，不是色块
    d.ellipse([cx - r * 0.45, cy - r * 0.55, cx - r * 0.05, cy - r * 0.15], fill=(255, 255, 255, 150))


# 中心一颗大的特殊糖（条纹 = 糖果 MR 的招牌），周围六色基础糖围一圈
import math
cx, cy = S / 2, S / 2 + 6
for i, hexc in enumerate(CANDY):
    a = -math.pi / 2 + i * math.pi / 3
    candy(cx + math.cos(a) * 148, cy + math.sin(a) * 148, 46, hexc,
          "star" if i in (2, 5) else "wrap" if i == 3 else "ball")
candy(cx, cy, 96, "#ff4d6d", "ball")
# 大糖上的条纹（striped-h 的剪影提示）
d.rounded_rectangle([cx - 74, cy - 12, cx + 74, cy + 12], radius=12, fill=(255, 255, 255, 210))
d.ellipse([cx - 44, cy - 52, cx - 8, cy - 14], fill=(255, 255, 255, 120))

if VARIANT == "local":
    d.rounded_rectangle([S - 210, 40, S - 52, 132], radius=34, fill=(255, 214, 102, 255))
    d.text((S - 131, 86), "DEV", anchor="mm", fill=(30, 20, 0, 255))

img.save(f"{OUT}/icon-512.png")
for name, size in (("mdpi", 48), ("hdpi", 72), ("xhdpi", 96), ("xxhdpi", 144), ("xxxhdpi", 192)):
    img.resize((size, size), Image.LANCZOS).save(f"{OUT}/ic_launcher-{name}.png")

# maskable：系统会按各自遮罩裁边，所以内容必须缩进安全区（内接 66%），底色铺满整幅
if VARIANT == "maskable":
    full = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    fd = ImageDraw.Draw(full)
    for y in range(S):
        t = y / S
        fd.line([(0, y), (S, y)], fill=(int(top[0] + (bot[0] - top[0]) * t),
                                        int(top[1] + (bot[1] - top[1]) * t),
                                        int(top[2] + (bot[2] - top[2]) * t), 255))
    gd2 = ImageDraw.Draw(full)
    gd2.ellipse([S * 0.1, S * 0.08, S * 0.9, S * 0.92], fill=c + (80,))
    art = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ad = ImageDraw.Draw(art)
    d = ad                      # 复用下面的绘制，只是画到独立层再缩进合成
    cx, cy = S / 2, S / 2 + 6
    for i, hexc in enumerate(CANDY):
        a = -math.pi / 2 + i * math.pi / 3
        candy(cx + math.cos(a) * 118, cy + math.sin(a) * 118, 37, hexc,
              "star" if i in (2, 5) else "wrap" if i == 3 else "ball")
    candy(cx, cy, 78, "#ff4d6d", "ball")
    d.rounded_rectangle([cx - 60, cy - 10, cx + 60, cy + 10], radius=10, fill=(255, 255, 255, 210))
    d.ellipse([cx - 36, cy - 42, cx - 6, cy - 12], fill=(255, 255, 255, 120))
    img = Image.alpha_composite(full, art)

img.save(f"{OUT}/icon-512.png")
for name, size in (("mdpi", 48), ("hdpi", 72), ("xhdpi", 96), ("xxhdpi", 144), ("xxxhdpi", 192)):
    img.resize((size, size), Image.LANCZOS).save(f"{OUT}/ic_launcher-{name}.png")
img.resize((192, 192), Image.LANCZOS).save(f"{OUT}/icon-192.png")
print(f"icon {VARIANT} → {OUT}/icon-512.png / icon-192.png (+5 密度)")
