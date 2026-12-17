"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { savePhotoQuery, toSmallJpeg } from "@/lib/photoSearch";
import { cartCount, readCart } from "@/lib/cart";
import { readFav } from "@/lib/fav";
import { LOGO } from "@/lib/brand";

const KINDS = [
  ["L", "Люстри", "lyustry"], ["P", "Підвісні", "pidvisni"], ["W", "Бра", "bra"], ["C", "Стельові", "stelovi"],
  ["T", "Настільні", "nastilni"], ["F", "Торшери", "torshery"], ["O", "Вуличні", "vulychni"], ["Z", "Смарт освітлення", "smart-osvitlennia"],
];

const PHONE = "+380983836014";
const PHONE_TXT = "+38 (098) 383-60-14";

const NAV = [
  { href: "/katalog", label: "Каталог" },
  { href: "/novynky", label: "Новинки" },
  { href: "/shourum", label: "Шоурум" },
  { href: "/3d-tur", label: "3D-тур" },
  { href: "/sotsmerezhi", label: "Ми в соцмережах" },
];

export default function Header() {
  // iOS вмикає :active (підсвітку при дотику) лише якщо є слухач touchstart
  useEffect(() => { const f = () => {}; document.addEventListener("touchstart", f, { passive: true }); return () => document.removeEventListener("touchstart", f); }, []);
  const path = usePathname();
  const router = useRouter();
  const [n, setN] = useState(0);
  const [fv, setFv] = useState(0);
  const [q, setQ] = useState("");
  const photo = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  // закриваємо меню при переході на іншу сторінку; блокуємо прокрутку під відкритим меню
  useEffect(() => { setOpen(false); }, [path]);
  useEffect(() => {
    document.documentElement.classList.toggle("menu-open", open);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  useEffect(() => {
    const upd = () => { setN(cartCount(readCart())); setFv(readFav().length); };
    upd();
    for (const e of ["sp-cart", "sp-fav", "storage"]) window.addEventListener(e, upd);
    return () => { for (const e of ["sp-cart", "sp-fav", "storage"]) window.removeEventListener(e, upd); };
  }, []);
  return (
    <>
    <header>
      <div className="wrap">
        <Link className="logo" href="/" aria-label="Svitlo Plaza — на головну" onClick={(e) => { if (path === "/") { e.preventDefault(); window.scrollTo({ top: 0, behavior: "smooth" }); } }}><img src={LOGO} alt="Svitlo Plaza" /></Link>
        <nav className="main" aria-label="Головне меню">
          {NAV.map((l) => (
            <Link key={l.href} href={l.href} aria-current={path?.startsWith(l.href) ? "page" : undefined}>{l.label}</Link>
          ))}
        </nav>
        <form className="search" role="search" onSubmit={(e) => { e.preventDefault(); if (q.trim()) router.push(`/poshuk?q=${encodeURIComponent(q.trim())}`); }}>
          <label htmlFor="q" aria-hidden="true">⌕</label>
          <input id="q" type="search" placeholder="Назва або код" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Пошук у каталозі" />
          <button type="button" className="camq" aria-label="Пошук за фото" title="Пошук за фото" onClick={() => photo.current?.click()}>
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2.2l1.5-2h5.6l1.5 2h2.2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /><circle cx="12" cy="13" r="3.4" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
          </button>
          <input ref={photo} type="file" accept="image/*" hidden onChange={async (e) => {
            const f = e.target.files?.[0]; e.target.value = "";
            if (!f) return;
            try { savePhotoQuery(await toSmallJpeg(f)); } catch { /* сторінка покаже вибір фото */ }
            router.push("/poshuk/foto"); window.dispatchEvent(new Event("sp-photo-q"));
          }} />
        </form>
        <a className="hphone" href={`tel:${PHONE}`} aria-label={`Зателефонувати ${PHONE_TXT}`}><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6.6 3.5h2.6l1.3 4.1-2 1.4a12 12 0 0 0 6.5 6.5l1.4-2 4.1 1.3v2.6a2 2 0 0 1-2.2 2A16.6 16.6 0 0 1 4.6 5.7a2 2 0 0 1 2-2.2z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg><span>{PHONE_TXT}</span></a>
        <Link className="favlink" href="/obrane" aria-label={`Обране${fv ? `: ${fv}` : ""}`}>
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 20.5s-7.5-4.4-7.5-10.1A4.4 4.4 0 0 1 12 7.6a4.4 4.4 0 0 1 7.5 2.8c0 5.7-7.5 10.1-7.5 10.1z" fill={fv ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg>
          {fv > 0 && <b>{fv}</b>}
        </Link>
        <Link className="cart" href="/koshyk"><span>Кошик</span> <b aria-label="товарів у кошику">{n}</b></Link>
        <button type="button" className="burger" aria-label={open ? "Закрити меню" : "Відкрити меню"} aria-expanded={open} aria-controls="mmenu" onClick={() => setOpen(!open)}>
          <i /><i />
        </button>
      </div>
    </header>
    {/* меню поза header: у header є backdrop-filter, який ламає position:fixed для вкладених елементів */}
      <div id="mmenu" className={`mmenu${open ? " open" : ""}`} hidden={!open}>
        <div className="wrap">
          <nav className="mm-main" aria-label="Мобільне меню">
            {NAV.map((l) => <Link key={l.href} href={l.href} onClick={() => setOpen(false)} aria-current={path?.startsWith(l.href) ? "page" : undefined}>{l.label}</Link>)}
            <Link href="/obrane" onClick={() => setOpen(false)}>Обране{fv ? ` · ${fv}` : ""}</Link>
            <Link href="/koshyk" onClick={() => setOpen(false)}>Кошик{n ? ` · ${n}` : ""}</Link>
            <a href={`tel:${PHONE}`}>{PHONE_TXT}</a>
          </nav>
          <div className="mm-kinds">
            <h4><Link href="/katalog" onClick={() => setOpen(false)}>Каталог</Link></h4>
            {KINDS.map(([c, name, slug]) => <Link key={c} href={`/katalog/${slug}`} onClick={() => setOpen(false)}><b>{c}</b>{name}</Link>)}
            <Link className="allser" href="/katalog/kolektsii" onClick={() => setOpen(false)}><b>K</b>Колекції</Link>
          </div>
        </div>
      </div>
    </>
  );
}
