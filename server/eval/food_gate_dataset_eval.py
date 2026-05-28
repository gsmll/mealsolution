import argparse
import base64
import io
import json
import math
import random
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path

from PIL import Image


DATASET = "avnishs17/food_not_food"
CONFIG = "default"
SPLIT = "train"
ROWS_URL = "https://datasets-server.huggingface.co/rows"
OUT_PATH = Path(__file__).with_name("food-gate-dataset-results.json")


@dataclass
class Signal:
    score: float
    food_evidence: float
    no_food_reason: str


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--sample-per-class", type=int, default=10)
    parser.add_argument("--seed", type=int, default=7)
    parser.add_argument("--save-images", action="store_true")
    args = parser.parse_args()

    rng = random.Random(args.seed)
    food_offsets = rng.sample(range(0, 4000), args.sample_per_class)
    not_food_offsets = rng.sample(range(4000, 8000), args.sample_per_class)
    rows = []
    for offset in food_offsets:
        rows.append(fetch_row(offset, expected_food=True))
    for offset in not_food_offsets:
        rows.append(fetch_row(offset, expected_food=False))

    image_dir = Path(__file__).with_name("food-gate-real-images")
    if args.save_images:
        image_dir.mkdir(exist_ok=True)

    results = []
    for row in rows:
        image_bytes = fetch_bytes(row["image_url"])
        image = Image.open(io.BytesIO(image_bytes)).convert("RGB").resize((160, 120))
        signal = score_image(image)
        predicted_food = signal.score >= 0.48 and signal.food_evidence >= 0.30
        if args.save_images:
            image.save(image_dir / f'{row["row_idx"]}_{row["label_name"]}.jpg', quality=88)
        result = {
            **row,
            "predicted_food": predicted_food,
            "score": round(signal.score, 4),
            "foodEvidence": round(signal.food_evidence, 4),
            "noFoodReason": signal.no_food_reason,
            "pass": predicted_food == row["expected_food"],
        }
        results.append(result)
        print(
            f'{"PASS" if result["pass"] else "FAIL"} row={row["row_idx"]} '
            f'label={row["label_name"]} pred={predicted_food} '
            f'score={signal.score:.2f} evidence={signal.food_evidence:.2f} '
            f'reason={signal.no_food_reason or "food-like"}'
        )

    summary = summarize(results)
    OUT_PATH.write_text(json.dumps({"dataset": DATASET, "summary": summary, "results": results}, indent=2))
    print(
        f'SUMMARY n={summary["count"]} accuracy={summary["accuracy"]}% '
        f'food_recall={summary["foodRecall"]}% not_food_specificity={summary["notFoodSpecificity"]}%'
    )

    if summary["notFoodSpecificity"] < 90 or summary["foodRecall"] < 80:
        raise SystemExit(1)


def fetch_row(offset, expected_food):
    params = urllib.parse.urlencode(
        {
            "dataset": DATASET,
            "config": CONFIG,
            "split": SPLIT,
            "offset": offset,
            "length": 1,
        }
    )
    payload = json.loads(fetch_bytes(f"{ROWS_URL}?{params}").decode("utf-8"))
    row = payload["rows"][0]
    label = row["row"]["label"]
    return {
        "row_idx": row["row_idx"],
        "label": label,
        "label_name": "food" if label == 0 else "not_food",
        "expected_food": expected_food,
        "image_url": row["row"]["image"]["src"],
    }


def fetch_bytes(url):
    request = urllib.request.Request(url, headers={"User-Agent": "MealScanMVP/0.1"})
    with urllib.request.urlopen(request, timeout=25) as response:
        return response.read()


def score_image(image):
    width, height = image.size
    pixels = image.load()
    warm = green = bright_neutral = 0
    saturation_sum = 0.0
    luma_sum = 0.0
    texture = 0.0
    count = 0

    for y in range(0, height, 2):
        for x in range(0, width, 2):
            r8, g8, b8 = pixels[x, y]
            r, g, b = r8 / 255.0, g8 / 255.0, b8 / 255.0
            max_v = max(r, g, b)
            min_v = min(r, g, b)
            saturation = 0 if max_v == 0 else (max_v - min_v) / max_v
            luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
            saturation_sum += saturation
            luma_sum += luma
            count += 1
            if r > 0.36 and g > 0.16 and b < 0.42 and saturation > 0.2:
                warm += 1
            if g > r * 0.9 and g > b * 1.08 and saturation > 0.16:
                green += 1
            if luma > 0.68 and saturation < 0.2:
                bright_neutral += 1
            if x + 2 < width and y + 2 < height:
                rr, rg, rb = pixels[x + 2, y]
                dr, dg, db = pixels[x, y + 2]
                lr = (rr + rg + rb) / 765.0
                ld = (dr + dg + db) / 765.0
                texture += abs(luma - lr) + abs(luma - ld)

    warm_ratio = warm / count
    green_ratio = green / count
    plate_ratio = bright_neutral / count
    avg_saturation = saturation_sum / count
    avg_luma = luma_sum / count
    texture_score = clamp(texture / count / 0.22)
    food_color_ratio = warm_ratio + green_ratio
    color_score = clamp(food_color_ratio * 5.2 + avg_saturation * 0.8)
    plate_score = clamp(plate_ratio * 0.65 + food_color_ratio * 1.8) if food_color_ratio > 0.04 or avg_saturation > 0.15 else 0
    exposure_score = 1 if 0.18 < avg_luma < 0.88 else 0.55
    low_color = food_color_ratio < 0.035 and avg_saturation < 0.13
    low_texture = texture_score < 0.2
    neutral_surface = plate_ratio > 0.55 and food_color_ratio < 0.045 and avg_saturation < 0.16
    blank_surface = low_color and low_texture
    composed_meal_boost = 0.14 if plate_ratio > 0.28 and texture_score > 0.24 and (food_color_ratio > 0.055 or avg_saturation > 0.18) else 0
    no_food_penalty = (0.48 if blank_surface else 0) + (0.28 if neutral_surface else 0)
    score = clamp((color_score * 0.48 + texture_score * 0.27 + plate_score * 0.25) * exposure_score + composed_meal_boost - no_food_penalty)
    food_evidence = clamp(food_color_ratio * 5 + avg_saturation * 0.9 + texture_score * 0.55)
    no_food_reason = "low color and texture" if blank_surface else "neutral surface" if neutral_surface else ""
    return Signal(score, food_evidence, no_food_reason)


def summarize(results):
    total = len(results)
    correct = sum(1 for item in results if item["pass"])
    food = [item for item in results if item["expected_food"]]
    not_food = [item for item in results if not item["expected_food"]]
    return {
        "count": total,
        "accuracy": pct(correct, total),
        "foodRecall": pct(sum(1 for item in food if item["predicted_food"]), len(food)),
        "notFoodSpecificity": pct(sum(1 for item in not_food if not item["predicted_food"]), len(not_food)),
        "falsePositives": [item["row_idx"] for item in not_food if item["predicted_food"]],
        "falseNegatives": [item["row_idx"] for item in food if not item["predicted_food"]],
    }


def pct(num, den):
    return round((num / den) * 100, 1) if den else 0


def clamp(value):
    return max(0.0, min(1.0, value))


if __name__ == "__main__":
    main()
