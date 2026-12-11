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

/** Тестовий набір (власна колекція, серії 2001–2359): 30 варіантів, 5 типів (настільні лампи — без придатних позицій); відібрано вручну (фото відповідає кольору варіанта). */
export const FEED_TEST_SKUS = [
  "SP-L2091-110-GD", "SP-L2012-48W", "SP-L2010.2-100", "SP-L2014.2-130", "SP-L2115-100", "SP-L2108-38", "SP-L2105-85",
  "SP-P2139-100", "SP-P2139-120", "SP-P2012.5-40", "SP-P2130-100", "SP-P2018.4-115-GD", "SP-P2012.2-100", "SP-P2019-90", "SP-P2020.2-120", "SP-P2136-120", "SP-P2132-118", "SP-P2018.3-100", "SP-P2022-LED32",
  "SP-W2224-LED12", "SP-W2244-122-WH", "SP-W2271-120-GD", "SP-W2306-30-GN",
  "SP-F2345-H128", "SP-F2354-H145-BG", "SP-F2042.2-H135",
  "SP-C2001.5-35-WH", "SP-C2036.2-40-WH", "SP-C2001.2", "SP-C2033-50-LG",
];
export const FEED_SELECTION: { skus: string[] } = { skus: FEED_TEST_SKUS };

/** Робочий етап фіда. Змінюється ЛИШЕ з погодження власника (явне збільшення обсягу). */
export const FEED_STAGE = 2;
/** Етап для попереднього перегляду /openai-feed-preview.csv (не підключений у Business Hub). */
export const PREVIEW_STAGE = 3;
/** Максимум рядків на етапі: 1 — 30 тестових; 2 — +172 позиції постачальника в наявності; далі — за пріоритетом. */
export const STAGE_MAX: Record<number, number> = { 1: 30, 2: 202, 3: 500, 4: 1500, 5: 100000, 6: 100000 };
/** Етап 2: відібрані позиції постачальника в наявності (одна на модель, найповніші характеристики). */
export const STAGE2_SKUS = ["SP-L1136", "SP-L1008-60-BR", "SP-L233.3", "SP-L102.5-160x50-GDWT", "SP-L145.3-CH", "SP-L279.3-10", "SP-L145.4-CH", "SP-L145.2-60-CH", "SP-L279-8", "SP-L330.2-12", "SP-L330-10", "SP-L102.3-120x50-GDWT", "SP-L917-120", "SP-L273.2-80", "SP-L102.4-105-GDWT", "SP-L276-RDGD", "SP-L829-118x91-WTWT", "SP-L828-100-BK", "SP-L787-80", "SP-L234.4-RDGD", "SP-L276.2-RDGD", "SP-L273-120", "SP-L108-60-CHCL", "SP-L276.3-RDGD", "SP-L204-CF", "SP-L780-150", "SP-L102-100-CHWT", "SP-L151.6", "SP-L139.3-10-BKWT", "SP-L102.2-60-CHWT", "SP-L204.3-50-CF", "SP-L145-85x5-CH", "SP-L199.3-GD", "SP-L199-80-GD", "SP-L783-80", "SP-L234.2-RDGD", "SP-L199.2-GD", "SP-L204.2-CF", "SP-L142-60", "SP-L105.2-55x193-BKWT", "SP-L200-48-BKWD", "SP-L1007-150-BK", "SP-L856-10x8-GD", "SP-L135.4-80x60-BK", "SP-L136.3-80x60-GD", "SP-L226-60-GD", "SP-L101.5-60-BR", "SP-L280.3-GD", "SP-L943-120-BK", "SP-L821-6-GD", "SP-L197.4-CF", "SP-L176.2-39", "SP-L222-80-BK", "SP-L176.3-39", "SP-L104.15-80", "SP-L285.2-BK", "SP-L158-60", "SP-L285-60-BK", "SP-L206-60-BR", "SP-L217.2-80-BR", "SP-P1297-2", "SP-P142.2-40", "SP-P1314-40-BK", "SP-P1226-80-WT", "SP-P176-40", "SP-P1236-28-BKRD", "SP-P460.2-1-BR", "SP-P1263-3-BR", "SP-P176.2-40", "SP-P1326-2-BKGR", "SP-P459-10x20-BR", "SP-P1260-1-WT", "SP-P492.2-BK", "SP-P453.3-90-BK", "SP-P188.4-BK", "SP-P1356-22x4", "SP-P1409", "SP-P453.2-90-BK", "SP-P142-60", "SP-P492-BK", "SP-P188.2-BK", "SP-P188-BK", "SP-P464.2-10-GD", "SP-P1332-60-BK", "SP-P1335-10x10", "SP-P348-1", "SP-P1311-BK", "SP-P1240-2-BR", "SP-P1265-6x36-BR", "SP-P278-40-WT", "SP-P459.2-6x30", "SP-P1258-22", "SP-P479-3", "SP-P480-3-BK", "SP-P477.3-BK", "SP-P1294-1-GD", "SP-P1340-1-BK", "SP-P497.2-BK", "SP-P1331-1-GYBK", "SP-P460-3-WT", "SP-W1438", "SP-W1453-68-BR", "SP-W102.2-28x30-GDWT", "SP-W102-30x30-GDWT", "SP-W1466-2-BK", "SP-W1468-80-BK", "SP-W516.3-2-BK", "SP-W516.2-2-BK", "SP-W516-2-BK", "SP-W1540", "SP-W536.2-2-BK", "SP-W536-2-BK", "SP-W1475-1-BK", "SP-W1565-60-BK", "SP-W1452-2-BK", "SP-W540.2-2-WT", "SP-W540-2-WT", "SP-W175.2-BK", "SP-W514-30", "SP-W1446-15-BK", "SP-W1497-8-WT", "SP-W1524-GD", "SP-W1480-42", "SP-W1462-1-BKWT", "SP-W508.2-60-BR", "SP-W526.2-2-BR", "SP-W526-2-WT", "SP-W514.2-30", "SP-W1580-1", "SP-W1602-BK", "SP-W226-GD", "SP-W1601-BK", "SP-W1439-2", "SP-W533-40-GD", "SP-W528-2-WT", "SP-C1156-53", "SP-C443.2", "SP-C443", "SP-C302-WT", "SP-C167-58-BK", "SP-C200-58-WTWD", "SP-C170-50-WTWD", "SP-C1163-25-WT", "SP-C150-50-BK", "SP-C130-62-BKWD", "SP-C438.2-45", "SP-C438-60", "SP-C1162-3", "SP-C1173-50-WT", "SP-C254-GR", "SP-O674.6", "SP-O752.2", "SP-O752", "SP-O1950", "SP-O726", "SP-O707-WT-3000", "SP-O1850-BK", "SP-O1849-WT", "SP-O1871", "SP-O689", "SP-O706.2-4-BR", "SP-O714.2-10", "SP-T561", "SP-T1645-6", "SP-T1635", "SP-T479", "SP-T111-46", "SP-T1640-15x15-GD", "SP-F1674-BK", "SP-F1673-1-CH", "SP-F110-150-BKTX", "SP-F101-150-BK"];

/** Позиції зовнішнього джерела зі знімка R2 (state/feed-state.json): фото на нашому домені й час підтвердження наявності.
 *  m — модель, k — вид, q — повнота картки (характеристики + фото); можуть бути відсутні у старому знімку. */
export type ExtItem = { p: number; img: string; extra: string[]; stock_at: string; m?: string; k?: string; q?: number };
export const STOCK_MAX_AGE_H = 48;

/** Етап 3+: частки видів (решту добирає найповніші картки), ліміти на модель і серію. */
const KIND_SHARE: Record<string, number> = { L: 0.32, P: 0.26, W: 0.22, O: 0.08, C: 0.07, T: 0.04, F: 0.01, R: 0.03, S: 0.03 }; // R, S — поки 0 моделей
const PER_MODEL = 1;
const PER_SERIES = 2;
const modelOf = (sku: string, e: ExtItem) => e.m ?? "SP-" + sku.slice(3).split("-")[0];
const seriesOf = (model: string) => model.split(".")[0];
const kindOf = (sku: string, e: ExtItem) => e.k ?? sku.charAt(3);

/** Добір для етапу 3+: спершу позиції попереднього фіда (стабільність), далі — за видами з частками і найповнішими картками,
 *  не більше PER_MODEL варіантів на модель і PER_SERIES на серію. Критерії не знижуються: якщо придатних менше — фід менший. */
function diverse(max: number, ext: Record<string, ExtItem>, prev: string[], taken: Set<string>): string[] {
  const out: string[] = [];
  const perModel = new Map<string, number>(), perSeries = new Map<string, number>(), perKind = new Map<string, number>();
  const ok = (sku: string, capM: number, capS: number) => {
    const e = ext[sku]; if (!e || taken.has(sku)) return false;
    const m = modelOf(sku, e);
    return (perModel.get(m) ?? 0) < capM && (perSeries.get(seriesOf(m)) ?? 0) < capS;
  };
  const add = (sku: string) => {
    const e = ext[sku], m = modelOf(sku, e), k = kindOf(sku, e);
    taken.add(sku); out.push(sku);
    perModel.set(m, (perModel.get(m) ?? 0) + 1); perSeries.set(seriesOf(m), (perSeries.get(seriesOf(m)) ?? 0) + 1); perKind.set(k, (perKind.get(k) ?? 0) + 1);
  };
  // 1) стабільність: позиції попереднього фіда, що й далі придатні
  for (const s of prev) if (out.length < max && ok(s, Infinity, Infinity)) add(s); // уже опубліковане й придатне — лишається (мінімальна ротація)
  // 2) за видами: найповніші картки, без повторів моделі
  const byQ = Object.keys(ext).sort((a, b) => (ext[b].q ?? 0) - (ext[a].q ?? 0) || ext[a].p - ext[b].p || a.localeCompare(b));
  for (const [k, share] of Object.entries(KIND_SHARE)) {
    const quota = Math.round(max * share);
    for (const s of byQ) { if (out.length >= max || (perKind.get(k) ?? 0) >= quota) break; if (kindOf(s, ext[s]) === k && ok(s, PER_MODEL, PER_SERIES)) add(s); }
  }
  // 3) решта місць — найповніші картки будь-якого виду (спершу нові моделі, потім другий варіант моделі)
  for (const capM of [PER_MODEL, PER_MODEL + 1]) for (const s of byQ) { if (out.length >= max) break; if (ok(s, capM, PER_SERIES + capM - 1)) add(s); }
  return out;
}

/** Які SKU потрапляють у фід на етапі stage. ext — придатні позиції джерела (уже з підтвердженими правами, фото і свіжою наявністю).
 *  prev — SKU попередньої вдалої версії цього етапу (для мінімальної ротації). */
export function stageSkus(stage: number, ext: Record<string, ExtItem>, prev: string[] = []): string[] {
  const base = [...FEED_TEST_SKUS];
  if (stage <= 1) return base;
  const max = STAGE_MAX[stage] ?? STAGE_MAX[1];
  if (stage === 2) return [...base, ...STAGE2_SKUS.filter((s) => ext[s])].slice(0, max);
  const sticky = prev.length ? prev : STAGE2_SKUS; // перший запуск етапу 3 — зберігаємо все з етапу 2
  return [...base, ...diverse(max - base.length, ext, sticky, new Set(base))];
}

export const BRAND_UNBRANDED = "Без бренду";
const SELLER = "Svitlo Plaza";
const KIND: Record<string, string> = { L: "Люстри", P: "Підвісні світильники", W: "Бра", C: "Стельові світильники", T: "Настільні лампи", F: "Торшери", O: "Вуличні світильники", R: "Трекові світильники", S: "Споти" };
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

function buildRow(m: FModel, v: FVariant, all: FVariant[], s: DSeries, ext?: ExtItem): FeedRow | null {
  if (!(typeof v.price === "number" && v.price > 0)) return null;
  if (ext) {
    // джерело: «в наявності» лише якщо так і є в каталозі та підтверджено не пізніше ніж 48 год тому
    const age = (Date.now() - Date.parse(ext.stock_at)) / 36e5;
    if (!(v.in_stock && v.availability === "В наявності" && age >= 0 && age <= STOCK_MAX_AGE_H)) return null;
  }
  const img = ext ? { main: SITE + ext.img, extra: ext.extra.slice(0, MAX_ADDITIONAL).map((p) => SITE + p) } : pickImages(m, v, all);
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
  const order = avail === "backorder" ? "Товар під замовлення: строк поставки від 4 до 45 днів." : ext ? "Є в наявності на складі в Україні." : "";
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
export function buildFeed(models: FModel[], variants: FVariant[], series: NonNullable<DSeries>[], skus: string[] | null, ext: Record<string, ExtItem> = {}): FeedRow[] {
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
    const row = buildRow(m, v, V.get(m.code) ?? [], (m.series_id ? S.get(m.series_id) : null) ?? null, ext[v.sku]);
    if (!row || REQUIRED.some((k) => !row[k])) continue;
    seen.add(v.sku);
    rows.push(row);
  }
  return rows.sort((a, b) => a.item_id.localeCompare(b.item_id));
}

const cell = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
export const toCsv = (rows: FeedRow[]) => [COLUMNS.join(","), ...rows.map((r) => COLUMNS.map((c) => cell(r[c] ?? "")).join(","))].join("\r\n") + "\r\n";
