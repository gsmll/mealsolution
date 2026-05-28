let arState = {
  enabled: false,
  cardDetected: false,
  cardBounds: null,
  mmPerPixel: null,
  foodMask: null,
  canvas: null,
};

const CARD_ASPECT = 85.6 / 53.98;

function enableArMode(canvas, video) {
  arState.enabled = true;
  arState.canvas = canvas;
  detectCard(canvas, video);
}

function disableArMode() {
  arState.enabled = false;
  arState.cardDetected = false;
  arState.cardBounds = null;
  arState.mmPerPixel = null;
  arState.canvas = null;
}

function detectCard(canvas, video) {
  if (!arState.enabled) return;

  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  canvas.width = video.videoWidth || 640;
  canvas.height = video.videoHeight || 480;
  ctx.drawImage(video, 0, 0);

  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const edges = sobelEdges(imageData);

  const contours = findRectangularContours(edges, canvas.width, canvas.height);
  const cardContour = contours.find((c) => {
    const aspect = c.width / Math.max(1, c.height);
    return Math.abs(aspect - CARD_ASPECT) < 0.25 && c.area > canvas.width * canvas.height * 0.02;
  });

  if (cardContour) {
    arState.cardDetected = true;
    arState.cardBounds = cardContour;
    const avgMmPerPixel = ((85.6 / cardContour.width) + (53.98 / cardContour.height)) / 2;
    arState.mmPerPixel = avgMmPerPixel;
    drawCardOverlay(ctx, cardContour);
  } else {
    arState.cardDetected = false;
    arState.cardBounds = null;
    arState.mmPerPixel = null;
  }

  requestAnimationFrame(() => detectCard(canvas, video));
}

function sobelEdges(imageData) {
  const { data, width, height } = imageData;
  const gray = new Uint8Array(width * height);

  for (let i = 0; i < gray.length; i++) {
    const offset = i * 4;
    gray[i] = (data[offset] * 0.299 + data[offset + 1] * 0.587 + data[offset + 2] * 0.114) | 0;
  }

  const edges = new Uint8Array(width * height);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = y * width + x;
      const gx = -gray[idx - width - 1] + gray[idx - width + 1]
               - 2 * gray[idx - 1] + 2 * gray[idx + 1]
               - gray[idx + width - 1] + gray[idx + width + 1];
      const gy = -gray[idx - width - 1] - 2 * gray[idx - width] - gray[idx - width + 1]
               + gray[idx + width - 1] + 2 * gray[idx + width] + gray[idx + width + 1];
      edges[idx] = Math.min(255, Math.sqrt(gx * gx + gy * gy) | 0);
    }
  }
  return { data: edges, width, height };
}

function findRectangularContours(edges, imgWidth, imgHeight) {
  const threshold = 80;
  const visited = new Uint8Array(imgWidth * imgHeight);
  const contours = [];
  const minArea = 1000;

  for (let y = 0; y < imgHeight; y++) {
    for (let x = 0; x < imgWidth; x++) {
      const idx = y * imgWidth + x;
      if (edges.data[idx] < threshold || visited[idx]) continue;

      const contour = traceContour(edges.data, visited, imgWidth, imgHeight, x, y);
      if (!contour || contour.length < 20) continue;

      const bbox = boundingBox(contour);
      const area = bbox.width * bbox.height;
      if (area < minArea || area > imgWidth * imgHeight * 0.3) continue;

      const fillRatio = contour.length / (2 * (bbox.width + bbox.height));
      if (fillRatio < 0.3) continue;

      contours.push({ ...bbox, area, fillRatio });
    }
  }

  return contours.sort((a, b) => b.area - a.area).slice(0, 5);
}

function traceContour(edgeData, visited, w, h, startX, startY) {
  const points = [];
  const stack = [[startX, startY]];
  const dirs = [[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]];

  while (stack.length && points.length < 5000) {
    const [x, y] = stack.pop();
    const idx = y * w + x;
    if (x < 0 || x >= w || y < 0 || y >= h || visited[idx]) continue;
    visited[idx] = 1;
    points.push([x, y]);

    for (const [dx, dy] of dirs) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && nx < w && ny >= 0 && ny < h) {
        const nidx = ny * w + nx;
        if (!visited[nidx] && edgeData[nidx] >= 80) {
          stack.push([nx, ny]);
        }
      }
    }
  }
  return points;
}

function boundingBox(points) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of points) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function drawCardOverlay(ctx, bounds) {
  ctx.strokeStyle = "#00ff88";
  ctx.lineWidth = 3;
  ctx.strokeRect(bounds.x, bounds.y, bounds.width, bounds.height);

  ctx.fillStyle = "#00ff88";
  ctx.font = "14px monospace";
  const label = `${Math.round(bounds.width)}x${Math.round(bounds.height)}px | 1px = ${arState.mmPerPixel.toFixed(2)}mm`;
  ctx.fillText(label, bounds.x, bounds.y - 8);
}

function estimateFoodRegionsFromCard(canvas, cardBounds) {
  if (!canvas || !cardBounds) return [];
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);

  const margin = Math.max(cardBounds.width, cardBounds.height) * 0.15;
  const plateLeft = Math.max(0, cardBounds.x + cardBounds.width + margin);
  const plateRight = Math.min(canvas.width, plateLeft + cardBounds.width * 3);
  const plateTop = Math.max(0, cardBounds.y - cardBounds.height * 0.5);
  const plateBottom = Math.min(canvas.height, cardBounds.y + cardBounds.height * 2.5);

  const regionWidth = Math.max(1, plateRight - plateLeft);
  const regionHeight = Math.max(1, plateBottom - plateTop);

  const warmPixels = countWarmPixels(imgData, plateLeft, plateTop, regionWidth, regionHeight);
  const totalPlatePixels = warmPixels || regionWidth * regionHeight * 0.4;

  return [{
    pixelArea: Math.round(totalPlatePixels),
    bounds: { x: plateLeft, y: plateTop, width: regionWidth, height: regionHeight },
  }];
}

function countWarmPixels(imgData, startX, startY, w, h) {
  const { data, width } = imgData;
  let count = 0;
  const endX = Math.min(startX + w, width);
  const endY = Math.min(startY + h, imgData.height);

  for (let y = startY; y < endY; y++) {
    for (let x = startX; x < endX; x++) {
      const idx = (y * width + x) * 4;
      const r = data[idx], g = data[idx + 1], b = data[idx + 2];
      if (r > g + 20 && r > b + 20 && g > 80) count++;
    }
  }
  return count;
}

function getArPayload() {
  if (!arState.cardDetected || !arState.cardBounds || !arState.mmPerPixel) return null;
  const foodRegions = estimateFoodRegionsFromCard(arState.canvas, arState.cardBounds);

  return {
    scaleReference: {
      type: "credit_card",
      pixelWidth: Math.round(arState.cardBounds.width),
      pixelHeight: Math.round(arState.cardBounds.height),
    },
    foodRegions,
    plateContext: { type: "plate", depth: "shallow" },
  };
}

window.arState = arState;
window.enableArMode = enableArMode;
window.disableArMode = disableArMode;
window.getArPayload = getArPayload;
window.estimateFoodRegionsFromCard = estimateFoodRegionsFromCard;
