import { unstable_cache } from "next/cache";
import { img } from "@/lib/img";
import { db } from "./supabase";
import { edgeJson } from "./edgeCache";
import { snapGet } from "./snapshot";

export type Kind = { code: string; name: string; name_plural: string; slug: string; sort: number };
export type CatalogModel = {
  code: string; slug: string; title: string; kind_code: string; series_id: string; series_name: string | null; series_number: number;
  photo: string | null; own: boolean; sort: number; price_from: number | null; in_stock: boolean;
  variants_count: number; colors: string[] | null;
  facets?: import("./filters").Facets | null;
  arrived_at?: string | null;
};
export type Variant = {
  sku: string; model_code: string; size: string | null; color: string | null; color_code: string | null; temp: string | null;
  price: number | null; old_price: number | null; availability: string | null; in_stock: boolean; photo: string | null; photos: string[];
  specs?: Record<string, unknown> | null;
};
export type Model = {
  code: string; slug: string; series_id: string; kind_code: string; kind_name: string; title: string; description: string | null;
  photo: string | null; photo_interior: string | null; photos_ai?: string[] | null; own: boolean;
};

export const REVALIDATE = 3600;

/** Кеш у пам'яті воркера (живе, поки Cloudflare тримає ізолят «теплим»): довідники й списки каталогу
 *  не перезапитуються з Supabase на кожну сторінку. Ціни/наявність оновлюються не пізніше ніж за TTL. */
const MEMO = new Map<string, { t: number; p: Promise<unknown> }>();
const TTL = 10 * 60 * 1000;
// + спільний кеш даних Next (KV) між усіма копіями воркера: оновлення раз на 3 год
function memo<T>(key: string, fn: () => Promise<T>, shared = true): Promise<T> {
  const hit = MEMO.get(key), now = Date.now();
  if (hit && now - hit.t < TTL) return hit.p as Promise<T>;
  const p = (shared ? unstable_cache(fn, ["sp", key], { revalidate: 10800, tags: ["catalog"] })() : fn()).catch((e) => { MEMO.delete(key); throw e; });
  MEMO.set(key, { t: now, p });
  return p;
}

export function getKinds(): Promise<(Kind & { count: number })[]> { return memo("kinds", loadKinds); }
async function loadKinds(): Promise<(Kind & { count: number })[]> {
  const { data: kinds } = await db.from("kinds").select("*").order("sort");
  const counts = await Promise.all((kinds ?? []).map((k: Kind) =>
    db.from("models").select("*", { count: "exact", head: true }).eq("kind_code", k.code).eq("is_active", true)));
  return (kinds ?? []).map((k: Kind, i: number) => ({ ...k, count: counts[i].count ?? 0 }));
}

/** Серії для рухомих рядків головної: назва + заставка (інтер'єрне фото першої моделі, як у PDF-каталозі). */
export function getSeriesNames(): Promise<{ id: string; name: string; img: string | null }[]> { return memo("seriesNames2", loadSeriesNames); }
async function loadSeriesNames() {
  const [{ data: ser }, { data: pics }] = await Promise.all([
    db.from("series").select("id,name").eq("standalone", false).not("name", "is", null).order("number").limit(1000),
    // лише фото LineF: фото старого сайту з хмари не відкриваються
    db.from("models").select("series_id,photo_interior,sort").eq("is_active", true).like("photo_interior", "%linef.com.ua%").order("sort").limit(3000),
  ]);
  const img = new Map<string, string>();
  for (const p of (pics ?? []) as { series_id: string; photo_interior: string }[]) if (!img.has(p.series_id)) img.set(p.series_id, cardPhoto(p.photo_interior)!);
  return ((ser ?? []) as { id: string; name: string }[]).map((x) => ({ ...x, img: img.get(x.id) ?? null }));
}
export function getTotals() { return memo("totals", loadTotals); }
async function loadTotals() {
  const [s, m, v] = await Promise.all([
    db.from("series").select("*", { count: "exact", head: true }),
    db.from("models").select("*", { count: "exact", head: true }).eq("is_active", true),
    db.from("variants").select("*", { count: "exact", head: true }).eq("is_active", true),
  ]);
  return { series: s.count ?? 0, models: m.count ?? 0, variants: v.count ?? 0 };
}

/** Новинки шоуруму: моделі з датою надходження (models.arrived_at), найновіші першими. */
export function getNew(limit = 200): Promise<CatalogModel[]> { return memo("new:" + limit, () => loadNew(limit)); }
async function loadNew(limit: number): Promise<CatalogModel[]> {
  const { data, error } = await db.from("catalog_models").select("*").not("arrived_at", "is", null)
    .order("arrived_at", { ascending: false }).order("series_number", { ascending: false }).limit(limit);
  if (error) throw error;
  return (data ?? []) as CatalogModel[];
}

/** Усі моделі типу (до ~900 рядків), фільтруємо й гортаємо на сервері. */
export function getCatalogByKind(kind: string): Promise<CatalogModel[]> { return memo("kind2:" + kind, () => loadByKind(kind)); }
async function loadByKind(kind: string): Promise<CatalogModel[]> {
  const out: CatalogModel[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("catalog_models").select("*").eq("kind_code", kind)
      .order("series_number").order("sort").range(from, from + 999);
    if (error) throw error;
    out.push(...(data as CatalogModel[]));
    if (!data || data.length < 1000) break;
  }
  return out;
}

// пам'ять воркера + Cache API Cloudflare на 20 хв + знімок у R2 (KV не годиться: товарів багато, а записів у KV — 1000/добу)
export function getModel(slug: string) {
  const s = slug.toLowerCase();
  return memo("model:" + s, () => edgeJson("model:" + s, 1200, () => loadModel(s)), false);
}
async function loadModel(slug: string) {
  // спершу знімок у R2 (оновлюється щогодини), Supabase — лише якщо знімка немає
  const snap = await snapGet<{ model: Model; variants: Variant[] }>("model/" + slug.toLowerCase());
  if (snap?.model) {
    const ser = await snapGet<{ s: Record<string, unknown> | null; models: CatalogModel[] }>("series/" + snap.model.series_id);
    if (ser) return { model: snap.model, variants: snap.variants ?? [], series: ser.s,
      siblings: (ser.models ?? []).filter((c) => c.code !== snap.model.code).slice(0, 12) };
  }
  const { data: model } = await db.from("models").select("*").eq("slug", slug.toLowerCase()).eq("is_active", true).maybeSingle();
  if (!model) return null;
  const [{ data: variants }, { data: series }, { data: siblings }] = await Promise.all([
    db.from("variants").select("*").eq("model_code", model.code).eq("is_active", true).order("price", { nullsFirst: false }),
    db.from("series").select("*").eq("id", model.series_id).maybeSingle(),
    db.from("catalog_models").select("*").eq("series_id", model.series_id).neq("code", model.code).order("sort").limit(12),
  ]);
  return { model: model as Model, variants: (variants ?? []) as Variant[], series, siblings: (siblings ?? []) as CatalogModel[] };
}

export async function search(q: string): Promise<CatalogModel[]> {
  const s = q.trim().replace(/[%,()]/g, " ");
  if (s.length < 2) return [];
  const { data } = await db.from("catalog_models").select("*")
    .or(`title.ilike.%${s}%,code.ilike.%${s}%,series_name.ilike.%${s}%`).limit(60);
  return (data ?? []) as CatalogModel[];
}

export async function getSetting<T = Record<string, unknown>>(key: string): Promise<T | null> {
  const { data } = await db.from("site_settings").select("value").eq("key", key).maybeSingle();
  return (data?.value as T) ?? null;
}

/* ---------- кольори ---------- */
export const COLOR_HEX: Record<string, string> = {
  "білий": "#F4F4F2", "чорний": "#141414", "хром": "#C9CBD0", "латунь": "#B8945A", "золотий": "#D2AE5B",
  "графіт": "#4A4A4E", "бурштин": "#C7782F", "зелений": "#3F6E52", "кавовий": "#6B4A33", "рожеве золото": "#D9A08C",
  "сірий": "#8C8C8C", "червоний": "#B2392F", "срібний": "#C4C6CA", "чорний хром": "#3A3B3E", "титан": "#A8A39A",
  "мідь": "#B87333", "бежевий": "#D8C7A8", "прозорий": "#E8EEF2", "коричневий": "#5C3B28", "синій": "#2F4C8C",
};
export function swatch(name: string) {
  const parts = name.split(/\s*[+,/]\s*/).map((p) => p.trim().toLowerCase());
  const c = parts.map((p) => COLOR_HEX[p] ?? COLOR_HEX[p.split(" ")[0]] ?? "#777");
  return c.length > 1 ? `linear-gradient(135deg,${c[0]} 50%,${c[1]} 50%)` : c[0];
}
export const FAMILIES: { id: string; name: string; sw: string; test: (c: string) => boolean }[] = [
  { id: "white", name: "Білий", sw: "#F4F4F2", test: (c) => /біл/.test(c) },
  { id: "black", name: "Чорний", sw: "#141414", test: (c) => /чорн/.test(c) },
  { id: "chrome", name: "Хром і срібло", sw: "#C9CBD0", test: (c) => /хром|срібн|нікел/.test(c) },
  { id: "gold", name: "Латунь і золото", sw: "#C9A35A", test: (c) => /латун|золот|мід|бронз/.test(c) },
  { id: "graph", name: "Графіт і сірий", sw: "#4A4A4E", test: (c) => /графіт|сір|титан/.test(c) },
  { id: "color", name: "Кольорові", sw: "linear-gradient(135deg,#C7782F 50%,#3F6E52 50%)", test: (c) => /бурштин|зелен|червон|кавов|рожев|син|коричн/.test(c) },
];

export const fmt = (n: number | null | undefined) => (n == null ? "" : String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " "));
export function plural(n: number, f: [string, string, string]) {
  const a = n % 10, b = n % 100;
  return a === 1 && b !== 11 ? f[0] : a >= 2 && a <= 4 && (b < 10 || b >= 20) ? f[1] : f[2];
}

/** Фото кожного кольору моделі — для крапок на картках. */
export function getColorPhotos(kind: string): Promise<Record<string, Record<string, string>>> { return memo("photos:" + kind, () => loadColorPhotos(kind)); }
async function loadColorPhotos(kind: string): Promise<Record<string, Record<string, string>>> {
  const out: Record<string, Record<string, string>> = {};
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("variants").select("model_code,color,photo,models!inner(kind_code)")
      .eq("models.kind_code", kind).eq("is_active", true).not("photo", "is", null).range(from, from + 999);
    if (error) throw error;
    for (const v of (data ?? []) as { model_code: string; color: string | null; photo: string }[]) {
      if (!v.color) continue;
      (out[v.model_code] ??= {})[v.color] ??= v.photo;
    }
    if (!data || data.length < 1000) break;
  }
  return out;
}

/** Фото для карток: у LineF є готова зменшена копія 480 px (~95 КБ замість ~290 КБ оригіналу). */
export function cardPhoto(u: string | null | undefined): string | null {
  if (!u) return null;
  return u.includes("linef.com.ua/uploads/products/original/") ? u.replace("/original/", "/middle/") : img(u);
}

/* ---------- колекції (серії з кількох моделей) ---------- */
export type Collection = { id: string; name: string; number: number; own: boolean; kinds: string[]; n: number; cover: string | null; tiles: string[] };
export function getCollections(): Promise<Collection[]> { return memo("collections", loadCollections); }
async function loadCollections(): Promise<Collection[]> {
  const { data: ser } = await db.from("series").select("id,name,number,own").eq("standalone", false).order("number").limit(2000);
  const rows: { series_id: string; kind_code: string; photo: string | null; photo_interior: string | null; sort: number }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("models").select("series_id,kind_code,photo,photo_interior,sort").eq("is_active", true).order("sort").range(from, from + 999);
    if (error) throw error;
    rows.push(...(data ?? [])); if (!data || data.length < 1000) break;
  }
  const by = new Map<string, typeof rows>();
  for (const r of rows) (by.get(r.series_id) ?? by.set(r.series_id, []).get(r.series_id)!).push(r);
  const ok = (u: string | null) => !!u && u.includes("linef.com.ua"); // фото старого сайту поки не відкриваються
  const ORDER = "LPCWTFO";
  return ((ser ?? []) as { id: string; name: string | null; number: number; own: boolean }[]).flatMap((s) => {
    const ms = by.get(s.id) ?? [];
    if (ms.length < 2) return [];
    const kinds = [...new Set(ms.map((m) => m.kind_code))].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
    const cover = ms.find((m) => ok(m.photo_interior))?.photo_interior ?? null;
    const tiles = ms.map((m) => m.photo).filter(ok).slice(0, 3).map((u) => cardPhoto(u)!);
    return [{ id: s.id, name: s.name ?? `Серія ${s.number}`, number: s.number, own: s.own, kinds, n: ms.length, cover: cover ? cardPhoto(cover) : null, tiles }];
  });
}
