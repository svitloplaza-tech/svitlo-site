import { db } from "@/lib/supabase";
import { cardPhoto } from "@/lib/catalog";
import { absImg, SITE } from "@/lib/img";
import { describeModel, type DModel, type DSeries, type DVariant } from "@/lib/describe";
import { feedBucket } from "@/lib/feed/generate";
import { STOCK_MAX_AGE_H, type ExtItem } from "@/lib/feed/openai";
import { MERCHANT_LINEF_SKUS } from "@/lib/feed/merchant-linef";

// Фід товарів для Google Merchant Center (безкоштовні оголошення, «Покупки», Google Lens): /merchant.xml.
// Кожен артикул з ціною — окремий товар; варіанти однієї моделі пов'язані item_group_id. «За запитом» (без ціни) не додаємо.
// 23.11 (Merchant Center «Спотворення фактів»): фото з linef.com.ua у фід НЕ передаємо — товари лише з такими фото не потрапляють у фід
// (на сайті все без змін). «Доступний для замовлення» → backorder з датою, а не in_stock.
// 14.12: партія 1 товарів LineF (src/lib/feed/merchant-linef.ts) — фото й свіжість наявності зі знімка R2, тому маршрут динамічний.
export const dynamic = "force-dynamic";

type Row = Record<string, unknown>;
async function all(table: string, cols: string, build: (q: ReturnType<typeof db.from>) => unknown = (q) => q) {
  const out: Row[] = [];
  for (let from = 0; ; from += 1000) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const q = (build(db.from(table)) as any).select(cols).eq("is_active", true).order(table === "variants" ? "sku" : "code").range(from, from + 999);
    const { data, error } = await q;
    if (error) throw error;
    out.push(...((data ?? []) as Row[]));
    if (!data || data.length < 1000) break;
  }
  return out;
}

const x = (s: unknown) => String(s ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const cut = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1).replace(/\s+\S*$/, "") + "…");
// лише власні фото: чужі (linef.com.ua) у фід не йдуть
const full = (u: string | null | undefined) => (!u || u.includes("linef.com.ua") ? null : absImg(u));
const ORDER_DAYS = 45; // строк поставки «під замовлення» 4–45 днів (власник 23.11) — у фід верхня межа, щоб дата не вводила в оману
// Google: Дім і сад > Освітлення (594); люстри/підвіси — Стельові світильники (2524), бра (6073), лампи настільні/торшери (4636), вуличні (3006)
const GCAT: Record<string, string> = { L: "2524", P: "2524", C: "2524", W: "6073", T: "4636", F: "4636", O: "3006" };

export async function GET() {
  const [models, variants, series] = await Promise.all([
    all("models", "*"),
    all("variants", "sku,model_code,size,color,temp,price,old_price,in_stock,availability,photo,photos,specs"),
    db.from("series").select("id,name,own,standalone,intro,seo").then((r) => r.data ?? []),
  ]);
  const S = new Map((series as Row[]).map((s) => [s.id as string, s]));
  const V = new Map<string, Row[]>();
  for (const v of variants) (V.get(v.model_code as string) ?? V.set(v.model_code as string, []).get(v.model_code as string)!).push(v);

  // знімок джерела (R2, пише GitHub Actions щодня): фото постачальника на нашому домені + час підтвердження наявності
  let ext: Record<string, ExtItem> = {};
  try {
    const b = await feedBucket();
    const o = b ? await b.get("state/feed-state.json") : null;
    if (o) ext = (JSON.parse(await o.text()) as { items?: Record<string, ExtItem> }).items ?? {};
  } catch { /* без знімка товари LineF просто не йдуть у фід */ }
  const freshExt = (sku: string) => {
    const e = ext[sku];
    if (!e?.img) return null;
    const age = (Date.now() - Date.parse(e.stock_at)) / 36e5;
    return age >= 0 && age <= STOCK_MAX_AGE_H ? e : null;
  };
  const backDate = new Date(Date.now() + ORDER_DAYS * 864e5).toISOString().slice(0, 10) + "T00:00+0200";
  const items: string[] = [];
  for (const m of models) {
    // models.seo.no_feed = true — модель лише на сайті, у фід не йде (25.11: нові Lingrun S2971–S2981, фото з сайтів виробників)
    if ((m.seo as { no_feed?: boolean } | null)?.no_feed) continue;
    const vs =(V.get(m.code as string) ?? []).filter((v) => typeof v.price === "number" && (v.price as number) > 0);
    if (!vs.length) continue;
    let desc = "";
    try { desc = describeModel(m as unknown as DModel, (V.get(m.code as string) ?? []) as unknown as DVariant[], (S.get(m.series_id as string) ?? null) as unknown as DSeries).body.join(" "); } catch { /* опис не обов'язковий */ }
    if (!desc) desc = String(m.description ?? m.title);
    // ШІ-інтер'єри — лише позначені «точно збігається з товаром» (24.11, Merchant «Спотворення фактів»); неточні — тільки на сайті
    const ai = ((m.photos_ai_exact as string[]) ?? []).map(full);
    const extra = [full(m.photo_interior as string), full(m.photo as string)];
    for (const v of vs) {
      // партія LineF: лише зі свіжим знімком, головне фото — копія на нашому домені
      const lf = MERCHANT_LINEF_SKUS.has(v.sku as string) ? freshExt(v.sku as string) : null;
      const main = lf ? SITE + lf.img
        : full(v.photo as string) ?? full(m.photo as string) ?? (cardPhoto(m.photo as string) ? full(m.photo as string) : null);
      if (!main) continue;
      const lfExtra = lf ? (lf.extra ?? []).map((p) => SITE + p) : [];
      const add = [...new Set([...ai, ...((v.photos as string[]) ?? []).map(full), ...extra, ...lfExtra].filter((u): u is string => !!u && u !== main))].slice(0, 5);
      const avail = lf ? (v.in_stock && v.availability === "В наявності" ? "in_stock" : "out_of_stock")
        : !v.in_stock ? "out_of_stock" : v.availability === "Доступний для замовлення" ? "backorder" : "in_stock";
      const parts = [v.size, v.color].filter(Boolean).join(", ");
      const title = cut(`${m.title} ${m.code}${parts ? `, ${parts}` : ""}`, 150);
      const price = v.price as number, old = v.old_price as number | null;
      const sale = old && old > price;
      items.push(`<item>
<g:id>${x(v.sku)}</g:id>
<g:item_group_id>${x(m.code)}</g:item_group_id>
<g:title>${x(title)}</g:title>
<g:description>${x(cut(desc, 5000))}</g:description>
<g:link>${SITE}/p/${x(m.slug)}</g:link>
<g:image_link>${x(main)}</g:image_link>
${add.map((u) => `<g:additional_image_link>${x(u)}</g:additional_image_link>`).join("\n")}
<g:availability>${avail}</g:availability>${avail === "backorder" ? `\n<g:availability_date>${backDate}</g:availability_date>` : ""}
<g:price>${(sale ? old : price)!.toFixed(2)} UAH</g:price>${sale ? `\n<g:sale_price>${price.toFixed(2)} UAH</g:sale_price>` : ""}
<g:brand>Svitlo Plaza</g:brand>
<g:mpn>${x(v.sku)}</g:mpn>
<g:identifier_exists>no</g:identifier_exists>
<g:condition>new</g:condition>
<g:google_product_category>${GCAT[m.kind_code as string] ?? "594"}</g:google_product_category>
<g:product_type>${x(`Світильники > ${m.kind_name ?? ""}`)}</g:product_type>${v.color ? `\n<g:color>${x(cut(String(v.color), 100))}</g:color>` : ""}${v.size ? `\n<g:size>${x(cut(String(v.size), 100))}</g:size>` : ""}
</item>`);
    }
  }
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
<channel>
<title>Svitlo Plaza</title>
<link>${SITE}</link>
<description>Світильники Svitlo Plaza</description>
${items.join("\n")}
</channel>
</rss>`;
  return new Response(xml, { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=3600" } });
}
