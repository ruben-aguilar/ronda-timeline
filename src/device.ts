// Choose the initial budget before any textures or render buffers are allocated.
const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
export let constrainedDevice = matchMedia("(pointer: coarse)").matches
  || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
  || (memory !== undefined && memory <= 4);

export let initialQuality = constrainedDevice ? 1 : 2;
export let smallTextureBudget = memory !== undefined && memory <= 2;

// A webview or a desktop GPU can expose the WebGL 2 minimum even with a
// mouse and no memory hint. Select the small assets before any loader runs.
export function applyGraphicsLimits(maxSide: number) {
  if (maxSide >= 4096) return;
  constrainedDevice = smallTextureBudget = true;
  initialQuality = 1;
}

/** Limit the total work as well as density. A portrait phone and a large tablet
 * may both report DPR 3, but cannot afford the same number of pixels per point. */
export function screenRatio(level: number, width: number, height: number, maxSide: number) {
  const density = constrainedDevice ? [1, 2, 2.5] : [1, 1.5, 2];
  // A phone-sized ceiling would leave a 13-inch tablet barely above 1×.
  // Use the short side so rotating a phone never switches to tablet costs.
  const tablet = constrainedDevice && Math.min(width, height) >= 700 && (memory === undefined || memory > 4);
  const pixels = smallTextureBudget ? [750_000, 1_000_000, 1_750_000]
    : tablet ? [1_400_000, 3_600_000, 5_600_000]
    : constrainedDevice ? [1_000_000, 1_750_000, 2_600_000]
    : [2_100_000, 3_000_000, 8_294_400];
  // Supersample fine edges on standard desktop monitors when there is room.
  const scale = Math.max(!constrainedDevice && level === 2 ? 1.25 : 1, window.devicePixelRatio);
  return Math.min(scale, density[level], Math.sqrt(pixels[level] / (width * height)), maxSide / Math.max(width, height));
}

/** Use sustained frame cadence. A single long asset upload or a stable 30 Hz
 * power-saving mode should not permanently reduce image quality. */
export function createQualityMonitor() {
  let samples = 0, missed = 0, fast = 0, goodWindows = 0;
  const reset = () => { samples = missed = fast = goodWindows = 0; };
  return {
    reset,
    sample(elapsed: number, level: number) {
      if (elapsed < 1) return level;
      samples++;
      if (elapsed > 38) missed++;
      if (elapsed < 21) fast++;
      if (samples < 72) return level;
      goodWindows = fast >= 64 ? goodWindows + 1 : 0;
      const next = missed >= 18 ? Math.max(0, level - 1)
        : goodWindows >= 3 ? Math.min(initialQuality, level + 1) : level;
      samples = missed = fast = 0;
      if (next !== level) reset();
      return next;
    },
  };
}
