import * as THREE from "three";

/** Decode WebP/JPEG before the render thread reaches texSubImage2D. With an
 * HTMLImageElement the browser can defer a full 4K decode to the first draw.
 * WebGL ignores UNPACK_FLIP_Y and colorspace flags on pre-decoded bitmaps. */
async function decode(url: string, signal?: AbortSignal): Promise<ImageBitmap | HTMLImageElement> {
  const options: ImageBitmapOptions = { imageOrientation: "flipY", premultiplyAlpha: "none", colorSpaceConversion: "none" };
  // On Chromium, creating the bitmap straight from the compressed response
  // avoids a synchronous copy of the decoded 4K image on the main thread.
  // WebKit can revoke a blob mid-decode on navigation, even when the API
  // exists. Give it the original URL so it owns cancellation and cleanup.
  const webkit = navigator.vendor === "Apple Computer, Inc.";
  if (!webkit && typeof createImageBitmap === "function") {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    const blob = await response.blob();
    try { return await createImageBitmap(blob, options); }
    catch { /* Some engines do not accept the bitmap options. */ }
  }
  if (signal?.aborted) throw new DOMException("Image request cancelled", "AbortError");
  const image = new Image();
  image.decoding = "async";
  image.src = url;
  const cancel = () => image.removeAttribute("src");
  signal?.addEventListener("abort", cancel, { once: true });
  try { await image.decode(); }
  finally { signal?.removeEventListener("abort", cancel); }
  if (webkit && typeof createImageBitmap === "function") {
    try { return await createImageBitmap(image, options); }
    catch { /* The decoded image is also a valid WebGL source. */ }
  }
  return image;
}

/** Optional imagery can leave the view halfway through a large download. */
export async function loadDetailImage(url: string, signal: AbortSignal) {
  const texture = new THREE.Texture(await decode(url, signal));
  texture.name = url;
  texture.needsUpdate = true;
  return texture;
}

export class SceneTextureLoader extends THREE.Loader<THREE.Texture> {
  load(url: string, onLoad?: (texture: THREE.Texture) => void, _onProgress?: (event: ProgressEvent) => void,
    onError?: (error: unknown) => void) {
    const texture = new THREE.Texture();
    texture.name = url;
    this.manager.itemStart(url);
    decode(url).then(image => {
      texture.image = image;
      texture.needsUpdate = true;
      onLoad?.(texture);
    }, error => {
      this.manager.itemError(url);
      onError?.(error);
    }).finally(() => this.manager.itemEnd(url));
    return texture;
  }
}

export const optionalImages = new SceneTextureLoader(new THREE.LoadingManager());

// A newly opened prehistoric view has no houses, paving or bridge. Keep a
// correctly tinted texel for fast jumps until the corresponding material is
// decoded. Clones share an image but Three versions each WebGL texture handle.
const pending = new Map<THREE.Texture["source"], { from: number; url: string; users: THREE.Texture[]; loading?: boolean }>();

export function datedTexture(url: string, from: number, rgb: number[]) {
  const pixel = new ImageData(new Uint8ClampedArray([...rgb, 255]), 1, 1);
  const texture = new THREE.Texture(pixel);
  texture.name = url;
  texture.needsUpdate = true;
  pending.set(texture.source, { from, url, users: [texture] });
  return texture;
}

export function cloneTexture(texture: THREE.Texture) {
  const copy = texture.clone();
  pending.get(texture.source)?.users.push(copy);
  return copy;
}

export function requestMaterials(year: number, invalidate: () => void) {
  for (const [source, entry] of pending) {
    if (year < entry.from || entry.loading) continue;
    entry.loading = true;
    // Materials created while the request is in flight share the same source.
    const { url, users } = entry;
    optionalImages.load(url, loaded => {
      pending.delete(source);
      source.data = loaded.image;
      for (const texture of users) {
        // A fast seek may have allocated the one-pixel fallback. A larger
        // immutable texture needs new storage before it can be uploaded.
        texture.dispose();
        texture.needsUpdate = true;
      }
      invalidate();
    }, undefined, () => {
      pending.delete(source);
      console.warn(`Using the base colour for ${url}`);
    });
  }
}
