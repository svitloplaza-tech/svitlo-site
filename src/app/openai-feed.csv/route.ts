import { FEED_STAGE } from "@/lib/feed/openai";
import { csvHeaders, feedBucket, generateFeed } from "@/lib/feed/generate";

// Товарний фід для ChatGPT Business Hub (OpenAI Products feed), CSV UTF-8. Логіка — src/lib/feed/.
// Робочий етап — FEED_STAGE (змінюється лише з погодження власника).
// Генерується при запиті (знімок наявності й фото — у R2, недоступний під час збірки).
// Якщо генерація не вдалась (збій бази, підозріло мало позицій) — віддаємо останню вдалу версію з R2.
export const dynamic = "force-dynamic";

const headers = { ...csvHeaders, "content-disposition": 'inline; filename="openai-feed.csv"', "cache-control": "public, max-age=900" };

export async function GET() {
  try {
    const { csv, rows } = await generateFeed(FEED_STAGE);
    return new Response(csv, { headers: { ...headers, "x-feed-rows": String(rows) } });
  } catch (e) {
    const b = await feedBucket();
    const last = b ? await b.get(`state/last-good-${FEED_STAGE}.csv`).catch(() => null) : null;
    if (last) return new Response(await last.text(), { headers: { ...headers, "x-feed-fallback": "last-good" } });
    return new Response("feed temporarily unavailable: " + String((e as Error).message), { status: 503, headers: { "cache-control": "no-store", "retry-after": "600" } });
  }
}
