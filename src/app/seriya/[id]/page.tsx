import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import ModelCard from "@/components/ModelCard";
import { db } from "@/lib/supabase";
import { getKinds, plural, type CatalogModel } from "@/lib/catalog";
import { describeSeries, type DSeries } from "@/lib/describe";
import { absImg } from "@/lib/img";
import { edgeJson } from "@/lib/edgeCache";
import { snapGet } from "@/lib/snapshot";

export const revalidate = 3600; // сторінка рендериться на запит (ISR для динамічних адрес в OpenNext вважає кеш застарілим щосекунди й писав би в KV на кожен перегляд); дані — з кешу в пам'яті
type Props = { params: Promise<{ id: string }> };

async function load(id: string) {
  const sid = id.toUpperCase();
  // дані серії — з Cache API Cloudflare на годину (роботи обходять усі серії; без кешу кожен показ = запити до Supabase)
  const raw = await edgeJson("series:" + sid, 1200, async () => {
    const snap = await snapGet<{ s: Record<string, unknown> | null; models: CatalogModel[] }>("series/" + sid);
    if (snap?.s) return { s: snap.s, models: snap.models ?? [] };
    const { data: s } = await db.from("series").select("*").eq("id", sid).maybeSingle();
    if (!s) return null;
    const { data } = await db.from("catalog_models").select("*").eq("series_id", sid).order("sort");
    return { s, models: (data ?? []) as CatalogModel[] };
  });
  if (!raw) return null;
  const { s, models } = raw;
  const kinds = Object.fromEntries((await getKinds()).map((k) => [k.code, k.name_plural]));
  return { s, models, t: describeSeries(s as NonNullable<DSeries>, models, kinds) };
}
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const d = await load((await params).id);
  return d ? { title: d.t.title, description: d.t.desc, alternates: { canonical: `/seriya/${d.s.id.toLowerCase()}` },
    openGraph: { images: d.models.find((m) => m.photo)?.photo ? [absImg(d.models.find((m) => m.photo)!.photo)!] : undefined } } : {};
}
export default async function SeriesPage({ params }: Props) {
  const d = await load((await params).id);
  if (!d) notFound();
  return (
    <main className="wrap section">
      <div className="crumbs"><Link href="/katalog">Каталог</Link><span>/</span><span>{d.s.name ?? d.s.id}</span></div>
      <div className="page-head">
        <span className="chip"><b>{d.s.id}</b><span>Серія</span></span>
        <h1>{d.s.name ?? d.s.id} <span className="mute">{d.models.length} {plural(d.models.length, ["модель", "моделі", "моделей"])}</span></h1>
      </div>
      <div className="about">{d.t.body.map((p, i) => <p key={i}>{p}</p>)}</div>
      <div className="grid">{d.models.map((m, i) => <ModelCard key={m.code} m={m} i={i} />)}</div>
    </main>
  );
}
