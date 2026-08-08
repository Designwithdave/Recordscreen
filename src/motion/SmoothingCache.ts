/** Generic bounded LRU cache used to memoize expensive post-process paths. */
export class SmoothingCache<K, V> {
  private readonly store = new Map<string, { key: K; value: V }>();
  private readonly capacity: number;
  private readonly hash: (key: K) => string;

  /**
   * @param capacity Maximum number of entries before the least-recently-used
   *   entry is evicted. Clamped to at least 1. Defaults to 32.
   * @param hash Optional key hasher. The default serializes the key with
   *   `JSON.stringify` and FNV-1a-hashes it; pass a custom function when keys
   *   are not trivially serializable.
   */
  constructor(capacity = 32, hash?: (key: K) => string) {
    this.capacity = Math.max(1, Math.floor(capacity));
    this.hash = hash ?? defaultKeyHash;
  }

  /** Number of entries currently held. */
  get size(): number {
    return this.store.size;
  }

  /** Maximum number of entries before eviction kicks in. */
  get limit(): number {
    return this.capacity;
  }

  /**
   * Look up a value by key. A successful hit marks the entry as
   * most-recently-used so it survives eviction longer.
   */
  get(key: K): V | undefined {
    const digest = this.hash(key);
    const entry = this.store.get(digest);
    if (!entry) return undefined;
    this.store.delete(digest);
    this.store.set(digest, entry);
    return entry.value;
  }

  /** Insert or replace a value, evicting the least-recently-used entry on overflow. */
  set(key: K, value: V): void {
    const digest = this.hash(key);
    const existing = this.store.get(digest);
    if (existing) {
      existing.value = value;
      this.store.delete(digest);
    } else if (this.store.size >= this.capacity) {
      const oldest = this.store.keys().next().value;
      if (oldest !== undefined) this.store.delete(oldest);
    }
    this.store.set(digest, { key, value });
  }

  /** Whether an entry exists for the given key. */
  has(key: K): boolean {
    return this.store.has(this.hash(key));
  }

  /** Remove a single entry, returning true if it existed. */
  delete(key: K): boolean {
    return this.store.delete(this.hash(key));
  }

  /** Drop every cached entry. */
  clear(): void {
    this.store.clear();
  }
}

/** FNV-1a 32-bit hash, rendered base-36, for stable string keys. */
function fnv1a(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

const defaultKeyHash = <K,>(key: K): string => fnv1a(JSON.stringify(key));
