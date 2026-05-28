const $ = (id) => document.getElementById(id);

const els = {
  video: $("camera"),
  sampleCanvas: $("sampleCanvas"),
  photoCanvas: $("photoCanvas"),
  startCamera: $("startCamera"),
  uploadPhoto: $("uploadPhoto"),
  photoInput: $("photoInput"),
  scanMeal: $("scanMeal"),
  demoMeal: $("demoMeal"),
  toggleAR: $("toggleAR"),
  gateBadge: $("gateBadge"),
  confidenceLabel: $("confidenceLabel"),
  confidenceFill: $("confidenceFill"),
  warmMetric: $("warmMetric"),
  textureMetric: $("textureMetric"),
  plateMetric: $("plateMetric"),
  mealHint: $("mealHint"),
  eatenRange: $("eatenRange"),
  eatenLabel: $("eatenLabel"),
  resultPanel: $("resultPanel"),
  serverStatus: $("serverStatus"),
};

const state = {
  stream: null,
  timer: null,
  lastSignal: null,
  stableScore: 0,
  lastPhoto: null,
  lastAnalysis: null,
  isAnalyzing: false,
};

function clamp(value, min = 0, max = 1) {
  return Math.max(min, Math.min(max, value));
}

function pct(value) {
  return `${Math.round(clamp(value) * 100)}%`;
}

function selectedPortion() {
  return document.querySelector("input[name='portion']:checked")?.value ?? "regular";
}

function selectedHiddenAdds() {
  return [...document.querySelectorAll(".checks input:checked")].map((input) => input.value);
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function currentScanPayload(photoDataUrl) {
  const modelSelect = document.getElementById("modelSelect");
  const modelOverride = modelSelect?.value || "";
  const arPayload = window.getArPayload ? window.getArPayload() : null;
  return {
    imageDataUrl: photoDataUrl,
    model: modelOverride || undefined,
    ...(arPayload || {}),
    mealHint: els.mealHint.value,
    portion: selectedPortion(),
    hiddenAdds: selectedHiddenAdds(),
    percentEaten: Number(els.eatenRange.value),
    localSignals: {
      foodScore: state.stableScore,
      warmRatio: state.lastSignal?.warmRatio ?? 0,
      textureScore: state.lastSignal?.textureScore ?? 0,
      plateRatio: state.lastSignal?.plateRatio ?? 0,
      avgSaturation: state.lastSignal?.avgSaturation ?? 0,
      avgLuma: state.lastSignal?.avgLuma ?? 0,
      foodEvidence: state.lastSignal?.foodEvidence ?? 0,
      noFoodReason: state.lastSignal?.noFoodReason ?? "",
      foodClassifier: state.lastSignal?.foodClassifier ?? null,
    },
  };
}

function dataUrlBytes(dataUrl) {
  const base64 = String(dataUrl).split(",")[1] || "";
  return Math.ceil((base64.length * 3) / 4);
}

function compressedJpegDataUrl(sourceCanvas, maxBytes = 175_000) {
  const maxDimension = 768;
  let width = sourceCanvas.width;
  let height = sourceCanvas.height;
  const scale = Math.min(1, maxDimension / Math.max(width, height));
  width = Math.max(1, Math.round(width * scale));
  height = Math.max(1, Math.round(height * scale));

  const output = document.createElement("canvas");
  const ctx = output.getContext("2d");

  for (let attempt = 0; attempt < 10; attempt++) {
    output.width = width;
    output.height = height;
    ctx.drawImage(sourceCanvas, 0, 0, width, height);

    for (const quality of [0.76, 0.66, 0.56, 0.46]) {
      const dataUrl = output.toDataURL("image/jpeg", quality);
      if (dataUrlBytes(dataUrl) <= maxBytes || (width <= 384 && quality <= 0.46)) {
        return dataUrl;
      }
    }

    width = Math.max(384, Math.round(width * 0.84));
    height = Math.max(384, Math.round(height * 0.84));
  }

  return output.toDataURL("image/jpeg", 0.42);
}

function getImageSignal(canvas) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const { width, height } = canvas;
  const data = ctx.getImageData(0, 0, width, height).data;
  let warm = 0;
  let green = 0;
  let brightNeutral = 0;
  let saturationSum = 0;
  let lumaSum = 0;
  let texture = 0;
  let count = 0;

  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const i = (y * width + x) * 4;
      const r = data[i] / 255;
      const g = data[i + 1] / 255;
      const b = data[i + 2] / 255;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const saturation = max === 0 ? 0 : (max - min) / max;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;

      saturationSum += saturation;
      lumaSum += luma;
      count++;

      if (r > 0.36 && g > 0.16 && b < 0.42 && saturation > 0.2) warm++;
      if (g > r * 0.9 && g > b * 1.08 && saturation > 0.16) green++;
      if (luma > 0.68 && saturation < 0.2) brightNeutral++;

      if (x + 2 < width && y + 2 < height) {
        const right = (y * width + x + 2) * 4;
        const down = ((y + 2) * width + x) * 4;
        const lr = (data[right] + data[right + 1] + data[right + 2]) / 765;
        const ld = (data[down] + data[down + 1] + data[down + 2]) / 765;
        texture += Math.abs(luma - lr) + Math.abs(luma - ld);
      }
    }
  }

  const warmRatio = warm / count;
  const greenRatio = green / count;
  const plateRatio = brightNeutral / count;
  const avgSaturation = saturationSum / count;
  const avgLuma = lumaSum / count;
  const textureScore = clamp(texture / count / 0.22);
  const foodColorRatio = warmRatio + greenRatio;
  const colorScore = clamp(foodColorRatio * 5.2 + avgSaturation * 0.8);
  const plateScore =
    foodColorRatio > 0.04 || avgSaturation > 0.15
      ? clamp(plateRatio * 0.65 + foodColorRatio * 1.8)
      : 0;
  const exposureScore = avgLuma > 0.18 && avgLuma < 0.88 ? 1 : 0.55;
  const lowColor = foodColorRatio < 0.035 && avgSaturation < 0.13;
  const lowTexture = textureScore < 0.2;
  const neutralSurface = plateRatio > 0.55 && foodColorRatio < 0.045 && avgSaturation < 0.16;
  const blankSurface = lowColor && lowTexture;
  const composedMealBoost =
    plateRatio > 0.28 && textureScore > 0.24 && (foodColorRatio > 0.055 || avgSaturation > 0.18)
      ? 0.14
      : 0;
  const noFoodPenalty = (blankSurface ? 0.48 : 0) + (neutralSurface ? 0.28 : 0);
  const score = clamp(
    (colorScore * 0.48 + textureScore * 0.27 + plateScore * 0.25) * exposureScore +
      composedMealBoost -
      noFoodPenalty,
  );
  const foodEvidence = clamp(foodColorRatio * 5 + avgSaturation * 0.9 + textureScore * 0.55);
  const noFoodReason = blankSurface
    ? "low color and texture"
    : neutralSurface
      ? "neutral surface"
      : "";

  return {
    score,
    foodEvidence,
    noFoodReason,
    warmRatio,
    greenRatio,
    plateRatio,
    textureScore,
    avgSaturation,
    avgLuma,
  };
}

function updateGate(signal) {
  state.stableScore = state.stableScore * 0.62 + signal.score * 0.38;
  els.confidenceLabel.textContent = pct(state.stableScore);
  els.confidenceFill.style.width = pct(state.stableScore);
  els.warmMetric.textContent = pct(signal.warmRatio);
  els.textureMetric.textContent = pct(signal.textureScore);
  els.plateMetric.textContent = pct(signal.plateRatio);

  els.gateBadge.classList.remove("good", "warn");
  if (state.stableScore > 0.62 && signal.foodEvidence > 0.36) {
    els.gateBadge.textContent = "Likely food";
    els.gateBadge.classList.add("good");
    els.scanMeal.disabled = false;
  } else if (state.stableScore > 0.48 && signal.foodEvidence > 0.3) {
    els.gateBadge.textContent = "Maybe food";
    els.gateBadge.classList.add("warn");
    els.scanMeal.disabled = false;
  } else {
    els.gateBadge.textContent = "No meal lock";
    els.scanMeal.disabled = true;
  }
}

function shouldSendToBackend() {
  if (!state.lastSignal) return false;
  const hasHint = els.mealHint.value.trim().length > 2;
  return (
    state.stableScore >= 0.5 &&
    state.lastSignal.foodEvidence >= 0.3 &&
    (!state.lastSignal.noFoodReason || hasHint)
  );
}

function sampleVideo() {
  if (!els.video.videoWidth || !els.video.videoHeight) return;
  const ctx = els.sampleCanvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(els.video, 0, 0, els.sampleCanvas.width, els.sampleCanvas.height);
  state.lastSignal = getImageSignal(els.sampleCanvas);
  updateGate(state.lastSignal);
}

async function startCamera() {
  try {
    state.stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
    });
    els.video.srcObject = state.stream;
    els.startCamera.textContent = "Camera on";
    els.startCamera.disabled = true;
    els.serverStatus.textContent = "Camera active";
    clearInterval(state.timer);
    state.timer = setInterval(sampleVideo, 900);
  } catch (error) {
    els.gateBadge.textContent = "Camera blocked";
    els.gateBadge.classList.add("warn");
    els.serverStatus.textContent = "Use demo";
    console.error(error);
  }
}

function captureCurrentFrame() {
  const width = els.video.videoWidth || 960;
  const height = els.video.videoHeight || 720;
  els.photoCanvas.width = width;
  els.photoCanvas.height = height;
  const ctx = els.photoCanvas.getContext("2d");
  if (els.video.videoWidth) {
    ctx.drawImage(els.video, 0, 0, width, height);
  } else {
    drawDemoFrame(ctx, width, height);
  }

  state.lastPhoto = compressedJpegDataUrl(els.photoCanvas);
  const sampleCtx = els.sampleCanvas.getContext("2d", { willReadFrequently: true });
  sampleCtx.drawImage(els.photoCanvas, 0, 0, els.sampleCanvas.width, els.sampleCanvas.height);
  state.lastSignal = getImageSignal(els.sampleCanvas);
  updateGate(state.lastSignal);
  return state.lastPhoto;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });
}

async function loadPhotoFile(file) {
  if (!file) return;
  const reader = new FileReader();
  const dataUrl = await new Promise((resolve, reject) => {
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

  const image = await loadImage(dataUrl);
  els.photoCanvas.width = image.naturalWidth || image.width;
  els.photoCanvas.height = image.naturalHeight || image.height;
  const ctx = els.photoCanvas.getContext("2d");
  ctx.drawImage(image, 0, 0, els.photoCanvas.width, els.photoCanvas.height);

  state.lastPhoto = compressedJpegDataUrl(els.photoCanvas);
  const sampleCtx = els.sampleCanvas.getContext("2d", { willReadFrequently: true });
  sampleCtx.drawImage(els.photoCanvas, 0, 0, els.sampleCanvas.width, els.sampleCanvas.height);
  state.lastSignal = getImageSignal(els.sampleCanvas);
  state.stableScore = state.lastSignal.score;
  updateGate(state.lastSignal);
  els.serverStatus.textContent = "Photo loaded";
  if (shouldSendToBackend()) {
    await analyzePhoto(state.lastPhoto);
  } else {
    renderLocalNoFood(state.lastPhoto);
  }
}

function drawDemoFrame(ctx, width, height) {
  ctx.fillStyle = "#efe9dd";
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#f9f8f2";
  ctx.beginPath();
  ctx.ellipse(width * 0.5, height * 0.54, width * 0.37, height * 0.29, -0.08, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#d5d0c5";
  ctx.lineWidth = 10;
  ctx.stroke();

  ctx.fillStyle = "#d28f36";
  ctx.beginPath();
  ctx.ellipse(width * 0.39, height * 0.52, width * 0.16, height * 0.12, 0.24, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#f5d063";
  ctx.beginPath();
  ctx.ellipse(width * 0.56, height * 0.49, width * 0.15, height * 0.11, -0.2, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#2f8f5a";
  for (let i = 0; i < 28; i++) {
    const x = width * (0.48 + Math.random() * 0.23);
    const y = height * (0.58 + Math.random() * 0.12);
    ctx.beginPath();
    ctx.ellipse(x, y, 12 + Math.random() * 18, 6 + Math.random() * 12, Math.random(), 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = "#b83b2f";
  for (let i = 0; i < 18; i++) {
    ctx.beginPath();
    ctx.arc(width * (0.34 + Math.random() * 0.34), height * (0.42 + Math.random() * 0.28), 5 + Math.random() * 7, 0, Math.PI * 2);
    ctx.fill();
  }
}

/*
function roundMacro(value) {
  return Math.round(value);
}

function renderResult(photoDataUrl, estimate) {
  const { profile, total, range, grams, hiddenAdds, confidence, questions } = estimate;
  const hiddenText = hiddenAdds.length ? hiddenAdds.join(", ") : "none selected";
  const questionItems = questions.map((q) => `<li>${q}</li>`).join("");

  els.resultPanel.innerHTML = `
    <div class="result-head">
      <div>
        <p class="estimate-title">${profile.label}</p>
        <div class="calorie-number">${Math.round(total.calories)} kcal</div>
        <div class="range">${range.low}-${range.high} kcal likely range · ${grams}g estimated</div>
      </div>
      <img src="${photoDataUrl}" alt="Captured meal frame" />
    </div>

    <div class="macro-grid">
      <div><span>Protein</span><strong>${roundMacro(total.protein)}g</strong></div>
      <div><span>Carbs</span><strong>${roundMacro(total.carbs)}g</strong></div>
      <div><span>Fat</span><strong>${roundMacro(total.fat)}g</strong></div>
      <div><span>Fiber</span><strong>${roundMacro(total.fiber)}g</strong></div>
    </div>

    <div class="confidence-panel">
      <h3>Confidence</h3>
      <p>${Math.round(confidence * 100)}% for capture quality and dish match. Hidden calories: ${hiddenText}.</p>
    </div>

    <div class="risk-panel">
      <h3>Next best signal</h3>
      <ul>${questionItems}</ul>
    </div>
  `;
}

*/

function renderLoading(photoDataUrl) {
  els.resultPanel.innerHTML = `
    <div class="result-head">
      <div>
        <p class="estimate-title">Analyzing meal</p>
        <div class="calorie-number">...</div>
        <div class="range">Sending image to the VLM endpoint.</div>
      </div>
      <img src="${photoDataUrl}" alt="Captured meal frame" />
    </div>

    <div class="confidence-panel">
      <h3>Live analysis</h3>
      <p>The backend is extracting food/product facts, resolving nutrition sources, and calculating calories/macros.</p>
    </div>
  `;
}

function renderError(photoDataUrl, message, needsApiKey, missingKey) {
  const title = needsApiKey ? "Analysis not configured" : "Analysis failed";
  const calorieText = needsApiKey ? "No VLM" : "Retry";
  const setupText = needsApiKey
    ? `Create a .env file in the project root with ${missingKey || "NVIDIA_API_KEY"}=your_key, then restart the server.`
    : "The VLM endpoint or resolver failed for this request. The server is configured; try again or use a clearer frame.";

  els.resultPanel.innerHTML = `
    <div class="result-head">
      <div>
        <p class="estimate-title">${title}</p>
        <div class="calorie-number">${calorieText}</div>
        <div class="range">${escapeHtml(message)}</div>
      </div>
      <img src="${photoDataUrl}" alt="Captured meal frame" />
    </div>

    <div class="risk-panel error-panel">
      <h3>Required setup</h3>
      <p>${escapeHtml(setupText)}</p>
    </div>
  `;
}

function renderLocalNoFood(photoDataUrl) {
  const reason = state.lastSignal?.noFoodReason || "weak food signal";
  els.resultPanel.innerHTML = `
    <div class="result-head">
      <div>
        <p class="estimate-title">No meal lock</p>
        <div class="calorie-number">0 kcal</div>
        <div class="range">Skipped backend analysis - ${escapeHtml(reason)}.</div>
      </div>
      <img src="${photoDataUrl}" alt="Captured frame without meal lock" />
    </div>

    <div class="confidence-panel">
      <h3>Local gate</h3>
      <p>This frame did not have enough food evidence, so it was not sent to the VLM.</p>
    </div>
  `;
  els.serverStatus.textContent = "No food lock";
}

function renderVlmResult(photoDataUrl, analysis) {
  const calories = Math.round(Number(analysis.calories || 0));
  const range = Array.isArray(analysis.calorieRange) ? analysis.calorieRange : [0, 0];
  const macros = analysis.macros || {};
  const questions = Array.isArray(analysis.questions) ? analysis.questions : [];
  const risks = Array.isArray(analysis.hiddenCalorieRisks) ? analysis.hiddenCalorieRisks : [];
  const items = Array.isArray(analysis.items) ? analysis.items : [];
  const portion = Number(analysis.portionGrams || 0);
  const portionText = portion > 0 ? `${Math.round(portion)}g estimated` : "portion uncertain";
  const confidence = Math.round(Number(analysis.confidence || 0) * 100);
  const source = `${analysis.source || "vlm"}${analysis.model ? ` / ${analysis.model}` : ""}`;
  const verified = analysis.resolutionStatus?.startsWith("verified");
  const resultHeading = verified
    ? "Verified product match"
    : analysis.estimatedFallback
      ? "Unverified estimate"
      : "VLM result";
  const resolved = analysis.resolvedProduct
    ? `${analysis.resolvedProduct.provider}: ${analysis.resolvedProduct.brand} ${analysis.resolvedProduct.productName} (${analysis.resolvedProduct.code})`
    : "";
  const questionItems = questions.map((q) => `<li>${escapeHtml(q)}</li>`).join("");
  const riskText = risks.length ? risks.map(escapeHtml).join(", ") : "none called out";
  const qualityFlags = Array.isArray(analysis.qualityFlags) ? analysis.qualityFlags : [];
  const qualityText = qualityFlags.length ? ` Flags: ${qualityFlags.map(escapeHtml).join(", ")}.` : "";
  const portionModel = analysis.portionEstimation || null;
  const portionProvenance = portionModel
    ? `${portionModel.method} (${Math.round(Number(portionModel.confidence || 0) * 100)}% confidence)`
    : "not reported";
  const correctionDefaults = {
    calories,
    portion: Math.round(Number(analysis.portionGrams || 0)),
    protein: Math.round(Number(macros.protein || 0)),
    carbs: Math.round(Number(macros.carbs || 0)),
    fat: Math.round(Number(macros.fat || 0)),
    fiber: Math.round(Number(macros.fiber || 0)),
  };
  const itemText = items.length
    ? items
        .map((item) => {
          const itemCalories = Math.round(Number(item.calories || 0));
          const itemGrams = Number(item.portionGrams || 0);
          const gramsText = itemGrams > 0 ? `, ${Math.round(itemGrams)}g` : "";
          return `<li>${escapeHtml(item.name)} - ${itemCalories} kcal${gramsText}</li>`;
        })
        .join("")
    : "<li>No item breakdown returned.</li>";

  els.resultPanel.innerHTML = `
    <div class="result-head">
      <div>
        <p class="estimate-title">${escapeHtml(analysis.label || "Estimated meal")}</p>
        <div class="calorie-number">${calories} kcal</div>
        <div class="range">${Math.round(Number(range[0] || 0))}-${Math.round(Number(range[1] || 0))} kcal likely range - ${portionText}</div>
      </div>
      <img src="${photoDataUrl}" alt="Captured meal frame" />
    </div>

    <div class="macro-grid">
      <div><span>Protein</span><strong>${Math.round(Number(macros.protein || 0))}g</strong></div>
      <div><span>Carbs</span><strong>${Math.round(Number(macros.carbs || 0))}g</strong></div>
      <div><span>Fat</span><strong>${Math.round(Number(macros.fat || 0))}g</strong></div>
      <div><span>Fiber</span><strong>${Math.round(Number(macros.fiber || 0))}g</strong></div>
    </div>

    <div class="confidence-panel">
      <h3>${resultHeading}</h3>
      <p>${confidence}% confidence from ${escapeHtml(source)}. Nutrition source: ${escapeHtml(analysis.nutritionSource || "unknown")}. Status: ${escapeHtml(analysis.resolutionStatus || "unknown")}. Mode: ${escapeHtml(analysis.analysisMode || "meal_estimate")}. Portion: ${escapeHtml(portionProvenance)}. Hidden calorie risks: ${riskText}.${resolved ? ` Match: ${escapeHtml(resolved)}.` : ""}${qualityText}</p>
    </div>

    <div class="risk-panel">
      <h3>Item breakdown</h3>
      <ul>${itemText}</ul>
    </div>

    <div class="risk-panel">
      <h3>Next best signal</h3>
      <ul>${questionItems || "<li>No extra input needed.</li>"}</ul>
    </div>

    <details class="risk-panel correction-panel">
      <summary>Manual override</summary>
      <div class="correction-grid">
        <label>Calories <input id="corrCalories" type="number" min="0" value="${correctionDefaults.calories}" /></label>
        <label>Protein <input id="corrProtein" type="number" min="0" value="${correctionDefaults.protein}" /></label>
        <label>Carbs <input id="corrCarbs" type="number" min="0" value="${correctionDefaults.carbs}" /></label>
        <label>Fat <input id="corrFat" type="number" min="0" value="${correctionDefaults.fat}" /></label>
        <label>Fiber <input id="corrFiber" type="number" min="0" value="${correctionDefaults.fiber}" /></label>
        <label>Grams <input id="corrPortion" type="number" min="0" value="${correctionDefaults.portion}" /></label>
      </div>
      <button id="saveCorrection" type="button">Save override</button>
      <p id="correctionStatus"></p>
    </details>
  `;
}

async function saveCorrectionFromForm() {
  if (!state.lastAnalysis) return;
  const status = $("correctionStatus");
  const button = $("saveCorrection");
  const numberValue = (id) => Math.max(0, Math.round(Number($(id)?.value || 0)));

  const body = {
    analysisId: state.lastAnalysis.analysisId,
    label: state.lastAnalysis.label,
    productClues: state.lastAnalysis.productClues || {},
    nutrition: {
      calories: numberValue("corrCalories"),
      portionGrams: numberValue("corrPortion"),
      macros: {
        protein: numberValue("corrProtein"),
        carbs: numberValue("corrCarbs"),
        fat: numberValue("corrFat"),
        fiber: numberValue("corrFiber"),
      },
    },
  };

  try {
    button.disabled = true;
    status.textContent = "Saving correction...";
    const response = await fetch("/api/corrections", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not save correction.");
    status.textContent = "Saved. Future matching scans can use this quietly.";
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

async function analyzePhoto(photoDataUrl) {
  if (state.isAnalyzing) return;
  if (!shouldSendToBackend()) {
    renderLocalNoFood(photoDataUrl);
    return;
  }
  state.isAnalyzing = true;
  els.scanMeal.disabled = true;
  els.scanMeal.textContent = "Analyzing...";
  els.serverStatus.textContent = "VLM analyzing";
  renderLoading(photoDataUrl);

  try {
    const response = await fetch("/api/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(currentScanPayload(photoDataUrl)),
    });
    const body = await response.json();
    if (!response.ok) {
      throw Object.assign(new Error(body.error || "Analysis request failed."), {
        needsApiKey: body.needsApiKey,
        missingKey: body.missingKey,
      });
    }
    state.lastAnalysis = body;
    renderVlmResult(photoDataUrl, body);
    els.serverStatus.textContent = body.model || "VLM result";
  } catch (error) {
    renderError(photoDataUrl, error.message, error.needsApiKey, error.missingKey);
    els.serverStatus.textContent = error.needsApiKey ? "Needs API key" : "VLM error";
  } finally {
    state.isAnalyzing = false;
    els.scanMeal.disabled = false;
    els.scanMeal.textContent = "Scan meal";
  }
}

async function scanMeal() {
  const photo = captureCurrentFrame();
  await analyzePhoto(photo);
}

async function demoMeal() {
  els.video.removeAttribute("srcObject");
  const width = 960;
  const height = 720;
  els.photoCanvas.width = width;
  els.photoCanvas.height = height;
  const ctx = els.photoCanvas.getContext("2d");
  drawDemoFrame(ctx, width, height);
  state.lastPhoto = compressedJpegDataUrl(els.photoCanvas);
  const sampleCtx = els.sampleCanvas.getContext("2d", { willReadFrequently: true });
  sampleCtx.drawImage(els.photoCanvas, 0, 0, els.sampleCanvas.width, els.sampleCanvas.height);
  state.lastSignal = getImageSignal(els.sampleCanvas);
  state.stableScore = state.lastSignal.score;
  updateGate(state.lastSignal);
  els.mealHint.value = els.mealHint.value || "chicken rice bowl";
  els.serverStatus.textContent = "Demo frame";
  await analyzePhoto(state.lastPhoto);
}

els.startCamera.addEventListener("click", startCamera);
els.uploadPhoto.addEventListener("click", () => els.photoInput.click());
els.photoInput.addEventListener("change", async () => {
  await loadPhotoFile(els.photoInput.files?.[0]);
  els.photoInput.value = "";
});
els.scanMeal.addEventListener("click", scanMeal);
els.demoMeal.addEventListener("click", demoMeal);
els.resultPanel.addEventListener("click", (event) => {
  if (event.target?.id === "saveCorrection") saveCorrectionFromForm();
});
els.eatenRange.addEventListener("input", () => {
  els.eatenLabel.textContent = `${els.eatenRange.value}%`;
  if (state.lastPhoto) els.serverStatus.textContent = "Rescan to update";
});
document.querySelectorAll("input[name='portion'], .checks input").forEach((input) => {
  input.addEventListener("change", () => {
    if (state.lastPhoto) els.serverStatus.textContent = "Rescan to update";
  });
});
els.mealHint.addEventListener("change", () => {
  if (state.lastPhoto) els.serverStatus.textContent = "Rescan to update";
});

els.toggleAR.addEventListener("click", () => {
  if (!window.arState?.enabled) {
    window.enableArMode(els.photoCanvas, els.video);
    els.toggleAR.textContent = "AR: ON";
    els.toggleAR.classList.add("ar-active");
    els.gateBadge.textContent = "AR: Place card next to food";
  } else {
    window.disableArMode();
    els.toggleAR.textContent = "AR: OFF";
    els.toggleAR.classList.remove("ar-active");
    els.gateBadge.textContent = "Camera idle";
  }
});

if (!navigator.mediaDevices?.getUserMedia) {
  els.startCamera.disabled = true;
  els.startCamera.classList.remove("primary");
  els.uploadPhoto.classList.add("primary");
  els.gateBadge.textContent = "Photo mode";
  els.gateBadge.classList.add("warn");
  els.serverStatus.textContent = "Phone photo mode";
}

async function loadConfig() {
  try {
    const response = await fetch("/api/config");
    const config = await response.json();
    const modelSelect = document.getElementById("modelSelect");
    if (modelSelect && Array.isArray(config.allowedModels)) {
      modelSelect.innerHTML = config.allowedModels
        .map((model) => `<option value="${escapeHtml(model === config.model ? "" : model)}">${escapeHtml(model === config.model ? `Default (${model})` : model)}</option>`)
        .join("");
    }
    els.serverStatus.textContent = config.hasProviderKey
      ? `${config.provider}: ${config.model}`
      : `Needs ${config.provider === "openai" ? "OPENAI_API_KEY" : "NVIDIA_API_KEY"}`;
  } catch {
    els.serverStatus.textContent = "Server offline";
  }
}

loadConfig();
