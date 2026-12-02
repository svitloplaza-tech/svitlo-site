/**
 * JPEG-копії фото для фіда ChatGPT (OpenAI приймає лише JPEG/PNG, а в нас WebP).
 * Оригінали в Storage і на сайті не змінюються. Копії: public/feed-img/<bucket>/<шлях>.jpg (стабільні адреси),
 * список готових файлів — src/lib/feed/feed-images.json (фід бере лише фото з цього списку).
 *
 * Запуск (з кореня репозиторію):  npm i --no-save sharp tsx  &&  npx tsx scripts/feed_images.ts
 * Повторний запуск додає лише нові фото; вже сконвертовані не перезаписуються.
 */
import { createClient } from "@supabase/supabase-js";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import sharp from "sharp";
import { FEED_SELECTION, feedImgPath, imageCandidates, MODEL_COLS, VARIANT_COLS, type FModel, type FVariant } from "../src/lib/feed/openai";

const URL = "https://teidqxvftoihhwmubiyf.supabase.co";
const KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || "sb_publishable_Sm2y9bo0N-Zx-FfnfUWAqg_k9CidQkt";
const db = createClient(URL, KEY);
const ROOT = join(__dirname, "..");
const MANIFEST = join(ROOT, "src/lib/feed/feed-images.json");
const MAX_EXTRA = 4, WIDTH = 1200, QUALITY = 82;

(async () => {
  const skus = FEED_SELECTION.skus;
  const { data: picked, error } = await db.from("variants").select("sku,model_code").eq("is_active", true).in("sku", skus);
  if (error) throw error;
  const codes = [...new Set((picked as FVariant[]).map((v) => v.model_code))];
  const { data: allv, error: e3 } = await db.from("variants").select(VARIANT_COLS).eq("is_active", true).in("model_code", codes);
  if (e3) throw e3;
  const byModel = new Map<string, FVariant[]>();
  for (const v of allv as FVariant[]) (byModel.get(v.model_code) ?? byModel.set(v.model_code, []).get(v.model_code)!).push(v);
  const vs = (allv as FVariant[]).filter((v) => skus.includes(v.sku));
  const { data: ms, error: e2 } = await db.from("models").select(MODEL_COLS).in("code", codes);
  if (e2) throw e2;
  const M = new Map((ms as FModel[]).map((m) => [m.code, m]));
  const want = new Set<string>();
  for (const v of vs) {
    const m = M.get(v.model_code); if (!m) continue;
    const c = imageCandidates(m, v, byModel.get(m.code) ?? [v]);
    c.main.slice(0, 2).forEach((u) => want.add(u));
    c.extra.slice(0, MAX_EXTRA + 1).forEach((u) => want.add(u));
  }
  const have = new Set<string>(existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, "utf8")) : []);
  let made = 0, failed = 0;
  for (const src of want) {
    const rel = feedImgPath(src), file = join(ROOT, "public", rel);
    if (have.has(rel) && existsSync(file)) continue;
    try {
      const r = await fetch(src); if (!r.ok) throw new Error(String(r.status));
      const buf = Buffer.from(await r.arrayBuffer());
      const img = sharp(buf).rotate().resize({ width: WIDTH, height: WIDTH, fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" });
      const meta = await img.clone().metadata();
      mkdirSync(dirname(file), { recursive: true });
      await img.jpeg({ quality: QUALITY, mozjpeg: true }).toFile(file);
      if ((meta.width ?? 0) < 250) console.warn("мале фото:", rel, meta.width);
      have.add(rel); made++;
    } catch (e) { failed++; console.warn("не вдалося:", src, String(e)); }
  }
  writeFileSync(MANIFEST, JSON.stringify([...have].sort(), null, 0) + "\n");
  console.log(`фото для фіда: нових ${made}, помилок ${failed}, усього ${have.size}`);
})();
