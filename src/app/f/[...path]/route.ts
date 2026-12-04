import { getCloudflareContext } from "@opennextjs/cloudflare";
import { SB_PUBLIC } from "@/lib/img";

// Проксі фото Supabase Storage на власному домені (без x-robots-tag Supabase).
// Порядок: кеш Cloudflare (Cache API) → копія в R2 (трафік R2 безкоштовний) → лише вперше Supabase Storage,
// після чого файл зберігається в R2 (префікс sb/), і Supabase цей файл більше не віддає (економія egress Free-плану).
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ path: string[] }> };
type R2Obj = { body: ReadableStream; httpMetadata?: { contentType?: string } };
type R2 = { get(k: string): Promise<R2Obj | null>; put(k: string, v: ArrayBuffer, o?: unknown): Promise<unknown> };

const HEADERS = { "cache-control": "public, max-age=31536000, immutable", "access-control-allow-origin": "*" };

async function cfEnv(): Promise<{ bucket: R2 | null; waitUntil: (p: Promise<unknown>) => void }> {
  try {
    const { env, ctx } = await getCloudflareContext({ async: true });
    return {
      bucket: ((env as unknown as Record<string, unknown>).FEED_IMG as R2) ?? null,
      waitUntil: (p) => ctx.waitUntil(p.catch(() => {})),
    };
  } catch { return { bucket: null, waitUntil: (p) => { p.catch(() => {}); } }; }
}

export async function GET(req: Request, { params }: Ctx) {
  const { path } = await params;
  if (!path?.length || path.some((s) => !s || s === ".." || s === ".")) return new Response("Not found", { status: 404 });
  const rel = path.map(encodeURIComponent).join("/");
  const cache = (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;
  const key = new Request(new URL(req.url).origin + "/f/" + rel);
  if (cache) { const hit = await cache.match(key); if (hit) return hit; }

  const { bucket, waitUntil } = await cfEnv();
  const r2key = "sb/" + path.join("/");
  let res: Response | null = null;

  if (bucket) {
    try {
      const o = await bucket.get(r2key);
      if (o) res = new Response(o.body, { headers: { "content-type": o.httpMetadata?.contentType || "image/webp", ...HEADERS } });
    } catch { /* R2 недоступний — беремо з Supabase */ }
  }

  if (!res) {
    const r = await fetch(SB_PUBLIC + rel);
    if (!r.ok) return new Response("Not found", { status: 404, headers: { "cache-control": "public, max-age=300" } });
    const type = r.headers.get("content-type") || "image/webp";
    const buf = await r.arrayBuffer();
    if (bucket) waitUntil(bucket.put(r2key, buf, { httpMetadata: { contentType: type } }));
    res = new Response(buf, { headers: { "content-type": type, ...HEADERS } });
  }

  if (cache) waitUntil(cache.put(key, res.clone()));
  return res;
}
