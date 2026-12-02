import { FEED_STAGE } from "@/lib/feed/openai";
import { csvHeaders, generateFeed } from "@/lib/feed/generate";

// Товарний фід для ChatGPT Business Hub (OpenAI Products feed), CSV UTF-8. Логіка — src/lib/feed/.
// Робочий етап — FEED_STAGE (змінюється лише з погодження власника).
// ISR раз на годину. Помилка генерації (збій бази, підозріло мало позицій) — кеш продовжує віддавати попередню вдалу версію.
export const revalidate = 3600;

export async function GET() {
  const { csv } = await generateFeed(FEED_STAGE);
  return new Response(csv, {
    headers: { ...csvHeaders, "content-disposition": 'inline; filename="openai-feed.csv"', "cache-control": "public, max-age=3600" },
  });
}
