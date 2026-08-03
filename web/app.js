const $ = (id) => document.getElementById(id);
const MAX_BYTES = 20 * 1024 * 1024;
const MAX_PIXELS = 4096 * 4096;
const MAX_OUTPUT_DIMENSION = 4096;
const STORAGE_KEY = "pixelmender-settings-v2";

const PRESETS = {
  auto: {
    colorCount: 32, pixelSize: 0, maxIterations: 15, peakThreshold: 0.2,
    peakDistance: 4, searchWindowRatio: 0.35, minSearchWindow: 2,
    strengthThreshold: 0.5, minCuts: 4, fallbackSegments: 64, maxStepRatio: 1.8, uniformGrid: 1,
  },
  scene: {
    colorCount: 0, pixelSize: 0, maxIterations: 8, peakThreshold: 0.24,
    peakDistance: 4, searchWindowRatio: 0.3, minSearchWindow: 2,
    strengthThreshold: 0.55, minCuts: 4, fallbackSegments: 320, maxStepRatio: 1.8, uniformGrid: 1,
  },
  balanced: {
    colorCount: 64, pixelSize: 0, maxIterations: 15, peakThreshold: 0.18,
    peakDistance: 3, searchWindowRatio: 0.45, minSearchWindow: 2,
    strengthThreshold: 0.4, minCuts: 6, fallbackSegments: 192, maxStepRatio: 1.6, uniformGrid: 1,
  },
  sprite: {
    colorCount: 16, pixelSize: 0, maxIterations: 15, peakThreshold: 0.16,
    peakDistance: 2, searchWindowRatio: 0.3, minSearchWindow: 1,
    strengthThreshold: 0.4, minCuts: 4, fallbackSegments: 64, maxStepRatio: 1.5, uniformGrid: 1,
  },
};

const PRESET_TARGET_CELLS = { scene: 320, balanced: 192, sprite: 64 };

const SETTING_IDS = Object.keys(PRESETS.auto);
const ADVANCED_IDS = SETTING_IDS.filter((id) => !["colorCount", "pixelSize"].includes(id));
const ADVANCED_LIMITS = {
  maxIterations: [1, 50, 15, true], peakThreshold: [0.01, 1, 0.2, false],
  peakDistance: [1, 64, 4, true], searchWindowRatio: [0.05, 1, 0.35, false],
  minSearchWindow: [0.5, 32, 2, false], strengthThreshold: [0.05, 2, 0.5, false],
  minCuts: [2, 64, 4, true], fallbackSegments: [2, 512, 64, true],
  maxStepRatio: [1, 10, 1.8, false], uniformGrid: [0, 1, 1, true],
};

const BUILTIN_PALETTES = {
  mono: ["101114", "f2f2ef"],
  gameboy: ["0f380f", "306230", "8bac0f", "9bbc0f"],
  warm: ["2b1b24", "7a2838", "c44b3f", "f28f3b", "f5d76e", "6f8f3d", "3d5a47", "f4ead5"],
  cool: ["111827", "1e3a5f", "256d85", "2ca6a4", "70c1b3", "a9def9", "d7e3fc", "f5f7ff"],
};

let selectedFile = null;
let inputUrl = null;
let outputUrl = null;
let paletteColors = [];
let paletteMode = "auto";
let requestId = 0;
let inputWidth = 0;
let inputHeight = 0;
let nativeOutputBlob = null;
let nativeOutputWidth = 0;
let nativeOutputHeight = 0;
let recommendedPresetKey = null;

const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
const pending = new Map();

worker.addEventListener("message", ({ data }) => {
  const callbacks = pending.get(data.id);
  if (!callbacks) return;
  pending.delete(data.id);
  data.ok ? callbacks.resolve(data.output) : callbacks.reject(new Error(data.error));
});

worker.addEventListener("error", (event) => {
  for (const { reject } of pending.values()) reject(new Error(event.message));
  pending.clear();
});

function processInWorker(input, options) {
  const id = ++requestId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, input, ...options }, [input]);
  });
}

function setStatus(message, tone = "") {
  $("status").textContent = message;
  $("status").dataset.tone = tone;
}

function clamp(value, min, max, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, Math.round(number))) : fallback;
}

function clampFloat(value, min, max, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
}

function saveSettings() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({
    ...Object.fromEntries(SETTING_IDS.map((id) => [id, $(id).value])),
    outputScale: $("outputScale").value,
    paletteMode,
    paletteHex: paletteColors.join(","),
  }));
}

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    for (const id of SETTING_IDS) {
      if (saved[id] !== undefined) $(id).value = saved[id];
    }
    if (["fit", "1", "2", "4", "8", "16"].includes(saved.outputScale)) {
      $("outputScale").value = saved.outputScale;
    }
    if (["auto", "custom"].includes(saved.paletteMode)) paletteMode = saved.paletteMode;
    if (saved.paletteHex) paletteColors = normalizePalette(saved.paletteHex).split(",");
  } catch {
    localStorage.removeItem(STORAGE_KEY);
  }
  syncControls();
  setPaletteMode(paletteMode, false);
  renderPalette();
}

function syncControls() {
  const colors = clamp($("colorCount").value, 0, 256, 16);
  const pixels = clamp($("pixelSize").value, 0, 2048, 0);
  $("colorCount").value = colors;
  $("colorRange").value = colors;
  $("pixelSize").value = pixels;
  $("pixelRange").value = Math.min(64, pixels);
  $("colorOutput").textContent = colors === 0 ? "원본 유지" : `${colors}색`;
  $("pixelOutput").textContent = pixels === 0 ? "자동" : `${pixels}px`;
  for (const id of ADVANCED_IDS) {
    const [min, max, fallback, integer] = ADVANCED_LIMITS[id];
    $(id).value = integer ? clamp($(id).value, min, max, fallback) : clampFloat($(id).value, min, max, fallback);
  }
  updateActivePreset();
  updateResolutionHint();
}

function updateActivePreset() {
  document.querySelectorAll("[data-preset]").forEach((button) => {
    const preset = resolvedPreset(button.dataset.preset);
    const matches = preset && SETTING_IDS.every((id) => Math.abs(Number($(id).value) - preset[id]) < 0.0001);
    button.dataset.active = String(matches);
  });
}

function applyPreset(preset) {
  for (const [id, value] of Object.entries(preset)) $(id).value = value;
  syncControls();
}

function resolvedPreset(key) {
  const preset = { ...PRESETS[key] };
  const targetCells = PRESET_TARGET_CELLS[key];
  if (targetCells) {
    if (!inputWidth || !inputHeight) return null;
    preset.pixelSize = Math.max(1, Math.round(Math.min(inputWidth, inputHeight) / targetCells));
  }
  return preset;
}

function recommendPreset(bitmap) {
  const scale = Math.min(1, 96 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const colors = new Set();
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    colors.add(`${pixels[i] >> 3},${pixels[i + 1] >> 3},${pixels[i + 2] >> 3}`);
    if (colors.size > 384) return "scene";
  }
  return "auto";
}

function updatePresetRecommendation() {
  document.querySelectorAll("[data-preset]").forEach((button) => {
    button.dataset.recommended = String(button.dataset.preset === recommendedPresetKey);
  });
}

function normalizePalette(value) {
  if (!value.trim()) return "";
  const colors = value.split(/[\s,]+/).filter(Boolean).map((color) => color.replace(/^#/, "").toLowerCase());
  if (colors.length > 256 || colors.some((color) => !/^[0-9a-f]{6}$/.test(color))) {
    throw new Error("팔레트는 쉼표로 구분한 6자리 HEX 색상이어야 합니다.");
  }
  return [...new Set(colors)].join(",");
}

function setPaletteMode(mode, persist = true) {
  paletteMode = mode === "custom" ? "custom" : "auto";
  $("customPalette").hidden = paletteMode !== "custom";
  document.querySelectorAll("[data-palette-mode]").forEach((button) => {
    button.dataset.active = String(button.dataset.paletteMode === paletteMode);
  });
  if (persist) saveSettings();
}

function setPalette(colors, message = "") {
  paletteColors = [...new Set(colors.map((color) => color.replace(/^#/, "").toLowerCase()))].slice(0, 256);
  $("paletteHex").value = paletteColors.join(", ");
  renderPalette();
  saveSettings();
  if (message) setStatus(message, "success");
}

function renderPalette() {
  const target = $("palettePreview");
  target.replaceChildren(...paletteColors.map((color, index) => {
    const swatch = document.createElement("button");
    swatch.type = "button";
    swatch.style.backgroundColor = `#${color}`;
    swatch.title = `#${color} 제거`;
    swatch.setAttribute("aria-label", `#${color} 색상 제거`);
    swatch.addEventListener("click", () => {
      paletteColors.splice(index, 1);
      $("paletteHex").value = paletteColors.join(", ");
      renderPalette();
      saveSettings();
    });
    return swatch;
  }));
  $("paletteMeta").textContent = paletteColors.length ? `${paletteColors.length}색 팔레트` : "색상을 선택해주세요";
}

function requestedOutputScale() {
  if (!nativeOutputWidth || !nativeOutputHeight) return { scale: 1, capped: false };
  const maxScale = Math.max(1, Math.floor(Math.min(
    MAX_OUTPUT_DIMENSION / nativeOutputWidth,
    MAX_OUTPUT_DIMENSION / nativeOutputHeight,
  )));
  const selected = $("outputScale").value;
  const requested = selected === "fit"
    ? Math.max(1, Math.round(Math.min(inputWidth / nativeOutputWidth, inputHeight / nativeOutputHeight)))
    : Number(selected);
  return { scale: Math.min(requested, maxScale), capped: requested > maxScale };
}

function updateResolutionHint() {
  if (nativeOutputWidth && nativeOutputHeight) {
    const { scale, capped } = requestedOutputScale();
    const savedWidth = nativeOutputWidth * scale;
    const savedHeight = nativeOutputHeight * scale;
    $("resolutionState").textContent = `${savedWidth}×${savedHeight}`;
    $("resolutionHint").textContent = `감지된 도트 ${nativeOutputWidth}×${nativeOutputHeight} → 저장 ${savedWidth}×${savedHeight} · ${scale}배${capped ? " (최대 크기 제한 적용)" : ""}`;
    return;
  }
  if (!inputWidth || !inputHeight) {
    $("resolutionState").textContent = "자동 감지 후 확정";
    $("resolutionHint").textContent = "이미지를 선택하면 예상 결과 크기를 안내합니다.";
    return;
  }
  const pixelSize = clamp($("pixelSize").value, 0, 2048, 0);
  if (pixelSize === 0) {
    $("resolutionState").textContent = "자동 감지 후 확정";
    $("resolutionHint").textContent = `입력 ${inputWidth}×${inputHeight} · 도트 해상도는 실행 중 자동 감지되며, 저장 크기는 선택한 방식으로 결정됩니다.`;
    return;
  }
  const estimatedWidth = Math.max(1, Math.round(inputWidth / pixelSize));
  const estimatedHeight = Math.max(1, Math.round(inputHeight / pixelSize));
  $("resolutionState").textContent = `약 ${estimatedWidth}×${estimatedHeight}`;
  $("resolutionHint").textContent = `입력 ${inputWidth}×${inputHeight} ÷ ${pixelSize}px → 예상 도트 약 ${estimatedWidth}×${estimatedHeight} · 실제 결과는 격자 보정에 따라 달라질 수 있습니다.`;
}

function clearOutput() {
  nativeOutputBlob = null;
  nativeOutputWidth = 0;
  nativeOutputHeight = 0;
  if (outputUrl) URL.revokeObjectURL(outputUrl);
  outputUrl = null;
  $("outputImage").removeAttribute("src");
  $("outputImage").hidden = true;
  $("outputPrompt").hidden = false;
  $("downloadButton").hidden = true;
  $("outputMeta").textContent = "아직 생성되지 않음";
  updateResolutionHint();
}

function canvasToBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("저장용 PNG를 만들지 못했습니다.")), "image/png");
  });
}

async function updateOutputAsset() {
  if (!nativeOutputBlob) return;
  const { scale, capped } = requestedOutputScale();
  let savedBlob = nativeOutputBlob;
  if (scale > 1) {
    const bitmap = await createImageBitmap(nativeOutputBlob);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = nativeOutputWidth * scale;
      canvas.height = nativeOutputHeight * scale;
      const context = canvas.getContext("2d");
      context.imageSmoothingEnabled = false;
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      savedBlob = await canvasToBlob(canvas);
    } finally {
      bitmap.close();
    }
  }
  if (outputUrl) URL.revokeObjectURL(outputUrl);
  outputUrl = URL.createObjectURL(savedBlob);
  $("outputImage").src = outputUrl;
  $("outputImage").hidden = false;
  $("outputPrompt").hidden = true;
  $("downloadButton").href = outputUrl;
  $("downloadButton").hidden = false;
  $("outputMeta").textContent = `${nativeOutputWidth * scale}×${nativeOutputHeight * scale} · PNG`;
  updateResolutionHint();
  if (capped) setStatus(`최대 ${MAX_OUTPUT_DIMENSION}px 제한에 맞춰 ${scale}배로 저장합니다.`, "success");
}

async function useFile(file) {
  if (!file || !["image/png", "image/jpeg"].includes(file.type)) {
    setStatus("PNG 또는 JPG 이미지를 선택해주세요.", "error");
    return;
  }
  if (file.size > MAX_BYTES) {
    setStatus("이미지 크기는 20MB 이하여야 합니다.", "error");
    return;
  }

  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
    if (bitmap.width * bitmap.height > MAX_PIXELS) throw new Error("이미지 해상도는 최대 4096×4096입니다.");
    selectedFile = file;
    inputWidth = bitmap.width;
    inputHeight = bitmap.height;
    recommendedPresetKey = recommendPreset(bitmap);
    updatePresetRecommendation();
    clearOutput();
    syncControls();
    if (inputUrl) URL.revokeObjectURL(inputUrl);
    inputUrl = URL.createObjectURL(file);
    $("inputImage").src = inputUrl;
    $("inputImage").hidden = false;
    $("dropPrompt").hidden = true;
    $("dropzone").dataset.hasFile = "true";
    $("inputMeta").textContent = `${file.name} · ${bitmap.width}×${bitmap.height}`;
    $("runButton").disabled = false;
    const recommendedButton = document.querySelector(`[data-preset="${recommendedPresetKey}"] strong`);
    setStatus(`이미지가 준비되었습니다. 추천 빠른 설정: ${recommendedButton?.textContent || "자동 복원"}`, "success");
  } catch (error) {
    setStatus(error.message || "이미지를 읽지 못했습니다.", "error");
  } finally {
    bitmap?.close();
  }
}

function paletteFromBitmap(bitmap, limit) {
  const scale = Math.min(1, 160 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const buckets = new Map();

  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    const key = `${pixels[i] >> 5},${pixels[i + 1] >> 5},${pixels[i + 2] >> 5}`;
    const bucket = buckets.get(key) || { count: 0, r: 0, g: 0, b: 0 };
    bucket.count += 1;
    bucket.r += pixels[i];
    bucket.g += pixels[i + 1];
    bucket.b += pixels[i + 2];
    buckets.set(key, bucket);
  }

  return [...buckets.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, limit)
    .map((bucket) => [bucket.r, bucket.g, bucket.b]
      .map((total) => Math.round(total / bucket.count).toString(16).padStart(2, "0"))
      .join(""));
}

async function extractPalette(file, limit) {
  if (!file) throw new Error("먼저 이미지를 선택해주세요.");
  const bitmap = await createImageBitmap(file);
  try {
    const colors = paletteFromBitmap(bitmap, limit);
    if (!colors.length) throw new Error("이미지에서 색상을 찾지 못했습니다.");
    return colors;
  } finally {
    bitmap.close();
  }
}

async function run() {
  if (!selectedFile) return;
  $("runButton").disabled = true;
  $("app").dataset.busy = "true";
  setStatus("도트 크기와 색상을 분석하고 있습니다…");
  try {
    if (paletteMode === "custom" && paletteColors.length < 2) {
      throw new Error("사용자 팔레트에는 색상이 2개 이상 필요합니다.");
    }
    const input = await selectedFile.arrayBuffer();
    const started = performance.now();
    const colorCount = clamp($("colorCount").value, 0, 256, 16);
    const pixelSize = clamp($("pixelSize").value, 0, 2048, 0);
    const result = await processInWorker(input, {
      colorCount,
      pixelSize: pixelSize || null,
      palette: paletteMode === "custom" ? paletteColors.join(",") : null,
      advanced: {
        maxIterations: clamp($("maxIterations").value, 1, 50, 15),
        peakThreshold: clampFloat($("peakThreshold").value, 0.01, 1, 0.2),
        peakDistance: clamp($("peakDistance").value, 1, 64, 4),
        searchWindowRatio: clampFloat($("searchWindowRatio").value, 0.05, 1, 0.35),
        minSearchWindow: clampFloat($("minSearchWindow").value, 0.5, 32, 2),
        strengthThreshold: clampFloat($("strengthThreshold").value, 0.05, 2, 0.5),
        minCuts: clamp($("minCuts").value, 2, 64, 4),
        fallbackSegments: clamp($("fallbackSegments").value, 2, 512, 64),
        maxStepRatio: clampFloat($("maxStepRatio").value, 1, 10, 1.8),
        uniformGrid: clamp($("uniformGrid").value, 0, 1, 1),
      },
    });
    nativeOutputBlob = new Blob([result], { type: "image/png" });
    const nativeBitmap = await createImageBitmap(nativeOutputBlob);
    nativeOutputWidth = nativeBitmap.width;
    nativeOutputHeight = nativeBitmap.height;
    nativeBitmap.close();
    await updateOutputAsset();
    const { scale } = requestedOutputScale();
    setStatus(`보정 완료 · 도트 ${nativeOutputWidth}×${nativeOutputHeight} · 저장 ${scale}배 · ${((performance.now() - started) / 1000).toFixed(2)}초`, "success");
    saveSettings();
  } catch (error) {
    setStatus(`처리 실패: ${error.message}`, "error");
  } finally {
    $("runButton").disabled = false;
    $("app").dataset.busy = "false";
  }
}

const dropzone = $("dropzone");
dropzone.addEventListener("click", () => $("imageInput").click());
dropzone.addEventListener("keydown", (event) => {
  if (["Enter", " "].includes(event.key)) {
    event.preventDefault();
    $("imageInput").click();
  }
});
$("imageInput").addEventListener("change", (event) => useFile(event.target.files[0]));
for (const name of ["dragenter", "dragover"]) {
  dropzone.addEventListener(name, (event) => { event.preventDefault(); dropzone.dataset.drag = "true"; });
}
for (const name of ["dragleave", "drop"]) {
  dropzone.addEventListener(name, (event) => { event.preventDefault(); dropzone.dataset.drag = "false"; });
}
dropzone.addEventListener("drop", (event) => useFile(event.dataTransfer.files[0]));
document.addEventListener("paste", (event) => {
  const item = [...event.clipboardData.items].find((candidate) => candidate.type.startsWith("image/"));
  if (item) useFile(item.getAsFile());
});

$("colorRange").addEventListener("input", () => { $("colorCount").value = $("colorRange").value; syncControls(); saveSettings(); });
$("pixelRange").addEventListener("input", () => { $("pixelSize").value = $("pixelRange").value; syncControls(); saveSettings(); });
for (const id of ["colorCount", "pixelSize"]) {
  $(id).addEventListener("input", () => { syncControls(); saveSettings(); });
}
$("outputScale").addEventListener("change", async () => {
  saveSettings();
  if (nativeOutputBlob) {
    try {
      await updateOutputAsset();
      const { scale } = requestedOutputScale();
      setStatus(`저장 해상도를 ${nativeOutputWidth * scale}×${nativeOutputHeight * scale} · ${scale}배로 변경했습니다.`, "success");
    } catch (error) {
      setStatus(error.message, "error");
    }
  } else {
    updateResolutionHint();
  }
});
for (const id of ADVANCED_IDS) {
  $(id).addEventListener("input", () => { syncControls(); saveSettings(); });
}

document.querySelectorAll("[data-preset]").forEach((button) => {
  button.addEventListener("click", () => {
    const preset = resolvedPreset(button.dataset.preset);
    if (!preset) {
      setStatus("이 빠른 설정은 이미지 크기에 맞춰 계산됩니다. 먼저 이미지를 선택해주세요.", "error");
      return;
    }
    applyPreset(preset);
    saveSettings();
    setStatus(`${button.querySelector("strong").textContent} 설정을 적용했습니다. 색상과 격자 감지 값이 함께 변경되었습니다.`, "success");
  });
});

document.querySelectorAll("[data-palette-mode]").forEach((button) => {
  button.addEventListener("click", () => setPaletteMode(button.dataset.paletteMode));
});

document.querySelectorAll("[data-builtin-palette]").forEach((button) => {
  button.addEventListener("click", () => setPalette(BUILTIN_PALETTES[button.dataset.builtinPalette], `${button.textContent} 팔레트를 적용했습니다.`));
});

$("addColor").addEventListener("click", () => {
  const color = $("colorPicker").value.replace("#", "");
  setPalette([...paletteColors, color], `#${color} 색상을 추가했습니다.`);
});

$("extractPalette").addEventListener("click", async () => {
  try {
    const selectedCount = clamp($("colorCount").value, 0, 256, 16);
    const limit = Math.min(32, selectedCount || 32);
    setPalette(await extractPalette(selectedFile, limit), `입력 이미지에서 주요 ${limit}색을 추출했습니다.`);
  } catch (error) {
    setStatus(error.message, "error");
  }
});

$("paletteButton").addEventListener("click", () => $("paletteInput").click());
$("paletteInput").addEventListener("change", async (event) => {
  try {
    setPalette(await extractPalette(event.target.files[0], 64), "팔레트 PNG에서 색상을 가져왔습니다.");
  } catch (error) {
    setStatus(error.message, "error");
  }
});

$("paletteHex").addEventListener("change", () => {
  try {
    const value = normalizePalette($("paletteHex").value);
    setPalette(value ? value.split(",") : []);
  } catch (error) {
    setStatus(error.message, "error");
  }
});

$("clearPalette").addEventListener("click", () => {
  setPalette([]);
  setStatus("사용자 팔레트를 비웠습니다.");
});

$("resetAll").addEventListener("click", () => {
  applyPreset(PRESETS.auto);
  $("outputScale").value = "fit";
  paletteColors = [];
  $("paletteHex").value = "";
  setPaletteMode("auto", false);
  renderPalette();
  saveSettings();
  setStatus("설정을 초기 상태로 되돌렸습니다.");
  updateOutputAsset().catch((error) => setStatus(error.message, "error"));
});

$("runButton").addEventListener("click", run);

loadSettings();
