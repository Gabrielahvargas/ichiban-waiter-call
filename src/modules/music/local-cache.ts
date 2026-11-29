/**
 * Show tracks downloaded onto the screen device (browser Cache Storage), so a
 * button press plays from local memory with no download. Falls back to an
 * in-memory copy when Cache Storage is unavailable.
 */
const CACHE = "show-music-v1";
const keyOf = (path: string) => `https://show-music.local/${encodeURIComponent(path)}`;
const memory = new Map<string, Blob>();
const urls = new Map<string, string>();

async function open(): Promise<Cache | null> {
  try {
    return typeof caches !== "undefined" ? await caches.open(CACHE) : null;
  } catch {
    return null;
  }
}

export async function saveTrack(path: string, blob: Blob): Promise<void> {
  memory.set(path, blob);
  const c = await open();
  await c?.put(keyOf(path), new Response(blob, { headers: { "Content-Type": "audio/mpeg" } }));
}

export async function hasTrack(path: string): Promise<boolean> {
  if (memory.has(path)) return true;
  const c = await open();
  return Boolean(await c?.match(keyOf(path)));
}

/** Local blob URL for a downloaded track, or null when it is not on this device. */
export async function localTrackUrl(path: string): Promise<string | null> {
  const known = urls.get(path);
  if (known) return known;
  let blob = memory.get(path) ?? null;
  if (!blob) {
    const c = await open();
    const r = await c?.match(keyOf(path));
    blob = r ? await r.blob() : null;
  }
  if (!blob) return null;
  memory.set(path, blob);
  const url = URL.createObjectURL(blob);
  urls.set(path, url);
  return url;
}

/** Remove downloaded tracks no rule uses any more. */
export async function pruneTracks(keep: string[]): Promise<void> {
  const k = new Set(keep.map(keyOf));
  for (const p of [...memory.keys()]) if (!k.has(keyOf(p))) memory.delete(p);
  const c = await open();
  for (const req of (await c?.keys()) ?? []) if (!k.has(req.url)) await c?.delete(req);
}
