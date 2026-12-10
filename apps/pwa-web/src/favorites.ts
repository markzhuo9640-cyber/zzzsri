/** Favorites persistence (storage-injected for testability). */
export interface KV {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}
const KEY = "fh-favorites";

export function loadFavorites(storage: KV): Set<string> {
  try {
    const raw = storage.getItem(KEY);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

export function saveFavorites(storage: KV, favs: Set<string>): void {
  storage.setItem(KEY, JSON.stringify([...favs]));
}

export function toggleFavorite(favs: Set<string>, id: string): Set<string> {
  const next = new Set(favs);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}