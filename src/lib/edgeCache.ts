// Кеш даних у Cache API Cloudflare (безкоштовно, без ліміту записів, як у KV).
// Потрібен для сторінок товарів і серій: роботи (Google, ChatGPT) обходять тисячі сторінок,
// і без кешу кожен показ — кілька запитів до Supabase (egress Free-плану).
// Якщо Cache API недоступний (локальна розробка) — просто виконуємо запит.

type EdgeCache = { match(k: Request): Promise<Response | undefined>; put(k: Request, r: Response): Promise<void> };
const ORIGIN = "https://edge-cache.svitloplaza.internal/";

export async function edgeJson<T>(key: string, ttlSec: number, fn: () => Promise<T>): Promise<T> {
  const cache = (globalThis as unknown as { caches?: { default?: EdgeCache } }).caches?.default;
  if (!cache) return fn();
  const req = new Request(ORIGIN + encodeURIComponent(key));
  try {
    const hit = await cache.match(req);
    if (hit) return (await hit.json()) as T;
  } catch { /* кеш недоступний — ідемо в базу */ }
  const data = await fn();
  if (data != null) {
    try {
      await cache.put(req, new Response(JSON.stringify(data), {
        headers: { "content-type": "application/json", "cache-control": `public, max-age=${ttlSec}` },
      }));
    } catch { /* не критично */ }
  }
  return data;
}
