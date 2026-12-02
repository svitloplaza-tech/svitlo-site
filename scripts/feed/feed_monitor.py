"""Щоденний контроль фіда ChatGPT і звіт у Telegram (якщо налаштовано).

Перевіряє робочий фід: CSV, обов'язкові поля, унікальність item_id, формат цін, вибірково 50 фото і 50 сторінок товарів.
Додає лічильники кроків (наявність, фото, знімок) і віддає код помилки при критичних проблемах —
GitHub надішле лист про невдалий запуск навіть без Telegram.
"""
import csv
import io
import json
import random
import re
from datetime import datetime, timezone

import requests

from common import env, load_step, telegram

FEED = env("FEED_URL") or "https://www.svitloplaza.store/openai-feed.csv"
REQ = ["item_id", "title", "description", "url", "brand", "seller_name", "image_url", "availability", "price", "target_countries", "store_country"]
UA = {"User-Agent": "Mozilla/5.0 (compatible; SvitloPlazaFeedMonitor/1.0)"}


def main():
    crit, warn = [], []
    r = requests.get(FEED, headers=UA, timeout=60)
    if r.status_code != 200:
        crit.append(f"фід HTTP {r.status_code}")
        rows = []
    else:
        r.encoding = "utf-8"
        rows = list(csv.DictReader(io.StringIO(r.text)))
    ids = [x["item_id"] for x in rows]
    miss = sum(1 for x in rows for k in REQ if not x.get(k))
    badp = sum(1 for x in rows if not re.fullmatch(r"\d+\.\d{2} UAH", x.get("price", "")))
    if not rows: crit.append("фід порожній")
    if len(ids) != len(set(ids)): crit.append("дублікати item_id")
    if miss: crit.append(f"порожні обов'язкові поля: {miss}")
    if badp: crit.append(f"неправильний формат ціни: {badp}")
    av = {}
    for x in rows: av[x["availability"]] = av.get(x["availability"], 0) + 1

    def check(urls, kind):
        bad = 0
        for u in random.sample(urls, min(50, len(urls))):
            try:
                h = requests.head(u, headers=UA, timeout=20, allow_redirects=True)
                ok = h.status_code == 200 and (kind != "img" or h.headers.get("content-type", "").startswith("image/jpeg"))
            except Exception:  # noqa: BLE001
                ok = False
            bad += 0 if ok else 1
        return bad
    bad_img = check([x["image_url"] for x in rows], "img") if rows else 0
    bad_url = check(list({x["url"] for x in rows}), "page") if rows else 0
    if bad_img: (crit if bad_img > 2 else warn).append(f"недоступні фото у вибірці: {bad_img}/50")
    if bad_url: (crit if bad_url > 2 else warn).append(f"недоступні сторінки у вибірці: {bad_url}/50")

    stock, photos, state = load_step("stock"), load_step("photos"), load_step("state")
    if stock.get("stop"): crit.append("синхронізація наявності зупинена: " + stock["stop"])
    now = datetime.now(timezone.utc).strftime("%d.%m %H:%M UTC")
    lines = [f"Фід ChatGPT — {now}",
             f"У фіді: {len(rows)} (в наявності {av.get('in_stock', 0)}, під замовлення {av.get('backorder', 0)})",
             f"Постачальник: перевірено {stock.get('checked', '—')}, помилок {stock.get('errors', '—')}, з'явилось {stock.get('appeared', '—')}, "
             f"зникло {stock.get('disappeared', '—')}, цін ↑{stock.get('price_up', '—')} ↓{stock.get('price_down', '—')}, "
             f"підозрілих {stock.get('price_suspicious', '—')}, знято {stock.get('removed', '—')}",
             f"Свіжа наявність (≤48 год): {stock.get('supplier_in_stock_fresh', '—')}",
             f"Фото: нових {photos.get('uploaded', '—')}, повтор {photos.get('reused', '—')}, помилок {photos.get('failed', '—')}",
             f"Придатні у знімку: {state.get('eligible', '—')} (права підтверджено: {state.get('rights_confirmed', '—')})"]
    if warn: lines.append("Увага: " + "; ".join(warn))
    if crit: lines.insert(0, "🔴 КРИТИЧНО: " + "; ".join(crit))
    text = "\n".join(lines)
    print(text)
    telegram(text)
    if crit:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
