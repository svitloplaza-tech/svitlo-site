// Товарний фід для ChatGPT (OpenAI Products feed, стабільна схема): /openai-feed.csv
// Специфікація: https://developers.openai.com/commerce/specs/file-upload/products
// Правила (власник, 02.12.2026):
//  - seller_name = Svitlo Plaza; brand — лише підтверджена ТМ, інакше «Без бренду» (тест; питання до підтримки OpenAI);
//  - головне фото — лише достовірне фото самого товару з нашого сховища (без фото постачальників і без ШІ-візуалізацій);
//    ШІ-інтер'єри «точно збігається» — лише як додаткові; фото — JPEG-копії з /feed-img (див. scripts/feed_images.ts);
//  - у фід не потрапляють закупівельні ціни, постачальники, джерела (у select немає таких колонок);
//  - accepts_returns не передаємо — лише посилання на /povernennia.
// Масштабування: вибір позицій — FEED_SELECTION (зараз тестовий список SKU); решта коду не залежить від кількості.
import { describeModel, facts, type DModel, type DSeries, type DVariant } from "@/lib/describe";
import { SB_PUBLIC, SITE } from "@/lib/img";
import FEED_IMAGES from "./feed-images.json";

/** Тестовий набір (власна колекція, серії 2001–2359): 30 варіантів, 5 типів (настільні лампи — без придатних позицій); відібрано вручну — фото відповідає кольору, без упізнаваних дизайнерських моделей. */
export const FEED_TEST_SKUS = [
  "SP-L2091-110-GD", "SP-L2012-48W", "SP-L2010.2-100", "SP-L2014.2-130", "SP-L2115-100", "SP-L2108-38", "SP-L2105-85",
  "SP-P2139-100", "SP-P2139-120", "SP-P2012.5-40", "SP-P2130-100", "SP-P2018.4-115-GD", "SP-P2012.2-100", "SP-P2019-90", "SP-P2020.2-120", "SP-P2136-120", "SP-P2132-118", "SP-P2018.3-100", "SP-P2022-LED32",
  "SP-W2224-LED12", "SP-W2244-122-WH", "SP-W2271-120-GD", "SP-W2306-30-GN",
  "SP-F2345-H128", "SP-F2354-H145-BG", "SP-F2042.2-H135",
  "SP-C2001.5-35-WH", "SP-C2036.2-40-WH", "SP-C2001.2", "SP-C2033-50-LG",
];
export const FEED_SELECTION: { skus: string[] } = { skus: FEED_TEST_SKUS };

export const BRAND_UNBRANDED = "Без бренду";
const SELLER = "Svitlo Plaza";
const KIND: Record<string, string> = { L: "Люстри", P: "Підвісні світильники", W: "Бра", C: "Стельові світильники", T: "Настільні лампи", F: "Торшери", O: "Вуличні світильники" };
const MAX_ADDITIONAL = 4;

export const COLUMNS = [
  "item_id", "title", "description", "url", "brand", "seller_name", "image_url", "additional_image_urls", "availability",
  "price", "sale_price", "group_id", "listing_has_variations", "variant_dict", "condition", "product_category", "material",
  "color", "size", "dimensions", "seller_url", "return_policy", "target_countries", "store_country", "is_eligible_search",
] as const;
export type FeedRow = Record<(typeof COLUMNS)[number], string>;

export type FModel = DModel & { slug: string; series_id: string | null; photo: string | null; photo_interior: string | null; photos_ai_exact: string[] | null };
export type FVariant = DVariant & { sku: string; model_code: string; old_price: number | null; availability: string | null; photo: string | null; photos: string[] | null };
/** Лише публічні колонки — без постачальника, закупівельних цін і посилань на джерела. */
export const MODEL_COLS = "code,slug,series_id,kind_code,kind_name,title,description,own,facets,seo,photo,photo_interior,photos_ai_exact";
export const VARIANT_COLS = "sku,model_code,size,color,temp,price,old_price,in_stock,availability,photo,photos,specs";

// ---------- фото ----------
const isAi = (u: string) => u.includes("/ai/");
const isOwn = (u: string | null | undefined): u is string => !!u && u.startsWith(SB_PUBLIC);
/** Стабільна адреса JPEG-копії фото зі сховища: …/public/kolekciya/2023/12/x.webp → /feed-img/kolekciya/2023/12/x.jpg */
export function feedImgPath(src: string): string {
  return "/feed-img/" + src.slice(SB_PUBLIC.length).replace(/\.[a-z0-9]+$/i, "") + ".jpg";
}
const AVAILABLE = new Set<string>(FEED_IMAGES as string[]);
/** Кандидати фото у порядку пріоритету: головне (лише справжнє фото товару) і додаткові. Спільне для маршруту і скрипта конвертації. */
export function imageCandidates(m: FModel, v: FVariant, all: FVariant[] = [v]): { main: string[]; extra: string[] } {
  const real = (u: string | null | undefined) => (isOwn(u) && !isAi(u) ? u : null);
  // OpenAI: колір рядка має збігатися з фото. Якщо в моделі кілька кольорів — головним може бути лише фото самого варіанта.
  const colors = new Set(all.filter((x) => (x.price ?? 0) > 0).map((x) => (x.color ?? "").trim().toLowerCase()).filter(Boolean));
  const main = (colors.size > 1 ? [real(v.photo)] : [real(v.photo), real(m.photo)]).filter((u): u is string => !!u);
  const extra = [...(v.photos ?? []).map(real), real(m.photo), real(m.photo_interior), ...(m.photos_ai_exact ?? []).filter(isOwn)]
    .filter((u): u is string => !!u);
  return { main: [...new Set(main)], extra: [...new Set(extra)] };
}
function pickImages(m: FModel, v: FVariant, all: FVariant[]): { main: string | null; extra: string[] } {
  const c = imageCandidates(m, v, all);
  const main = c.main.find((u) => AVAILABLE.has(feedImgPath(u))) ?? null;
  const extra = c.extra.filter((u) => u !== main && AVAILABLE.has(feedImgPath(u))).slice(0, MAX_ADDITIONAL);
  return { main: main && SITE + feedImgPath(main), extra: extra.map((u) => SITE + feedImgPath(u)) };
}

// ---------- тексти ----------
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").replace(/\s+/g, " ").trim();
const cut = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1).replace(/\s+\S*$/, "") + "…");
const money = (n: number) => `${n.toFixed(2)} UAH`;

function availabilityOf(v: FVariant): string {
  if (!v.in_stock) return "out_of_stock";
  if (v.availability === "Доступний для замовлення") return "backorder";
  if (v.availability === "В наявності") return "in_stock";
  return "unknown";
}

function buildRow(m: FModel, v: FVariant, all: FVariant[], s: DSeries): FeedRow | null {
  if (!(typeof v.price === "number" && v.price > 0)) return null;
  const img = pickImages(m, v, all);
  if (!img.main) return null; // немає достовірного головного фото в JPEG — пропозицію не формуємо
  const F = facts(m, [v]);
  const parts = [v.size, v.color].map((x) => (x ?? "").trim()).filter(Boolean);
  const light = F.led ? `LED${F.power ? ` ${F.power}` : ""}` : "";
  const base = [m.title, ...parts].filter(Boolean).join(", ");
  const title = cut(clean((light && !/LED/i.test(base) ? `${base}, ${light}` : base) + ` — ${m.code}`), 150);
  let body = "";
  try { body = describeModel(m, all, s).body.join(" "); } catch { /* опис не обов'язковий */ }
  const avail = availabilityOf(v);
  const variantLine = parts.length ? `Цей варіант: ${[v.size && `розмір ${v.size}`, v.color && `колір ${v.color}`, v.temp && `колірна температура ${v.temp}`].filter(Boolean).join(", ")}.` : "";
  const order = avail === "backorder" ? "Товар під замовлення: строк поставки від 4 до 45 днів." : "";
  const seller = "Продавець — Svitlo Plaza, шоурум освітлення в Черкасах (вул. Кривалівська, 38).";
  const description = cut(clean([body || m.description || m.title, variantLine, order, seller].filter(Boolean).join(" ")), 5000);
  const priced = all.filter((x) => typeof x.price === "number" && (x.price as number) > 0);
  const multi = priced.length > 1;
  const differ = (k: "size" | "color" | "temp") => new Set(priced.map((x) => (x[k] ?? "").trim())).size > 1;
  const vd: Record<string, string> = {};
  if (differ("size") && v.size) vd["Розмір"] = v.size.trim();
  if (differ("color") && v.color) vd["Колір"] = v.color.trim();
  if (differ("temp") && v.temp) vd["Колірна температура"] = v.temp.trim();
  const hasVd = multi && Object.keys(vd).length > 0;
  const d = (v.specs as { _dims?: { length?: number | null; width?: number | null; height?: number | null } } | null)?._dims;
  const axes = d ? (["length", "width", "height"] as const).filter((k) => Number(d[k]) > 0 && Number(d[k]) < 400) : [];
  const dimensions = d && axes.length >= 2 ? JSON.stringify({ ...Object.fromEntries(axes.map((k) => [k, String(d[k])])), unit: "cm" }) : "";
  const sale = v.old_price && v.old_price > (v.price as number);
  return {
    item_id: v.sku, title, description, url: `${SITE}/p/${m.slug}`,
    brand: BRAND_UNBRANDED, seller_name: SELLER,
    image_url: img.main, additional_image_urls: img.extra.join(","),
    availability: avail,
    price: money(sale ? (v.old_price as number) : (v.price as number)), sale_price: sale ? money(v.price as number) : "",
    group_id: hasVd ? `G-${m.code}` : "", listing_has_variations: hasVd ? "true" : "", variant_dict: hasVd ? JSON.stringify(vd) : "",
    condition: "new", product_category: `Дім і сад > Освітлення > ${KIND[m.kind_code] ?? m.kind_name}`,
    material: cut(F.mat.join(", "), 200), color: cut((v.color ?? "").trim(), 100), size: cut((v.size ?? "").trim(), 100), dimensions,
    seller_url: SITE, return_policy: `${SITE}/povernennia`,
    target_countries: JSON.stringify(["UA"]), store_country: "UA", is_eligible_search: "true",
  };
}

const REQUIRED: (keyof FeedRow)[] = ["item_id", "title", "description", "url", "brand", "seller_name", "image_url", "availability", "price", "target_countries", "store_country"];

/** Рядки фіда з перевірками; дублікати item_id і неповні рядки відкидаються. */
export function buildFeed(models: FModel[], variants: FVariant[], series: NonNullable<DSeries>[], skus: string[] | null): FeedRow[] {
  const M = new Map(models.map((m) => [m.code, m]));
  const S = new Map(series.map((s) => [s.id, s]));
  const V = new Map<string, FVariant[]>();
  for (const v of variants) (V.get(v.model_code) ?? V.set(v.model_code, []).get(v.model_code)!).push(v);
  const want = skus ? new Set(skus) : null;
  const seen = new Set<string>();
  const rows: FeedRow[] = [];
  for (const v of variants) {
    if (want && !want.has(v.sku)) continue;
    const m = M.get(v.model_code);
    if (!m || (m.seo as { no_feed?: boolean } | null)?.no_feed || seen.has(v.sku)) continue;
    const row = buildRow(m, v, V.get(m.code) ?? [], (m.series_id ? S.get(m.series_id) : null) ?? null);
    if (!row || REQUIRED.some((k) => !row[k])) continue;
    seen.add(v.sku);
    rows.push(row);
  }
  return rows.sort((a, b) => a.item_id.localeCompare(b.item_id));
}

const cell = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
export const toCsv = (rows: FeedRow[]) => [COLUMNS.join(","), ...rows.map((r) => COLUMNS.map((c) => cell(r[c] ?? "")).join(","))].join("\r\n") + "\r\n";
