import { getCloudflareContext } from "@opennextjs/cloudflare";
import { db } from "@/lib/supabase";
import type { DSeries } from "@/lib/describe";
import { buildFeed, MODEL_COLS, stageSkus, toCsv, VARIANT_COLS, type ExtItem, type FModel, type FVariant } from "./openai";

// Генерація CSV для етапу. Дані позицій джерела (фото, свіжість наявності) — зі знімка в R2, який щодня пише GitHub Actions.
// R2-прив'язка FEED_IMG необов'язкова: без неї працює лише етап 1 (власні 30 позицій).

type R2Like = { get(key: string): Promise<{ text(): Promise<string> } | null>; put(key: string, v: string, o?: unknown): Promise<unknown> };
export async function feedBucket(): Promise<R2Like | null> {
  try {
    const { env } = await getCloudflareContext({ async: true });
    return ((env as unknown as Record<string, unknown>).FEED_IMG as R2Like) ?? null;
  } catch { return null; }
}

type State = { generated_at: string; items: Record<string, ExtItem>; stats?: Record<string, unknown> };
async function readJson<T>(b: R2Like | null, key: string): Promise<T | null> {
  if (!b) return null;
  try { const o = await b.get(key); return o ? (JSON.parse(await o.text()) as T) : null; } catch { return null; }
}

async function rowsOf<T>(table: string, cols: string, column: string, values: string[]): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < values.length; i += 200) {
    const { data, error } = await db.from(table).select(cols).eq("is_active", true).in(column, values.slice(i, i + 200));
    if (error) throw error;
    out.push(...((data ?? []) as T[]));
  }
  return out;
}

const MIN_SHARE = 0.8;      // рядків має бути ≥ 80 % від вибраних SKU (інакше — збій побудови)
const STATE_FRESH_H = 26;   // знімок джерела вважається свіжим
const DROP_GUARD = 0.5;     // різке падіння придатних позицій у СВІЖОМУ знімку (> 50 %) — підозра на збій джерела

export async function generateFeed(stage: number): Promise<{ csv: string; rows: number; selected: number }> {
  const bucket = stage > 1 ? await feedBucket() : null;
  const state = stage > 1 ? await readJson<State>(bucket, "state/feed-state.json") : null;
  const ext = state?.items ?? {};
  if (stage > 1 && state) {
    const fresh = (Date.now() - Date.parse(state.generated_at)) / 36e5 <= STATE_FRESH_H;
    const last = await readJson<{ eligible: number }>(bucket, `state/last-good-${stage}.json`);
    if (fresh && last && Object.keys(ext).length < last.eligible * DROP_GUARD)
      throw new Error(`openai-feed: придатних позицій ${Object.keys(ext).length} проти ${last.eligible} — фід не оновлюємо`);
    // застарілий знімок не блокує: позиції зі старою наявністю самі випадуть за правилом 48 год (і прийде сповіщення з моніторингу)
  }
  const prevGood = stage > 2 ? await readJson<{ skus?: string[] }>(bucket, `state/last-good-${stage}.json`) : null;
  const skus = stageSkus(stage, ext, prevGood?.skus ?? []);
  const picked = await rowsOf<FVariant>("variants", "sku,model_code", "sku", skus);
  const codes = [...new Set(picked.map((v) => v.model_code))];
  const [models, variants] = await Promise.all([
    rowsOf<FModel>("models", MODEL_COLS, "code", codes),
    rowsOf<FVariant>("variants", VARIANT_COLS, "model_code", codes),
  ]);
  const sids = [...new Set(models.map((m) => m.series_id).filter((x): x is string => !!x))];
  const { data: series, error } = sids.length ? await db.from("series").select("id,name,own,standalone,intro,seo").in("id", sids) : { data: [], error: null };
  if (error) throw error;

  const rows = buildFeed(models, variants, (series ?? []) as NonNullable<DSeries>[], skus, ext);
  if (rows.length < Math.ceil(skus.length * MIN_SHARE)) throw new Error(`openai-feed: лише ${rows.length} з ${skus.length} позицій — фід не оновлюємо`);
  const csv = toCsv(rows);
  if (bucket && stage > 1) {
    await bucket.put(`state/last-good-${stage}.json`, JSON.stringify({ eligible: Object.keys(ext).length, rows: rows.length, at: new Date().toISOString(), skus: rows.map((r) => r.item_id) })).catch(() => null);
    await bucket.put(`state/last-good-${stage}.csv`, csv).catch(() => null); // копія для швидкого відкату
  }
  return { csv, rows: rows.length, selected: skus.length };
}

export const csvHeaders = { "content-type": "text/csv; charset=utf-8", "x-robots-tag": "noindex" } as const;
