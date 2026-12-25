import { loadDetailImage } from "./images";
import { smallTextureBudget } from "./device";
import * as THREE from "three";

type Photo = THREE.IUniform<THREE.Texture | null>;

/** Upgrade visible imagery without retaining every large image visited on the timeline. */
export function createTerrainTexturePool(anisotropy: number, invalidate: () => void, compact: boolean) {
  // Reserve each full mip chain, even during download. On very small
  // devices spend the single slot on the closest image under the camera.
  const slots = smallTextureBudget ? 1 : 3;
  const size = compact ? 2048 : 4096;
  const slotBytes = size * size * 4 * 4 / 3;
  const directory = compact ? "textures/mobile/detail/" : "textures/";
  const images = new Map<string, { uniform: Photo; preview: THREE.Texture | null }>();
  const resident = new Map<string, THREE.Texture>();
  const failed = new Set<string>();
  let wanted: string[] = [];
  let enabled = true;
  let loading: string | undefined;
  let request: AbortController | undefined;
  let peakBytes = 0;
  let evictions = 0;

  const release = (texture: THREE.Texture) => {
    texture.dispose();
    if (typeof ImageBitmap !== "undefined" && texture.image instanceof ImageBitmap) texture.image.close();
    texture.image = null;
  };
  const trim = () => {
    for (const [name, texture] of resident) {
      if (wanted.includes(name)) continue;
      images.get(name)!.uniform.value = images.get(name)!.preview;
      release(texture);
      resident.delete(name);
      evictions++;
    }
  };
  const drain = async () => {
    while (true) {
      const name = wanted.find(name => images.has(name) && !resident.has(name) && !failed.has(name));
      if (!name) return;
      loading = name;
      request = new AbortController();
      peakBytes = Math.max(peakBytes, (resident.size + 1) * slotBytes);
      let texture: THREE.Texture | undefined;
      try {
        // The native 15 cm images are 2048 px on both device classes.
        const path = name.startsWith("near/") ? "textures/" : directory;
        texture = await loadDetailImage(path + name, request.signal);
        // Reject accidental oversized exports before they can reach the GPU.
        const imageSize = texture.image as HTMLImageElement | ImageBitmap;
        if (imageSize.width > size || imageSize.height > size) throw new Error("Oversized terrain image");
        if (request.signal.aborted || !wanted.includes(name)) { release(texture); continue; }
        texture.anisotropy = Math.min(anisotropy, 8);
        texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
        resident.set(name, texture);
        const image = images.get(name)!;
        image.uniform.value = texture;
        // Keep the small source image for recovery, but free its old GPU allocation.
        image.preview?.dispose();
        invalidate();
      } catch {
        if (texture) release(texture);
        if (!request.signal.aborted) failed.add(name);
        // The correctly dated preview remains usable when an upgrade cannot load.
      } finally { loading = undefined; request = undefined; }
    }
  };

  return {
    register(name: string, uniform: Photo) {
      images.set(name, { uniform, preview: uniform.value });
    },
    select(names: string[]) {
      const next = enabled ? [...new Set(names)].filter(name => images.has(name)).slice(0, slots) : [];
      if (next.join() === wanted.join()) return;
      wanted = next;
      trim();
      if (loading && !wanted.includes(loading)) request?.abort();
      if (!loading) void drain();
    },
    setEnabled(on: boolean) {
      enabled = on;
      if (!on) { wanted = []; request?.abort(); trim(); }
      invalidate();
    },
    stats() {
      return { budgetBytes: slots * slotBytes, reservedBytes: (resident.size + Number(!!loading)) * slotBytes,
        peakBytes, evictions, loading: loading ?? null, enabled,
        resident: [...resident].map(([name, texture]) => {
          const image = texture.image as HTMLImageElement | ImageBitmap;
          return { name, width: image.width, height: image.height };
        }) };
    },
  };
}
