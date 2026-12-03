"""Фото для фіда ChatGPT: копії в R2 (JPEG), віддаються з нашого домену /feed-img/…

Обробляє лише позиції з підтвердженими правами на фото (feed_review.photo_rights in ('own','confirmed')).
Без підтвердження прав нічого не завантажує.
Для кожного SKU: головне фото = фото цього варіанта (прив'язане до артикула), додаткові — до 4 фото того ж варіанта.
Технічна перевірка: доступність, формат (JPEG/PNG/WebP), цілісність, мінімальна сторона ≥ 500 px.
JPEG ≤ 1200 px, якість 82, білий фон для прозорих. Ключ = SHA-256 вмісту → однакові фото не дублюються.
Повторна обробка — лише якщо змінився набір фото (photo_hash).
"""
import concurrent.futures as cf
import hashlib
import io
import json
import os
import re
import time

import requests
from PIL import Image

from common import db, env, r2, save_step

LIMIT = int(env("PHOTO_LIMIT") or 6000)  # не більше N нових файлів за запуск
BUDGET_MIN = float(env("PHOTO_BUDGET_MIN") or 70)  # після цього нові SKU не беремо (решта — наступного запуску)
THREADS = 4


def stage_first() -> set:
    """SKU поточного/наступного етапу фіда — обробляються першими (список STAGE2_SKUS із коду сайту)."""
    p = os.path.join(os.path.dirname(__file__), "..", "..", "src", "lib", "feed", "openai.ts")
    m = re.search(r"STAGE2_SKUS = (\[.*?\]);", open(p, encoding="utf-8").read(), re.S)
    return set(json.loads(m.group(1))) if m else set()
MAX_EXTRA, SIDE, Q, MIN_SIDE = 4, 1200, 82, 500
S = requests.Session()
S.headers["User-Agent"] = "Mozilla/5.0 (compatible; SvitloPlazaFeed/1.0)"


def convert(raw: bytes) -> bytes:
    im = Image.open(io.BytesIO(raw)); im.verify()
    im = Image.open(io.BytesIO(raw))
    if im.format not in ("JPEG", "PNG", "WEBP"):
        raise ValueError("format")
    if min(im.size) < MIN_SIDE:
        raise ValueError("small")
    if im.mode in ("RGBA", "LA", "P"):
        im = im.convert("RGBA"); bg = Image.new("RGB", im.size, "white"); bg.paste(im, mask=im.split()[-1]); im = bg
    else:
        im = im.convert("RGB")
    im.thumbnail((SIDE, SIDE))
    out = io.BytesIO(); im.save(out, "JPEG", quality=Q, optimize=True, progressive=True)
    return out.getvalue()


def process(s3, bucket, sku, main, extras, old_hash, st):
    srcs = [main] + [u for u in (extras or []) if u and u != main][:MAX_EXTRA]
    h = hashlib.sha256("\n".join(srcs).encode()).hexdigest()[:16]
    if h == old_hash:
        return None
    keys = []
    for i, u in enumerate(srcs):
        try:
            r = S.get(u, timeout=30); r.raise_for_status()
            jpg = convert(r.content)
            key = "h/" + hashlib.sha256(jpg).hexdigest()[:40] + ".jpg"
            try:
                s3.head_object(Bucket=bucket, Key=key); st["reused"] += 1
            except Exception:  # noqa: BLE001
                s3.put_object(Bucket=bucket, Key=key, Body=jpg, ContentType="image/jpeg",
                              CacheControl="public, max-age=31536000, immutable")
                st["uploaded"] += 1
            keys.append(key)
        except Exception as e:  # noqa: BLE001
            reason = str(e)[:20] if isinstance(e, ValueError) else type(e).__name__
            st["failed"] += 1; st["reasons"][reason] = st["reasons"].get(reason, 0) + 1
            if i == 0:
                break  # без головного фото додаткові не потрібні
    return sku, main, keys, h


def main():
    s3 = r2()
    if s3 is None:
        print("[skip] R2 не налаштовано"); save_step("photos", {"skipped": "r2"}); return
    bucket = env("R2_BUCKET")
    st = {"skus": 0, "uploaded": 0, "reused": 0, "failed": 0, "reasons": {}, "left": 0}
    first = stage_first()
    deadline = time.time() + BUDGET_MIN * 60
    with db() as con, con.cursor() as cur:
        if env("SUPPLIER_PHOTO_RIGHTS") == "confirmed":  # права підтверджено для всього джерела
            cur.execute("update feed_review set photo_rights='confirmed', updated_at=now() where source='supplier' and photo_rights='pending'")
            con.commit()
        cur.execute(
            "select r.sku, v.photo, v.photos, r.photo_hash, r.priority from feed_review r join variants v on v.sku=r.sku "
            "where r.photo_rights in ('own','confirmed') and r.status <> 'excluded' and v.is_active and v.photo is not null")
        rows = sorted(cur.fetchall(), key=lambda x: (x[0] not in first, x[4], x[0]))
    todo = iter(rows)
    with cf.ThreadPoolExecutor(THREADS) as ex:
        futs = set()
        while True:
            while len(futs) < THREADS * 2 and time.time() < deadline and st["uploaded"] < LIMIT:
                nxt = next(todo, None)
                if nxt is None:
                    break
                futs.add(ex.submit(process, s3, bucket, nxt[0], nxt[1], nxt[2], nxt[3], st))
            if not futs:
                break
            done, futs = cf.wait(futs, return_when=cf.FIRST_COMPLETED)
            for f in done:
                res = f.result()
                if not res:
                    continue
                sku, main, keys, h = res
                ok = bool(keys)  # головне фото обробляється першим; якщо воно не вдалось — keys порожній
                with db() as con, con.cursor() as cur:
                    cur.execute(
                        "update feed_review set main_photo_src=%s, main_photo_path=%s, extra_photo_paths=%s, photo_hash=%s, "
                        "photo_match=%s, checked_at=now(), updated_at=now(), "
                        "exclude_reason = case when %s then null else 'немає придатного головного фото' end where sku=%s",
                        (main, ("/feed-img/" + keys[0]) if ok else None, ["/feed-img/" + k for k in keys[1:]] if ok else None,
                         h, "auto_sku" if ok else "none", ok, sku))
                st["skus"] += 1
                if st["skus"] % 100 == 0:
                    print(f"[progress] {st['skus']} SKU, файлів {st['uploaded']}", flush=True)
    st["left"] = sum(1 for _ in todo)
    save_step("photos", st)
    print(json.dumps(st, ensure_ascii=False))


if __name__ == "__main__":
    main()
