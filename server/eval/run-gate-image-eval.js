const fs = require("fs");
const path = require("path");

const outDir = path.resolve(__dirname, "gate-fixtures");
const width = 160;
const height = 120;

function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const cases = [
    { name: "blank_table", expectedFood: false, paint: paintBlankTable },
    { name: "dark_room", expectedFood: false, paint: paintDarkRoom },
    { name: "white_wall", expectedFood: false, paint: paintWhiteWall },
    { name: "blue_notebook", expectedFood: false, paint: paintBlueNotebook },
    { name: "curry_plate", expectedFood: true, paint: paintCurryPlate },
    { name: "salad_plate", expectedFood: true, paint: paintSaladPlate },
    { name: "pizza_slice", expectedFood: true, paint: paintPizzaSlice },
    { name: "rice_chicken_bowl", expectedFood: true, paint: paintRiceChickenBowl },
  ];

  let failures = 0;
  for (const item of cases) {
    const image = createImage();
    item.paint(image);
    const signal = scoreImage(image);
    const predictedFood = signal.score >= 0.48 && signal.foodEvidence >= 0.3;
    if (predictedFood !== item.expectedFood) failures++;
    writePpm(path.join(outDir, `${item.name}.ppm`), image);
    console.log(
      `${predictedFood === item.expectedFood ? "PASS" : "FAIL"} ${item.name}: ` +
        `expected=${item.expectedFood} score=${signal.score.toFixed(2)} evidence=${signal.foodEvidence.toFixed(2)} reason=${signal.noFoodReason || "food-like"}`,
    );
  }

  if (failures) process.exitCode = 1;
}

function createImage() {
  return {
    width,
    height,
    data: new Uint8ClampedArray(width * height * 4).fill(255),
  };
}

function setPixel(image, x, y, r, g, b) {
  if (x < 0 || y < 0 || x >= image.width || y >= image.height) return;
  const index = (y * image.width + x) * 4;
  image.data[index] = r;
  image.data[index + 1] = g;
  image.data[index + 2] = b;
  image.data[index + 3] = 255;
}

function fill(image, r, g, b) {
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) setPixel(image, x, y, r, g, b);
  }
}

function ellipse(image, cx, cy, rx, ry, r, g, b) {
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
    for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      if (dx * dx + dy * dy <= 1) setPixel(image, x, y, r, g, b);
    }
  }
}

function rect(image, x0, y0, w, h, r, g, b) {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) setPixel(image, x, y, r, g, b);
  }
}

function paintBlankTable(image) {
  fill(image, 218, 215, 207);
}

function paintDarkRoom(image) {
  fill(image, 30, 32, 34);
}

function paintWhiteWall(image) {
  fill(image, 238, 238, 234);
}

function paintBlueNotebook(image) {
  fill(image, 216, 216, 212);
  rect(image, 42, 28, 82, 62, 52, 86, 160);
}

function paintCurryPlate(image) {
  fill(image, 218, 214, 204);
  ellipse(image, 80, 64, 54, 36, 250, 248, 236);
  ellipse(image, 65, 62, 28, 20, 196, 94, 36);
  ellipse(image, 96, 58, 24, 18, 238, 204, 96);
  rect(image, 58, 74, 48, 8, 66, 132, 74);
}

function paintSaladPlate(image) {
  fill(image, 220, 216, 205);
  ellipse(image, 80, 62, 54, 36, 246, 246, 236);
  for (let i = 0; i < 45; i++) {
    ellipse(image, 45 + (i * 17) % 70, 42 + (i * 23) % 44, 9, 5, 42, 130 + (i % 4) * 18, 70);
  }
  for (let i = 0; i < 12; i++) ellipse(image, 54 + (i * 19) % 54, 44 + (i * 13) % 42, 5, 5, 210, 58, 48);
}

function paintPizzaSlice(image) {
  fill(image, 220, 216, 205);
  ellipse(image, 80, 65, 56, 34, 248, 244, 232);
  for (let y = 38; y < 90; y++) {
    for (let x = 52; x < 118; x++) {
      if (x > 80 - (y - 38) * 0.52 && x < 80 + (y - 38) * 0.52) setPixel(image, x, y, 232, 173, 58);
    }
  }
  rect(image, 53, 86, 54, 7, 174, 104, 43);
  for (let i = 0; i < 10; i++) ellipse(image, 65 + (i * 11) % 35, 52 + (i * 17) % 30, 4, 4, 168, 44, 38);
}

function paintRiceChickenBowl(image) {
  fill(image, 218, 214, 204);
  ellipse(image, 80, 64, 52, 35, 245, 241, 228);
  ellipse(image, 78, 64, 42, 26, 240, 218, 145);
  ellipse(image, 62, 60, 20, 14, 183, 112, 54);
  ellipse(image, 96, 68, 18, 12, 48, 140, 82);
}

function scoreImage(image) {
  const { data } = image;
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
  const textureScore = clamp(texture / count / 0.22);
  const foodColorRatio = warmRatio + greenRatio;
  const colorScore = clamp(foodColorRatio * 5.2 + avgSaturation * 0.8);
  const plateScore = foodColorRatio > 0.04 || avgSaturation > 0.15 ? clamp(plateRatio * 0.65 + foodColorRatio * 1.8) : 0;
  const avgLuma = lumaSum / count;
  const exposureScore = avgLuma > 0.18 && avgLuma < 0.88 ? 1 : 0.55;
  const lowColor = foodColorRatio < 0.035 && avgSaturation < 0.13;
  const lowTexture = textureScore < 0.2;
  const neutralSurface = plateRatio > 0.55 && foodColorRatio < 0.045 && avgSaturation < 0.16;
  const blankSurface = lowColor && lowTexture;
  const composedMealBoost = plateRatio > 0.28 && textureScore > 0.24 && (foodColorRatio > 0.055 || avgSaturation > 0.18) ? 0.14 : 0;
  const noFoodPenalty = (blankSurface ? 0.48 : 0) + (neutralSurface ? 0.28 : 0);
  const score = clamp((colorScore * 0.48 + textureScore * 0.27 + plateScore * 0.25) * exposureScore + composedMealBoost - noFoodPenalty);
  const foodEvidence = clamp(foodColorRatio * 5 + avgSaturation * 0.9 + textureScore * 0.55);
  const noFoodReason = blankSurface ? "low color and texture" : neutralSurface ? "neutral surface" : "";
  return { score, foodEvidence, noFoodReason };
}

function writePpm(filePath, image) {
  const header = `P6\n${image.width} ${image.height}\n255\n`;
  const rgb = Buffer.alloc(image.width * image.height * 3);
  for (let i = 0, j = 0; i < image.data.length; i += 4, j += 3) {
    rgb[j] = image.data[i];
    rgb[j + 1] = image.data[i + 1];
    rgb[j + 2] = image.data[i + 2];
  }
  fs.writeFileSync(filePath, Buffer.concat([Buffer.from(header), rgb]));
}

function clamp(value) {
  return Math.max(0, Math.min(1, value));
}

main();
