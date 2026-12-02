import { PREVIEW_STAGE } from "@/lib/feed/openai";
import { csvHeaders, generateFeed } from "@/lib/feed/generate";

// Попередній перегляд наступного етапу фіда (НЕ підключений у Business Hub). Генерується при кожному запиті.
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { csv, rows, selected } = await generateFeed(PREVIEW_STAGE);
    return new Response(csv, { headers: { ...csvHeaders, "cache-control": "no-store", "x-feed-rows": String(rows), "x-feed-selected": String(selected) } });
  } catch (e) {
    return new Response(String((e as Error).message), { status: 503, headers: { "cache-control": "no-store" } });
  }
}
