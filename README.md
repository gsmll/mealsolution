# MealScan MVP

This workspace contains a small testable MVP for the meal-scan idea:

- `web-mvp/`: runnable browser prototype with camera preview, local food gate, capture, portion controls, hidden-calorie controls, and VLM nutrition results.
- `server/`: dependency-free local static server plus a real `/api/analyze` endpoint that calls a VLM through NVIDIA Build/NIM or OpenAI, resolves packaged foods through Open Food Facts, and keeps local correction memory. Its `/api/food-gate` route is an opt-in debug VLM gate, not the production cheap gate.
- `mobile-expo/`: React Native/Expo scaffold for the phone app version with an on-device semantic food gate adapter.

The browser MVP captures an image and sends it to the backend VLM endpoint. It does not silently fake a nutrition result when the API key is missing.

## Run the testable MVP

Create a local `.env` file first. For NVIDIA Build/API Catalog:

```text
VISION_PROVIDER=nvidia
NVIDIA_API_KEY=your_nvidia_api_key_here
NVIDIA_VISION_MODEL=nvidia/llama-3.1-nemotron-nano-vl-8b-v1
NVIDIA_BASE_URL=https://integrate.api.nvidia.com/v1/chat/completions
FDC_API_KEY=your_optional_usda_fooddata_central_key
```

For OpenAI instead:

```text
VISION_PROVIDER=openai
OPENAI_API_KEY=your_openai_api_key_here
OPENAI_MODEL=gpt-4.1-mini
IMAGE_DETAIL=low
```

Then run from this folder:

```powershell
.\start-web-mvp.ps1
```

Then open:

```text
http://localhost:4173
```

Use `Demo frame` if the browser blocks the camera or you are testing on desktop without a meal in front of you.

No backend npm packages are required. The server uses Node's built-in `fetch` and `http` APIs.

## Backend pipeline

The current MVP treats the VLM as an extractor, not as the final nutrition authority:

```text
image
-> VLM extracts analysisMode, brand, product name, visible text, visible label values, meal components, grams, rough fallback estimate
-> portion stage upgrades grams from segmentation/depth regions or reference-object scale when available
-> resolver checks passively visible Nutrition Facts if present
-> resolver checks learned meal/product memory
-> resolver checks exact product databases, starting with Open Food Facts
-> resolver checks restaurant/menu context when available
-> resolver checks USDA FoodData Central/FNDDS when FDC_API_KEY is configured
-> resolver checks local generic ingredient references for prepared meals
-> final fallback keeps the VLM estimate but marks it unverified
-> response includes source, resolutionStatus, qualityFlags, and resolverPriority
```

For packaged foods, verified database matches return exact calories/macros from the product record. If no safe match is found, the result is labeled `unverified_estimate` and asks for better passive product clues, not mandatory manual barcode scanning.

For visible meals, the VLM extracts components and grams, then the backend calculates nutrition from generic ingredient references before falling back to the VLM estimate. This is not a replacement for a production USDA/FNDDS or restaurant resolver, but it keeps the architecture source-backed.

The portion stage is pluggable. Today it supports:

- `visual_prior`: VLM component grams only, marked low-confidence.
- `scale_reference_volume`: reference object plus food regions, converted to volume and grams with density priors.
- `depth_segmentation_volume`: future SAM/Depth Anything style region volumes, converted to grams before nutrition calculation.

Example depth/segmentation payload:

```json
{
  "portionModel": {
    "source": "sam2+depth_anything_v2",
    "regions": [
      { "name": "rice", "volumeMl": 220, "confidence": 0.74 },
      { "name": "chicken", "areaMm2": 8400, "depthMm": 22, "confidence": 0.68 }
    ]
  }
}
```

Example reference-object payload:

```json
{
  "scaleReference": { "type": "credit_card", "pixelWidth": 856, "pixelHeight": 540 },
  "foodRegions": [
    { "pixelArea": 350000, "bounds": { "x": 120, "y": 180, "width": 700, "height": 500 } }
  ],
  "plateContext": { "type": "plate", "depth": "shallow" }
}
```

The response includes `portionEstimation` with method, confidence, per-component grams, volume, density, scale, and missing signals.

The server is wired for the SAM 2 + Depth Anything V2 path through `server/portion/sam2_depth_anything_runner.py`. By default it attempts the local runner once, then gracefully falls back to `visual_prior` if the local ML dependencies or checkpoints are missing.

To enable local inference, install the official model packages and set checkpoint paths:

```text
PORTION_VISION_PROVIDER=local_sam2_depth_anything_v2
PORTION_PYTHON_PATH=C:\path\to\python.exe
SAM2_CHECKPOINT=C:\models\sam2\sam2_hiera_small.pt
SAM2_MODEL_CFG=sam2_hiera_s.yaml
DA_V2_CHECKPOINT=C:\models\depth-anything-v2\depth_anything_v2_vits.pth
DA_V2_ENCODER=vits
```

This path uses the VLM's component `boundingBox` output as the SAM 2 prompt, uses Depth Anything V2 for per-mask depth, and converts mask volume to grams with food-density priors. For true metric volume, pass a reference-object scale, phone camera intrinsics, or a metric Depth Anything V2 checkpoint; relative depth alone is not enough for trustworthy grams.

When `FDC_API_KEY` is configured, prepared-meal components can resolve through USDA FoodData Central before the local generic table. For restaurants, pass passive menu/location context in the analyze payload:

```json
{
  "menuContext": {
    "restaurant": "Restaurant name",
    "items": [
      {
        "id": "official-menu-id",
        "restaurant": "Restaurant name",
        "name": "Spicy Chicken Bowl",
        "official": true,
        "calories": 640,
        "portionGrams": 430,
        "macros": { "protein": 42, "carbs": 72, "fat": 20, "fiber": 8 }
      }
    ]
  }
}
```

The browser includes a collapsed manual override as a last resort. The intended wearable flow is passive: capture useful frames, infer product/meal context, use memory/databases, and ask the user only when the system cannot resolve enough evidence.

## Phone app scaffold

The React Native scaffold is in `mobile-expo/`. Once Node/npm are available:

```powershell
cd mobile-expo
npm install
npm run start
```

For the first native MVP, Expo Camera is enough for manual meal capture. The current phone app defaults to an on-device semantic gate using TFJS MobileNet once its packages are installed; the backend VLM gate is exposed only through the explicit `Debug backend` provider.

This keeps the cheap operation token-free:

```text
capture frame
-> on-device semantic food/not-food classifier
-> analyze nutrition only when classifier returns food
-> optional debug backend gate for evaluation comparisons
```

For continuous wearable-style gating, move the camera layer to `react-native-vision-camera` and run a quantized TFLite/Core ML food/non-food model at 1-2 FPS. That is the production path; TFJS MobileNet is a convenient Expo MVP bridge.

## Accuracy-first architecture

The production version should use this pipeline:

```text
camera preview
-> local food/no-food gate
-> best-frame or 3-second AR sweep capture
-> vision-language model decomposes dish
-> nutrition DB retrieval or generic ingredient calculation
-> low-friction confirmation only when uncertainty remains high
-> learned user meal profile
```

Do not rely on the model's internal calorie guesses as truth. Use the model for food identification, ingredient decomposition, portion estimates, uncertainty, and smart follow-up questions. Use a nutrition database for calorie/macro values.

## API contract

The MVP server exposes:

```http
GET /api/config
```

and:

```http
POST /api/analyze
Content-Type: application/json
```

and:

```http
POST /api/corrections
Content-Type: application/json
```

Request shape:

```json
{
  "imageDataUrl": "data:image/jpeg;base64,...",
  "mealHint": "chicken burrito bowl",
  "portion": "regular",
  "hiddenAdds": ["oil", "dressing"],
  "percentEaten": 100,
  "localSignals": {
    "foodScore": 0.72,
    "warmRatio": 0.18,
    "textureScore": 0.64
  }
}
```

Response shape:

```json
{
  "source": "nvidia-vlm",
  "model": "nvidia/llama-3.1-nemotron-nano-vl-8b-v1",
  "label": "chicken burrito bowl",
  "confidence": 0.78,
  "calories": 740,
  "calorieRange": [620, 880],
  "portionGrams": 430,
  "macros": {
    "protein": 42,
    "carbs": 86,
    "fat": 24,
    "fiber": 9
  },
  "items": [
    {
      "name": "chicken burrito bowl",
      "portionGrams": 430,
      "calories": 740,
      "protein": 42,
      "carbs": 86,
      "fat": 24,
      "fiber": 9,
      "confidence": 0.74,
      "assumptions": ["regular restaurant bowl portion"]
    }
  ],
  "hiddenCalorieRisks": ["oil", "sour cream", "cheese"],
  "questions": [
    "Any added oil, butter, cream, dressing, or sugar?",
    "Did you eat all of it?"
  ],
  "notes": "Visual estimates are uncertain for sauces and cooking fats."
}
```

## Checks

```powershell
npm run check
npm run eval:resolver
npm run eval:gate
npm run eval:gate-images
npm run eval:portion
npm run eval:gate-dataset
npm run eval:mobile-food-gate
npm run eval:semantic-gate -- --sample-per-class=5
npm run eval:image-dataset -- --dry-run --sample=5
```

`eval:resolver` uses Open Food Facts, so it needs network access. It reports pass/fail plus calorie error, MAE, and MAPE for fixtures with known calories. It currently verifies packaged product matching, visible Nutrition Facts extraction, restaurant menu matching, and visible-meal generic calculation.

`eval:image-dataset` uses `sunli1201/food-nutrients`, a cleaned Nutrition5k-derived dataset on Hugging Face with real food photos and measured nutrition labels. Run it with `--dry-run` first to verify rows without spending VLM calls, then use a small sample:

```powershell
npm run eval:image-dataset -- --sample=5 --offset=0
```

Results are written to `server/eval/image-dataset-results.json` with per-image calorie error and aggregate MAE/MAPE. This is the benchmark path for tuning toward real image accuracy; avoid hand-made query seed lists.

`eval:gate-dataset` uses `avnishs17/food_not_food`, a food/not-food image classification dataset derived from ImageNet with 4,000 food and 4,000 non-food images. It measures food recall and non-food specificity on real photos. The current pixel heuristic is expected to catch obvious blank frames, but a high-quality wearable should add a tiny semantic classifier and pass its result as:

```json
{
  "localSignals": {
    "foodClassifier": {
      "label": "food",
      "confidence": 0.94,
      "model": "quantized-food-gate-v1"
    }
  }
}
```

`eval:mobile-food-gate` is the legacy MobileNet semantic-gate benchmark. It now skips cleanly unless the old TFJS dependencies are installed, because the React Native app path has moved toward a native TFLite gate. Create or refresh image fixtures with `eval:gate-dataset -- --save-images`; use those fixtures again when a native TFLite runner is available. To avoid tuning against one saved folder, run fresh holdouts directly from Hugging Face:

```powershell
npm run eval:mobile-food-gate -- --dataset --sample-per-class=10 --seed=20260520
```

`check:no-eval-leakage` scans production source for benchmark row IDs, image fixture filenames, dataset result paths, and known benchmark identifiers. It is meant to catch accidental hardcoding of eval cases into runtime logic.

`eval:semantic-gate` runs the backend semantic food gate against the same real food/not-food image dataset. It is an opt-in VLM debug benchmark only; the React Native app keeps the token-free TFLite path as the target, but Expo Go testing can fall back to the debug backend gate or analyze directly.

## Current architecture

The backend is now the nutrition source of truth:

1. Local gate skips obvious non-food frames before token spend.
2. VLM extracts structured facts: product clues, visible text, components, grams, and uncertainty.
3. Resolvers rank nutrition sources: visible label, user memory, restaurant/product records, Open Food Facts, USDA/FDC, generic meal estimate, then VLM fallback.
4. The calculator derives calories/macros from source records and grams.
5. Responses include source status, quality flags, cache status, and resolver priority so failures are visible instead of hidden.
