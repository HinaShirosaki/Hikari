"""Create a seeded 100-gel truth set, independently of the Gel detector.

Requires numpy and Pillow. Images and the float arrays used by the runner contain
the same quantized pixels. No production detection/rotation code is imported.
"""
import argparse
import json
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw


PRESETS = [
    ("biorad-precision-plus", [250, 150, 100, 75, 50, 37, 25, 20, 15, 10]),
    ("thermo-pageruler-prestained", [180, 130, 100, 70, 55, 40, 35, 25, 15, 10]),
    ("neb-color-prestained-broad", [250, 180, 130, 95, 72, 55, 43, 34, 26, 17, 10]),
]
FAMILIES = ["controls", "rotation", "broken-bands", "nonspecific-bands", "tilted-lanes",
            "smiling-curved-lanes", "noise-background", "dynamic-range", "ladder-challenges", "negative-combined"]


def rotate_independently(gray, degrees):
    """Numpy inverse sampler; return an explicit forward point transform."""
    height, width = gray.shape
    theta = math.radians(degrees)
    c, s = math.cos(theta), math.sin(theta)
    out_width = math.ceil(abs(width * c) + abs(height * s) - 1e-9)
    out_height = math.ceil(abs(width * s) + abs(height * c) - 1e-9)
    y, x = np.mgrid[:out_height, :out_width]
    dx, dy = x - (out_width - 1) / 2, y - (out_height - 1) / 2
    sx = c * dx + s * dy + (width - 1) / 2
    sy = -s * dx + c * dy + (height - 1) / 2
    inside = (sx >= 0) & (sy >= 0) & (sx <= width - 1) & (sy <= height - 1)
    sx, sy = np.clip(sx, 0, width - 1), np.clip(sy, 0, height - 1)
    x0, y0 = sx.astype(int), sy.astype(int)
    x1, y1 = np.minimum(x0 + 1, width - 1), np.minimum(y0 + 1, height - 1)
    fx, fy = sx - x0, sy - y0
    output = ((1 - fx) * (1 - fy) * gray[y0, x0] + fx * (1 - fy) * gray[y0, x1]
              + (1 - fx) * fy * gray[y1, x0] + fx * fy * gray[y1, x1])
    output[~inside] = np.median(gray)

    def point(px, py):
        px, py = px - (width - 1) / 2, py - (height - 1) / 2
        return {"x": round(c * px - s * py + (out_width - 1) / 2, 4),
                "y": round(s * px + c * py + (out_height - 1) / 2, 4)}
    return output, point


def make_case(family_index, variant, output):
    family = FAMILIES[family_index]
    seed = 20261205 + family_index * 1009 + variant * 37
    rng = np.random.default_rng(seed)
    severity = (variant + 1) / 10
    count = 4 + variant % 5
    height = [560, 640, 720][variant % 3]
    spacing = [84, 96, 108][variant % 3]
    margin = 55
    width = margin * 2 + count * spacing
    preset, standards = PRESETS[(variant + family_index) % len(PRESETS)]
    target = [37, 50, 68, 90, 55][variant % 5]
    ladder_id = [0, count - 1, count // 2][variant % 3]
    ladder_ids = [ladder_id]
    expectation = "detect"
    angle = 0.0
    noise = .0015
    broken = 0.0
    smile = 0.0
    lane_bend = 0.0
    shear = np.zeros(count)
    slope = np.zeros(count)
    lane_shift = rng.uniform(-1.5, 1.5, count)
    notes = []
    if family == "rotation":
        angle = [-33, -19, -8, 7, 16, 31, 90, -90, 173, 98][variant]
    elif family == "broken-bands":
        broken = .10 + severity * .38
        angle = [-6, 0, 5][variant % 3]
    elif family == "nonspecific-bands":
        notes.append("Additional sample bands may be brighter than the target")
    elif family == "tilted-lanes":
        shear = rng.uniform(-1, 1, count) * (.025 + severity * .085)
        slope = rng.uniform(-.09, .09, count)
        lane_shift = rng.uniform(-3 - severity * 7, 3 + severity * 7, count)
        angle = [-7, 0, 9][variant % 3]
    elif family == "smiling-curved-lanes":
        smile = 5 + severity * 30
        lane_bend = 2 + severity * 13
        angle = [-5, 0, 6][variant % 3]
    elif family == "noise-background":
        noise = .003 + severity * .035
    elif family == "dynamic-range":
        notes.append("Faint, broad, or saturated targets; strong loading differences")
    elif family == "ladder-challenges":
        if variant in (4, 5):
            ladder_ids = [0, count - 1]
            ladder_id = 0
            if variant == 4:
                expectation = "abstain"
                notes.append("Two equivalent ladders: require review")
        if variant >= 6:
            expectation = "abstain"
        if variant == 6:
            ladder_ids = []
            notes.append("No ladder is present")
        if variant == 7:
            notes.append("Wrong ladder preset supplied deliberately")
        if variant >= 8:
            ladder_ids = []
            notes.append("Blank or correlated-noise negative control")
    elif family == "negative-combined":
        if variant >= 6:
            broken = .2 + severity * .15
            shear = rng.uniform(-.05, .05, count)
            smile = severity * 16
            angle = [-13, 8, 19, -9][variant - 6]
            noise = .008
        notes.append("Some sample lanes have no target; other bands remain")
    top, span = height * .115, height * .72
    log_range = math.log(standards[0] / standards[-1])
    curve = .12 * math.sin(variant * .9) if family not in ("controls", "rotation") else 0

    def migration(mw):
        fraction = math.log(standards[0] / mw) / log_range
        return top + span * (fraction + curve * fraction * (1 - fraction))

    yy, xx = np.mgrid[:height, :width]
    signal = np.full((height, width), .065, dtype=float)
    if family == "noise-background":
        signal += severity * (.13 * xx / width + .09 * yy / height)
        signal += severity * .1 * ((xx - width / 2) ** 2 / width ** 2 + (yy - height / 2) ** 2 / height ** 2)
        row_noise = np.convolve(rng.normal(0, noise * 1.7, height + 12), np.ones(13) / 13, mode="valid")
        signal += row_noise[:, None]
        for _ in range(variant // 2):
            px, py = rng.uniform(0, width), rng.uniform(0, height)
            signal += .12 * np.exp(-((xx - px) ** 2 + (yy - py) ** 2) / rng.uniform(30, 180))
    bands, lane_truth = [], []
    for lane in range(count):
        center = margin + spacing * (lane + .5)
        band_width = spacing * rng.uniform(.47, .62)

        def lane_x(y):
            return center + shear[lane] * (y - height / 2) + lane_bend * math.sin((y / height) * math.pi * 2 + lane * .4)

        def point_on_band(row, fraction=0.0, edge=0.0, sigma=2.0):
            py = row + lane_shift[lane]
            for _ in range(6):
                px = lane_x(py) + fraction * band_width
                py = row + lane_shift[lane] + smile * ((px - width / 2) / (width / 2)) ** 2 + slope[lane] * (px - lane_x(py)) + edge * sigma
            return (px, py)

        lane_truth.append({"id": lane, "centerBase": [center, height / 2], "width": band_width})
        is_ladder = lane in ladder_ids
        specs = [(mw, "ladder", .64) for mw in standards] if is_ladder else [(target, "target", rng.uniform(.43, .70)),
                 (max(standards[-1] * 1.5, target / 2.3), "other", .27)]
        if family == "nonspecific-bands" and not is_ladder:
            for k in range(2 + variant // 2):
                mw = rng.uniform(standards[-1] * 1.3, standards[0] * .8)
                if abs(math.log(mw / target)) < .24:
                    mw = target * ([.86, 1.16][k % 2] if variant >= 6 else 1.5)
                specs.append((mw, "nonspecific", rng.uniform(.25, .95)))
        if family == "ladder-challenges" and is_ladder:
            if variant == 0:
                specs = [item for index, item in enumerate(specs) if index not in (3, 6)]
            if variant == 1:
                specs = specs[1:-1]
            if variant == 2:
                specs = [(mw, kind, .05 + .02 * (index % 2)) for index, (mw, kind, _) in enumerate(specs)]
            if variant == 3:
                specs += [(63, "artifact", .9), (29, "artifact", .7)]
        if family == "negative-combined" and not is_ladder and lane % 2 == variant % 2:
            specs = [item for item in specs if item[1] != "target"]
            if variant >= 3:
                specs.append((target * [1.13, .86][lane % 2], "nonspecific", .72))
        if family == "ladder-challenges" and variant >= 8:
            specs = []
        for number, (mw, kind, amplitude) in enumerate(specs):
            row = migration(mw)
            sigma = rng.uniform(1.65, 2.6)
            if family == "dynamic-range" and kind == "target":
                amplitude = [.035, .055, .09, .12, 1.25][variant % 5]
                sigma = [2.0, 3.5, 5.0, 8.0, 3.0][variant % 5]
            if family == "dynamic-range" and is_ladder and variant >= 5:
                sigma *= 1.7
            local_x = xx - (center + shear[lane] * (yy - height / 2) + lane_bend * np.sin(yy / height * math.pi * 2 + lane * .4))
            center_y = row + lane_shift[lane] + smile * ((xx - width / 2) / (width / 2)) ** 2 + slope[lane] * local_x
            envelope = np.exp(-.5 * (local_x / (band_width * .46)) ** 8)
            fragments = np.ones_like(signal)
            if broken:
                gap_center = rng.uniform(-.17, .17) * band_width
                gap = abs(local_x - gap_center) < broken * band_width / 2
                fragments[gap] = .015
                if variant >= 6:
                    fragments[abs(local_x + .32 * band_width) < .035 * band_width] = .02
            signal += amplitude * np.exp(-.5 * ((yy - center_y) / sigma) ** 2) * envelope * fragments
            support = [point_on_band(row, fraction, edge, sigma) for fraction in [-.4, -.2, 0, .2, .4] for edge in [-2.146, 0, 2.146]]
            bands.append({"laneId": lane, "mw": mw, "kind": kind, "sigma": sigma,
                          "centerBase": point_on_band(row), "supportBase": support})
    signal += rng.normal(0, noise, signal.shape)
    if family == "ladder-challenges" and variant == 9:
        correlated = np.convolve(rng.normal(0, .02, height + 14), np.ones(15) / 15, mode="valid")
        signal += correlated[:, None]
    dark = (variant + family_index) % 2 == 1
    gray = np.clip(1 - signal if dark else signal, 0, 1)
    rotated, transform = rotate_independently(gray, angle)
    pixels = np.rint(np.clip(rotated, 0, 1) * 255).astype(np.uint8)
    ident = f"{family_index * 10 + variant + 1:03d}-{family}"
    folder = output / "cases" / ident
    folder.mkdir(parents=True, exist_ok=True)
    Image.fromarray(pixels).save(folder / "input.png")
    (pixels.astype("<f4") / 255).tofile(folder / "input.f32")
    for band in bands:
        band["center"] = transform(*band.pop("centerBase"))
        band["support"] = [transform(*point) for point in band.pop("supportBase")]
    for lane in lane_truth:
        lane["center"] = transform(*lane.pop("centerBase"))
    input_preset = "neb-color-prestained-broad" if family == "ladder-challenges" and variant == 7 else preset
    if input_preset == preset and family == "ladder-challenges" and variant == 7:
        input_preset = "thermo-pageruler-prestained"
    case = {"id": ident, "family": family, "variant": variant, "seed": seed, "severity": severity,
            "width": pixels.shape[1], "height": pixels.shape[0], "baseWidth": width, "baseHeight": height,
            "globalRotation": angle, "dark": dark, "laneCount": count, "ladderIds": ladder_ids,
            "standards": standards, "actualPreset": preset, "inputPreset": input_preset, "targetMw": target,
            "expectation": expectation, "explicitLadderLane": 1 if family == "ladder-challenges" and variant == 5 else None,
            "features": {"brokenFraction": broken, "smilePx": smile, "laneBendPx": lane_bend,
                         "laneShear": shear.tolist(), "bandSlope": slope.tolist(), "noiseSigma": noise},
            "notes": notes, "lanes": lane_truth, "bands": bands}
    (folder / "truth.json").write_text(json.dumps(case, indent=2))
    return case


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    cases = [make_case(family, variant, args.output) for family in range(10) for variant in range(10)]
    (args.output / "manifest.json").write_text(json.dumps({"generator": "gel-pressure-generate.py", "seed": 20261205,
        "count": len(cases), "families": FAMILIES, "cases": cases}, indent=2))
    sheet = Image.new("RGB", (1800, 1800), "#e9edf3")
    draw = ImageDraw.Draw(sheet)
    for index, case in enumerate(cases):
        source = Image.open(args.output / "cases" / case["id"] / "input.png").convert("RGB")
        source.thumbnail((172, 144))
        left, top = index % 10 * 180, index // 10 * 180
        sheet.paste(source, (left + (180 - source.width) // 2, top + 7 + (144 - source.height) // 2))
        draw.text((left + 4, top + 154), case["id"][:25], fill="#182231")
        draw.text((left + 4, top + 166), f"{case['globalRotation']} deg, {case['laneCount']} lanes", fill="#42546b")
    sheet.save(args.output / "input-contact-sheet.png")
    print(f"Generated {len(cases)} independent synthetic gels in {args.output}")


if __name__ == "__main__":
    main()
