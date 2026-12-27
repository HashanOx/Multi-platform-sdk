/**
 * Tiny bounded-map helpers used for per-chat caches. `get` refreshes recency and
 * `set` evicts the oldest entry so long-running bots cannot grow without bound.
 */
export function boundedGet<K, V>(map: Map<K, V>, key: K): V | undefined {
  if (!map.has(key)) return undefined;
  const value = map.get(key) as V;
  map.delete(key);
  map.set(key, value);
  return value;
}

export function boundedSet<K, V>(map: Map<K, V>, key: K, value: V, maxEntries = 1000): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  const limit = Math.max(1, Math.floor(Number(maxEntries) || 1000));
  while (map.size > limit) {
    const oldest = map.keys().next().value as K | undefined;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

export function boundedHas<K, V>(map: Map<K, V>, key: K): boolean {
  return map.has(key);
}
