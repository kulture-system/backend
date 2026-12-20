/**
 * A small in-process cache for values that are read on nearly every request
 * and change rarely (who the caller is, the business timezone). Each lookup
 * it saves is one round trip to the database.
 *
 * Entries expire on their own after `ttlMs`; code that changes the underlying
 * value calls `forget` so this process sees the change at once. The store
 * hangs off `globalThis` because Next.js may load a module more than once.
 */
type Entry = { at: number; value: unknown };
const store: Map<string, Entry> = ((globalThis as unknown as { __appMemo?: Map<string, Entry> }).__appMemo ??= new Map());

export async function memo<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
    const hit = store.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.value as T;
    const value = await load();
    store.set(key, { at: Date.now(), value });
    return value;
}

export function remember(key: string, value: unknown): void {
    store.set(key, { at: Date.now(), value });
}

/** The value if it is still fresh, else undefined. */
export function recall<T>(key: string, ttlMs: number): T | undefined {
    const hit = store.get(key);
    return hit && Date.now() - hit.at < ttlMs ? (hit.value as T) : undefined;
}

/** Drop one key, or every key starting with `prefix`. */
export function forget(prefix: string): void {
    for (const key of [...store.keys()]) if (key === prefix || key.startsWith(prefix)) store.delete(key);
}
