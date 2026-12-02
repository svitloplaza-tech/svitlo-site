"""Щоденна синхронізація наявності й цін позицій джерела (постачальника).

Що робить:
  1. Бере активні варіанти джерела FEED_SOURCE (значення колонки variants.supplier — задається секретом).
  2. Читає сторінку товару джерела (variants.url_supplier): кількість по SKU і роздрібну ціну.
     Повільно і чемно: 3 потоки, паузи, повтори при тимчасових помилках.
  3. Якщо помилок > 20 % — НІЧОГО не змінює (захист від збою джерела).
  4. Оновлює наявність (як щотижнева задача) і ціну (зміна більш ніж удвічі — не застосовується).
  5. Записує у feed_review: stock_state, stock_qty, stock_confirmed_at (лише для успішно прочитаних сторінок).

Правило: кількість > 0 → «В наявності»; 0 і очікується → «Очікується»; інакше «Немає в наявності».
Адреси сторінок і назва джерела в журнал не потрапляють.
"""
import concurrent.futures as cf
import json
import random
import re
import time

import requests

from common import db, env, save_step

SOURCE = env("FEED_SOURCE", required=True)
DRY = env("DRY_RUN") == "1"
LIMIT = int(env("SYNC_LIMIT") or 0)
BUDGET_MIN = float(env("SYNC_BUDGET_MIN") or 55)  # після цього часу нові сторінки не читаємо; непрочитані лишаються як були
# Права на фото джерела підтверджуються власником один раз для всього джерела (змінна GitHub SUPPLIER_PHOTO_RIGHTS=confirmed)
RIGHTS = "confirmed" if env("SUPPLIER_PHOTO_RIGHTS") == "confirmed" else "pending"
S = requests.Session()
S.headers["User-Agent"] = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"


DEADLINE = time.time() + BUDGET_MIN * 60
STATS = {"done": 0, "throttled": 0}


def read(row):
    sku, url = row
    if time.time() > DEADLINE:
        return sku, {"state": "skipped"}
    try:
        return _read(sku, url)
    finally:
        STATS["done"] += 1
        if STATS["done"] % 250 == 0:
            print(f"[progress] {STATS['done']} сторінок, обмежень частоти {STATS['throttled']}", flush=True)


def _read(sku, url):
    for a in range(4):
        try:
            time.sleep(random.uniform(0.4, 1.0))
            r = S.get(url, timeout=30)
            if r.status_code == 404:
                return sku, {"state": "removed"}
            if r.status_code in (429, 503):
                STATS["throttled"] += 1
                time.sleep(10 * (a + 1)); continue
            r.raise_for_status()
            st = re.search(r"var stocks = (\[.*?\]);", r.text, re.S)
            if not st:
                return sku, {"state": "error"}
            stocks = json.loads(st.group(1))
            qty = sum(int(s.get("quantity") or 0) for s in stocks)
            exp = any(s.get("expected_at") for s in stocks)
            pr = re.search(r'itemprop="price" content="([\d.]+)"', r.text) or re.search(r'"price":\s*([\d.]+)', r.text)
            return sku, {"state": "in_stock" if qty > 0 else ("expected" if exp else "out_of_stock"), "qty": qty,
                         "price": round(float(pr.group(1))) if pr else None}
        except Exception:  # noqa: BLE001
            time.sleep(3 * (a + 1))
    return sku, {"state": "error"}


def main():
    # 1) список позицій (з'єднання з базою не тримаємо відкритим під час читання сайту джерела)
    with db() as con, con.cursor() as cur:
        cur.execute("select v.sku, v.url_supplier, v.model_code, v.price, v.old_price, v.availability, v.in_stock "
                    "from variants v where v.is_active and v.supplier = %s and v.url_supplier is not null order by v.sku", (SOURCE,))
        rows = cur.fetchall()
    if LIMIT:
        rows = rows[:LIMIT]
    cur_by = {r[0]: r for r in rows}
    # 2) читання сторінок джерела
    t0 = time.time()
    with cf.ThreadPoolExecutor(3) as ex:
        res = dict(ex.map(read, [(r[0], r[1]) for r in rows]))
    skipped = sum(1 for x in res.values() if x["state"] == "skipped")
    res = {k: x for k, x in res.items() if x["state"] != "skipped"}
    errors = sum(1 for x in res.values() if x["state"] == "error")
    summary = {"checked": len(res), "skipped_time": skipped, "throttled": STATS["throttled"], "errors": errors,
               "minutes": round((time.time() - t0) / 60, 1), "appeared": 0, "disappeared": 0, "price_up": 0, "price_down": 0,
               "price_suspicious": 0, "removed": 0, "applied": False}
    if not res or errors > 0.2 * len(res):
        summary["stop"] = "помилок > 20 % — змін не внесено"
        save_step("stock", summary); print(json.dumps(summary, ensure_ascii=False)); raise SystemExit(2)
    # 3) запис змін одним блоком
    with db() as con, con.cursor() as cur:
        for sku, x in res.items():
            _, _, model, price, old, avail, ins = cur_by[sku]
            if x["state"] == "error":
                continue
            if x["state"] == "removed":
                summary["removed"] += 1
            else:
                a = {"in_stock": "В наявності", "expected": "Очікується", "out_of_stock": "Немає в наявності"}[x["state"]]
                s = x["state"] == "in_stock"
                if a != avail or s != ins:
                    summary["appeared" if s else "disappeared"] += 1
                    if not DRY:
                        cur.execute("update variants set availability=%s, in_stock=%s, updated_at=now() where sku=%s", (a, s, sku))
                p = x.get("price")
                if p and price and p != price:
                    if p > 2 * price or p * 2 < price:
                        summary["price_suspicious"] += 1  # не застосовуємо
                    else:
                        summary["price_up" if p > price else "price_down"] += 1
                        if not DRY:
                            cur.execute("update variants set price=%s, price_supplier=%s, "
                                        "old_price = case when old_price is not null and %s >= old_price then null else old_price end, "
                                        "updated_at=now() where sku=%s", (p, p, p, sku))
            if not DRY:
                cur.execute(
                    "insert into feed_review (sku, model_code, source, priority, stock_state, stock_qty, stock_confirmed_at, photo_rights, updated_at) "
                    "values (%s,%s,'supplier',%s,%s,%s, now(), %s, now()) "
                    "on conflict (sku) do update set stock_state=excluded.stock_state, stock_qty=excluded.stock_qty, "
                    "priority=excluded.priority, stock_confirmed_at=now(), updated_at=now(), "
                    "photo_rights = case when feed_review.photo_rights='pending' then excluded.photo_rights else feed_review.photo_rights end",
                    (sku, model, 1 if x["state"] == "in_stock" else 4, x["state"], x.get("qty"), RIGHTS))
        if DRY:
            con.rollback()
        else:
            con.commit(); summary["applied"] = True
        cur.execute("select count(*) from feed_review where source='supplier' and stock_state='in_stock' "
                    "and stock_confirmed_at > now() - interval '48 hours'")
        summary["supplier_in_stock_fresh"] = cur.fetchone()[0]
    save_step("stock", summary)
    print(json.dumps(summary, ensure_ascii=False))


if __name__ == "__main__":
    main()
