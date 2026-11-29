/**
 * Per-screen "busy" lease shared by every tab of the same browser, so two tabs
 * of one paired screen never play at once. Stored in localStorage with expiry.
 */
export interface KV {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

export const leaseKey = (screenId: string) => `ichiban.music.busy.${screenId}`;

export function tryAcquire(
  kv: KV,
  key: string,
  owner: string,
  nowMs: number,
  ttlMs: number,
): boolean {
  try {
    const cur = JSON.parse(kv.getItem(key) ?? "null") as { owner: string; until: number } | null;
    if (cur && cur.owner !== owner && cur.until > nowMs) return false;
    kv.setItem(key, JSON.stringify({ owner, until: nowMs + ttlMs }));
    const check = JSON.parse(kv.getItem(key) ?? "null") as { owner: string } | null;
    return check?.owner === owner;
  } catch {
    return true;
  }
}

export function release(kv: KV, key: string, owner: string): void {
  try {
    const cur = JSON.parse(kv.getItem(key) ?? "null") as { owner: string } | null;
    if (cur?.owner === owner) kv.removeItem(key);
  } catch {
    /* ignore */
  }
}
