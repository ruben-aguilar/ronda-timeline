import { createCityLight } from "./city-light";
import { buildBlock, Part } from "./building-geometry";

// Build one block at a time so temporary polygon arrays can be reclaimed.
// Only the packed buffers cross back to the renderer.
self.onmessage = (event: MessageEvent<Part[][]>) => {
  const shade = createCityLight(event.data);
  const blocks = event.data.map(buildBlock);
  const transfer: ArrayBuffer[] = [];
  for (const block of blocks) {
    shade(block);
    for (const value of Object.values(block)) {
      if (ArrayBuffer.isView(value)) transfer.push(value.buffer);
    }
  }
  self.postMessage(blocks, { transfer });
};
