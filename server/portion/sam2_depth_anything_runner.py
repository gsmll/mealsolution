import base64
import io
import json
import math
import os
import sys


def add_repo_paths():
    for env_name in ["PORTION_SAM2_REPO", "PORTION_DA_V2_REPO"]:
        repo = os.environ.get(env_name, "")
        if repo and os.path.isdir(repo) and repo not in sys.path:
            sys.path.insert(0, repo)
        metric_repo = os.path.join(repo, "metric_depth") if repo else ""
        if metric_repo and os.path.isdir(metric_repo) and metric_repo not in sys.path:
            sys.path.insert(0, metric_repo)


def main():
    add_repo_paths()
    payload = json.load(sys.stdin)
    missing = missing_dependencies()
    if missing:
        emit({
            "status": "unavailable",
            "source": "sam2+depth_anything_v2",
            "missing": missing,
            "reason": "Install SAM 2, Depth Anything V2, torch, opencv-python, and checkpoints to enable local portion inference.",
        })
        return

    import numpy as np
    from PIL import Image

    image = load_image(payload.get("imageDataUrl", ""))
    if image is None:
        emit({"status": "error", "reason": "imageDataUrl is required"})
        return

    image_np = np.array(image.convert("RGB"))
    components = payload.get("components") or []
    depth = infer_depth(image_np)
    masks = infer_sam2_masks(image_np, components)
    scale = payload.get("scale") or {}
    camera = payload.get("camera") or {}

    regions = []
    for component, mask in zip(components, masks):
        if mask is None:
            continue
        region = region_from_mask(component, mask, depth, scale, camera)
        if region:
            regions.append(region)

    emit({
        "status": "ok" if regions else "no_regions",
        "source": "sam2+depth_anything_v2",
        "scale": scale or None,
        "regions": regions,
    })


def missing_dependencies():
    missing = []
    for module_name in ["torch", "cv2", "numpy", "PIL", "sam2"]:
        try:
            __import__(module_name)
        except Exception:
            missing.append(module_name)
    try:
        from depth_anything_v2.dpt import DepthAnythingV2  # noqa: F401
    except Exception:
        missing.append("depth_anything_v2")
    return missing


def load_image(data_url):
    from PIL import Image

    if not data_url or "," not in data_url:
        return None
    raw = base64.b64decode(data_url.split(",", 1)[1])
    return Image.open(io.BytesIO(raw))


def infer_depth(image_np):
    import cv2
    import torch
    from depth_anything_v2.dpt import DepthAnythingV2

    encoder = os.environ.get("DA_V2_ENCODER", "vits")
    checkpoint = os.environ.get("DA_V2_CHECKPOINT", "")
    max_depth = float(os.environ.get("DA_V2_MAX_DEPTH", "20"))
    if not checkpoint or not os.path.exists(checkpoint):
        return None

    configs = {
        "vits": {"encoder": "vits", "features": 64, "out_channels": [48, 96, 192, 384]},
        "vitb": {"encoder": "vitb", "features": 128, "out_channels": [96, 192, 384, 768]},
        "vitl": {"encoder": "vitl", "features": 256, "out_channels": [256, 512, 1024, 1024]},
    }
    device = "cuda" if torch.cuda.is_available() else "cpu"
    config = configs.get(encoder, configs["vits"])
    if "metric" in os.path.basename(checkpoint).lower():
        config = {**config, "max_depth": max_depth}
    model = DepthAnythingV2(**config)
    model.load_state_dict(torch.load(checkpoint, map_location="cpu"))
    model = model.to(device).eval()
    bgr = cv2.cvtColor(image_np, cv2.COLOR_RGB2BGR)
    depth = model.infer_image(bgr)
    return depth


def infer_sam2_masks(image_np, components):
    import numpy as np
    import torch
    from sam2.build_sam import build_sam2
    from sam2.sam2_image_predictor import SAM2ImagePredictor

    checkpoint = os.environ.get("SAM2_CHECKPOINT", "")
    model_cfg = os.environ.get("SAM2_MODEL_CFG", "")
    if not checkpoint or not model_cfg or not os.path.exists(checkpoint):
        return [None for _ in components]

    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = build_sam2(model_cfg, checkpoint, device=device)
    predictor = SAM2ImagePredictor(model)
    predictor.set_image(image_np)

    height, width = image_np.shape[:2]
    masks = []
    for component in components:
        box = normalized_box_to_pixels(component.get("boundingBox"), width, height)
        if box is None:
            masks.append(None)
            continue
        masks_out, scores, _ = predictor.predict(
            point_coords=None,
            point_labels=None,
            box=np.array(box, dtype=np.float32),
            multimask_output=True,
        )
        if masks_out is None or len(masks_out) == 0:
            masks.append(None)
            continue
        best = int(np.argmax(scores))
        masks.append(masks_out[best].astype(bool))
    return masks


def normalized_box_to_pixels(box, width, height):
    if not isinstance(box, dict):
        return None
    x = float(box.get("x", 0))
    y = float(box.get("y", 0))
    w = float(box.get("width", 0))
    h = float(box.get("height", 0))
    if w <= 0 or h <= 0:
        return None
    x1 = max(0, min(width - 1, round(x * width)))
    y1 = max(0, min(height - 1, round(y * height)))
    x2 = max(x1 + 1, min(width, round((x + w) * width)))
    y2 = max(y1 + 1, min(height, round((y + h) * height)))
    return [x1, y1, x2, y2]


def region_from_mask(component, mask, depth, scale, camera):
    import numpy as np

    ys, xs = np.where(mask)
    if len(xs) == 0:
        return None
    pixel_area = int(len(xs))
    x1, x2 = int(xs.min()), int(xs.max())
    y1, y2 = int(ys.min()), int(ys.max())
    depth_mm = 0
    volume_ml = 0
    mm_per_pixel = float((scale or {}).get("mmPerPixel") or 0)

    if depth is not None:
        depth_mm = estimate_food_height_mm(depth, mask)
        if mm_per_pixel > 0 and depth_mm > 0:
            volume_ml = pixel_area * (mm_per_pixel ** 2) * depth_mm / 1000.0

    return {
        "name": component.get("name", ""),
        "pixelArea": pixel_area,
        "bounds": {"x": x1, "y": y1, "width": x2 - x1 + 1, "height": y2 - y1 + 1},
        "depthMm": round(depth_mm),
        "volumeMl": round(volume_ml),
        "confidence": 0.64 if volume_ml else 0.48,
        "source": "sam2+depth_anything_v2",
    }


def estimate_food_height_mm(depth, mask):
    import numpy as np

    values = depth[mask]
    if values.size == 0:
        return 0
    ys, xs = np.where(mask)
    y1, y2 = max(0, ys.min() - 12), min(depth.shape[0], ys.max() + 13)
    x1, x2 = max(0, xs.min() - 12), min(depth.shape[1], xs.max() + 13)
    local = depth[y1:y2, x1:x2]
    local_mask = mask[y1:y2, x1:x2]
    background = local[~local_mask]
    if background.size == 0:
        return 0
    # For metric Depth Anything checkpoints this approximates object height above the support surface.
    # If a relative-depth checkpoint is used, the value is not metric and should be calibrated upstream.
    delta = float(np.nanmedian(background) - np.nanmedian(values))
    if not math.isfinite(delta) or delta <= 0:
        return 0
    if delta < 10:
        return delta * 1000.0
    return delta


def emit(value):
    sys.stdout.write(json.dumps(value))


if __name__ == "__main__":
    main()
