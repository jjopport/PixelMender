import init, { mend_image } from "./pkg/pixelmender.js";

const wasmReady = init();

self.addEventListener("message", async (event) => {
  const { id, input, colorCount, pixelSize, palette, advanced } = event.data;
  try {
    await wasmReady;
    const output = mend_image(
      new Uint8Array(input),
      palette ? undefined : colorCount,
      pixelSize || undefined,
      palette || undefined,
      advanced.maxIterations,
      advanced.peakThreshold,
      advanced.peakDistance,
      advanced.searchWindowRatio,
      advanced.minSearchWindow,
      advanced.strengthThreshold,
      advanced.minCuts,
      advanced.fallbackSegments,
      advanced.maxStepRatio,
      Boolean(advanced.uniformGrid),
    );
    const transferable = output.slice().buffer;
    self.postMessage({ id, ok: true, output: transferable }, [transferable]);
  } catch (error) {
    self.postMessage({
      id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
});
