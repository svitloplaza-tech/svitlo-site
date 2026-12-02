import { db } from "@/lib/supabase";
import type { DSeries } from "@/lib/describe";
import { buildFeed, FEED_SELECTION, MODEL_COLS, toCsv, VARIANT_COLS, type FModel, type FVariant } from "@/lib/feed/openai";

// Товарний фід для ChatGPT Business Hub (OpenAI Products feed), CSV UTF-8. Логіка — src/lib/feed/openai.ts.
// Оновлення: ISR раз на годину. Якщо дані не прочиталися або рядків підозріло мало — кидаємо помилку,
// і кеш продовжує віддавати попередню вдалу версію (порожній/битий фід не публікується).
export const revalidate = 3600;

const MIN_SHARE = 0.8; // мінімум 80 % від очікуваної кількості позицій

async function rowsOf<T>(table: string, cols: string, column: string, values: string[]): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < values.length; i += 200) {
    const { data, error } = await db.from(table).select(cols).eq("is_active", true).in(column, values.slice(i, i + 200));
    if (error) throw error;
    out.push(...((data ?? []) as T[]));
  }
  return out;
}

export async function GET() {
  const skus = FEED_SELECTION.skus;
  const picked = await rowsOf<FVariant>("variants", "sku,model_code", "sku", skus);
  const codes = [...new Set(picked.map((v) => v.model_code))];
  const [models, variants] = await Promise.all([
    rowsOf<FModel>("models", MODEL_COLS, "code", codes),
    rowsOf<FVariant>("variants", VARIANT_COLS, "model_code", codes),
  ]);
  const sids = [...new Set(models.map((m) => m.series_id).filter((x): x is string => !!x))];
  const { data: series, error } = sids.length ? await db.from("series").select("id,name,own,standalone,intro,seo").in("id", sids) : { data: [], error: null };
  if (error) throw error;

  const rows = buildFeed(models, variants, (series ?? []) as NonNullable<DSeries>[], skus);
  if (rows.length < Math.ceil(skus.length * MIN_SHARE)) throw new Error(`openai-feed: лише ${rows.length} з ${skus.length} позицій — фід не оновлюємо`);

  return new Response(toCsv(rows), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'inline; filename="openai-feed.csv"',
      "cache-control": "public, max-age=3600",
      "x-robots-tag": "noindex",
    },
  });
}
