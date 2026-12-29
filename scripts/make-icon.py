"""生成 media/icon.png（256x256）。用法：python scripts/make-icon.py"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

SIZE = 256
SS = 4  # 超采样
W = SIZE * SS


def font(size, bold=True):
    for name in (["segoeuib.ttf", "arialbd.ttf"] if bold else ["segoeui.ttf", "arial.ttf"]):
        path = Path("C:/Windows/Fonts") / name
        if path.exists():
            return ImageFont.truetype(str(path), size * SS)
    return ImageFont.load_default()


def rounded_mask(radius):
    mask = Image.new("L", (W, W), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, W - 1, W - 1], radius=radius * SS, fill=255)
    return mask


def main():
    # 对角渐变
    grad = Image.new("RGB", (W, W))
    px = grad.load()
    c1, c2 = (37, 99, 235), (124, 58, 237)
    for y in range(W):
        for x in range(W):
            t = (x + y) / (2 * (W - 1))
            px[x, y] = tuple(int(c1[i] + (c2[i] - c1[i]) * t) for i in range(3))

    overlay = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    d = ImageDraw.Draw(overlay)
    d.ellipse([170 * SS, -18 * SS, 290 * SS, 102 * SS], fill=(255, 255, 255, 36))
    d.ellipse([-30 * SS, 170 * SS, 118 * SS, 318 * SS], fill=(255, 255, 255, 26))
    grad = Image.alpha_composite(grad.convert("RGBA"), overlay)

    d = ImageDraw.Draw(grad)
    d.text((W / 2, 112 * SS), "ATT", font=font(94), fill=(255, 255, 255, 255), anchor="mm")
    d.text((W / 2, 188 * SS), "for VS Code", font=font(27, bold=False), fill=(229, 231, 235, 255), anchor="mm")

    out = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    out.paste(grad, (0, 0), rounded_mask(52))
    out = out.resize((SIZE, SIZE), Image.LANCZOS)
    target = Path(__file__).resolve().parent.parent / "media" / "icon.png"
    out.save(target)
    print("written", target)


if __name__ == "__main__":
    main()
