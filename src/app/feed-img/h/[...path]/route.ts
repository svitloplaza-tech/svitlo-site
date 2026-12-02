import { feedBucket } from "@/lib/feed/generate";

// Фото фіда з R2 на нашому домені: /feed-img/h/<sha>.jpg (ключ = хеш вмісту → без дублікатів; адреса незмінна).
// Кеш Cloudflare (Cache API) на рік — повторні запити не читають R2.
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ path: string[] }> };
type Obj = { body: ReadableStream; httpEtag?: string };

export async function GET(req: Request, { params }: Ctx) {
  const { path } = await params;
  const name = (path ?? []).join("/");
  if (!/^[a-f0-9]{40}\.jpg$/.test(name)) return new Response("Not found", { status: 404 });
  const cache = (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;
  const key = new Request(new URL(req.url).origin + "/feed-img/h/" + name);
  if (cache) { const hit = await cache.match(key); if (hit) return hit; }
  const b = (await feedBucket()) as unknown as { get(k: string): Promise<Obj | null> } | null;
  const o = b ? await b.get("h/" + name) : null;
  if (!o) return new Response("Not found", { status: 404, headers: { "cache-control": "public, max-age=300" } });
  const res = new Response(o.body, { headers: {
    "content-type": "image/jpeg", "cache-control": "public, max-age=31536000, immutable", ...(o.httpEtag ? { etag: o.httpEtag } : {}),
  } });
  if (cache) await cache.put(key, res.clone());
  return res;
}
