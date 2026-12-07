"""Знімок каталогу в R2 для сторінок товарів (/p/…) і серій (/seriya/…).

Навіщо: роботи щодня відкривають тисячі різних сторінок, і кожна читала дані з Supabase (egress Free-плану).
Тепер сайт бере дані з R2 (snap/v1/…), а Supabase — лише запасний варіант.

Економно: спершу база рахує лише хеші (md5) усіх записів, і повністю вивантажуються тільки змінені.
Тому скрипт можна запускати щогодини — трафік бази мізерний.

Файли:  snap/v1/model/<slug>.json  = {model, variants}
        snap/v1/series/<ID>.json   = {s, models}   (models — з catalog_models, як на сайті)
        snap/v1/manifest.json      = {key: md5}
        snap/v1/ok.json            = {t, count}  — позначка свіжості (сайт ігнорує знімок, старший за 6 год)
"""
import datetime as dt
import json
from concurrent.futures import ThreadPoolExecutor

from common import db, env, r2

PREFIX = "snap/v1/"
SNAP = """
with snap as (
  select 'model/' || lower(m.slug) as k,
         json_build_object('model', row_to_json(m),
           'variants', coalesce((select json_agg(v order by v.price asc nulls last, v.sku)
                                 from variants v where v.model_code = m.code and v.is_active), '[]'::json))::text as j
  from models m where m.is_active
  union all
  select 'series/' || s.id,
         json_build_object('s', row_to_json(s),
           'models', coalesce((select json_agg(c order by c.sort)
                               from catalog_models c where c.series_id = s.id), '[]'::json))::text
  from series s
)
"""


def main() -> None:
    s3 = r2()
    if s3 is None:
        print("[skip] R2 не налаштовано")
        return
    bucket = env("R2_BUCKET")

    try:
        old = json.loads(s3.get_object(Bucket=bucket, Key=PREFIX + "manifest.json")["Body"].read())
    except Exception:
        old = {}

    with db() as conn, conn.cursor() as cur:
        cur.execute(SNAP + "select k, md5(j) from snap")
        new = dict(cur.fetchall())
        changed = [k for k, h in new.items() if old.get(k) != h]
        bodies = {}
        for i in range(0, len(changed), 500):
            cur.execute(SNAP + "select k, j from snap where k = any(%s)", (changed[i:i + 500],))
            bodies.update(dict(cur.fetchall()))

    def put(k: str) -> None:
        s3.put_object(Bucket=bucket, Key=PREFIX + k + ".json", Body=bodies[k].encode(),
                      ContentType="application/json; charset=utf-8")

    with ThreadPoolExecutor(16) as ex:
        list(ex.map(put, [k for k in changed if k in bodies]))

    stale = [k for k in old if k not in new]
    for i in range(0, len(stale), 1000):
        s3.delete_objects(Bucket=bucket, Delete={"Objects": [{"Key": PREFIX + k + ".json"} for k in stale[i:i + 1000]], "Quiet": True})

    s3.put_object(Bucket=bucket, Key=PREFIX + "manifest.json", Body=json.dumps(new).encode(), ContentType="application/json")
    s3.put_object(Bucket=bucket, Key=PREFIX + "ok.json",
                  Body=json.dumps({"t": dt.datetime.now(dt.timezone.utc).isoformat(), "count": len(new)}).encode(),
                  ContentType="application/json")
    print(f"[ok] записів {len(new)}, оновлено {len(bodies)}, видалено {len(stale)}")


if __name__ == "__main__":
    main()
