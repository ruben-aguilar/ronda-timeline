/** Give input, rendering and downloads a turn during CPU-heavy geometry work. */
export function yieldToBrowser(): Promise<void> {
  const { scheduler } = window as Window & { scheduler?: { yield?: () => Promise<void> } };
  return scheduler?.yield?.() ?? new Promise(resolve => setTimeout(resolve, 0));
}

/** Pace optional geometry work across paints, even on browsers which run
 * scheduler continuations back to back before the next display refresh. */
export async function afterPaint() {
  await new Promise(requestAnimationFrame);
  await yieldToBrowser();
}
