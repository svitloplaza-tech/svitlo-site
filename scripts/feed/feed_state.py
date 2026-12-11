"""Знімок придатних позицій для сайту: R2 → state/feed-state.json (приватний об'єкт, читає лише Worker сайту).

Містить тільки те, що потрібно фіду: SKU, шлях головного/додаткових JPEG на нашому домені, час підтвердження наявності.
Жодних джерел, адрес постачальника чи внутрішніх цін.
Позиція потрапляє у знімок, якщо: права на фото підтверджені, є головне фото, не виключена,
у джерелі є в наявності і це підтверджено не пізніше ніж 48 год тому.
"""
import json
from datetime import datetime, timezone

from common import db, r2, save_step


def main():
    s3 = r2()
    with db() as con, con.cursor() as cur:
        cur.execute(
            "select r.sku, r.priority, r.main_photo_path, coalesce(r.extra_photo_paths, '{}'), r.stock_confirmed_at, "
            "v.model_code, m.kind_code, "
            "(select count(*) from jsonb_object_keys(case when jsonb_typeof(v.specs)='object' then v.specs else '{}'::jsonb end)) "
            "+ coalesce(cardinality(r.extra_photo_paths), 0) + (case when coalesce(m.description, '') <> '' then 2 else 0 end) "
            "from feed_review r join variants v on v.sku=r.sku join models m on m.code=v.model_code "
            "where r.source='supplier' and r.status <> 'excluded' and r.photo_rights='confirmed' and r.main_photo_path is not null "
            "and r.stock_state='in_stock' and r.stock_confirmed_at > now() - interval '48 hours' "
            "and v.is_active and m.is_active and v.price > 0 order by r.priority, r.sku")
        items = {sku: {"p": pr, "img": img, "extra": list(ex), "stock_at": at.isoformat(), "m": mc, "k": kc, "q": int(q or 0)}
                 for sku, pr, img, ex, at, mc, kc, q in cur.fetchall()}
        cur.execute("select count(*) filter (where stock_state='in_stock'), count(*) filter (where photo_rights='confirmed'), "
                    "count(*) filter (where main_photo_path is not null), max(stock_confirmed_at) from feed_review where source='supplier'")
        in_stock, rights, photos, last = cur.fetchone()
    state = {"generated_at": datetime.now(timezone.utc).isoformat(), "items": items,
             "stats": {"supplier_in_stock": in_stock, "rights_confirmed": rights, "with_photo": photos,
                       "eligible": len(items), "last_stock_at": last.isoformat() if last else None}}
    save_step("state", state["stats"] | {"generated_at": state["generated_at"]})
    if s3 is None:
        print("[skip] R2 не налаштовано — знімок не завантажено"); return
    from common import env
    s3.put_object(Bucket=env("R2_BUCKET"), Key="state/feed-state.json", Body=json.dumps(state).encode(),
                  ContentType="application/json", CacheControl="no-store")
    print(json.dumps(state["stats"], ensure_ascii=False))


if __name__ == "__main__":
    main()
