import { getCloudflareContext } from "@opennextjs/cloudflare";

// Знімок каталогу в R2 (пише GitHub Actions: scripts/feed/catalog_snapshot.py, щогодини лише зміни).
// Сторінки товарів і серій беруть дані звідси, а не з Supabase (egress Free-плану).
// undefined = знімка немає або він застарів (> 6 год) → сайт іде в Supabase, як раніше.

type Obj = { text(): Promise<string> };
type R2 = { get(k: string): Promise<Obj | null> };
const PREFIX = "snap/v1/";
const MAX_AGE = 6 * 3600 * 1000;

async function bucket(): Promise<R2 | null> {
  try {
    const { env } = await getCloudflareContext({ async: true });
    return ((env as unknown as Record<string, unknown>).FEED_IMG as R2) ?? null;
  } catch { return null; }
}

let fresh: { t: number; p: Promise<boolean> } | null = null;
function isFresh(b: R2): Promise<boolean> {
  const now = Date.now();
  if (fresh && now - fresh.t < 10 * 60 * 1000) return fresh.p;
  const p = b.get(PREFIX + "ok.json")
    .then(async (o) => (o ? now - Date.parse(JSON.parse(await o.text()).t) < MAX_AGE : false))
    .catch(() => false);
  fresh = { t: now, p };
  return p;
}

export async function snapGet<T>(key: string): Promise<T | undefined> {
  const b = await bucket();
  if (!b) return undefined;
  try {
    if (!(await isFresh(b))) return undefined;
    const o = await b.get(PREFIX + key + ".json");
    return o ? (JSON.parse(await o.text()) as T) : undefined;
  } catch { return undefined; }
}
