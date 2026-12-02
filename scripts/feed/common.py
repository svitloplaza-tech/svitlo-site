"""Спільне для автоматизації фіда ChatGPT (GitHub Actions).

Секрети беруться лише зі змінних середовища (GitHub Secrets) і ніде не друкуються.
У журнали не пишемо адрес джерел, назв джерел і внутрішніх цін — лише лічильники.
"""
import json
import os
import sys
import urllib.parse
import urllib.request

STATE_DIR = os.path.join(os.path.dirname(__file__), "..", "out", "feed")
os.makedirs(STATE_DIR, exist_ok=True)


def env(name: str, required: bool = False) -> str:
    v = os.environ.get(name, "").strip()
    if required and not v:
        print(f"[skip] не задано {name}")
        sys.exit(0)  # відсутній секрет не валить увесь процес
    return v


def db():
    import psycopg  # pip install "psycopg[binary]"
    return psycopg.connect(env("FEED_DATABASE_URL", required=True), autocommit=False)


def r2():
    """Клієнт R2 (S3 API) з ключем, обмеженим одним бакетом. None — якщо ключі не задані."""
    if not (env("R2_ACCOUNT_ID") and env("R2_ACCESS_KEY_ID") and env("R2_SECRET_ACCESS_KEY") and env("R2_BUCKET")):
        return None
    import boto3
    return boto3.client(
        "s3",
        endpoint_url=f"https://{env('R2_ACCOUNT_ID')}.r2.cloudflarestorage.com",
        aws_access_key_id=env("R2_ACCESS_KEY_ID"),
        aws_secret_access_key=env("R2_SECRET_ACCESS_KEY"),
        region_name="auto",
    )


def save_step(name: str, data: dict) -> None:
    with open(os.path.join(STATE_DIR, f"{name}.json"), "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1, default=str)


def load_step(name: str) -> dict:
    p = os.path.join(STATE_DIR, f"{name}.json")
    return json.load(open(p, encoding="utf-8")) if os.path.exists(p) else {}


def telegram(text: str) -> None:
    """Надсилає повідомлення, якщо Telegram налаштовано; інакше мовчки пропускає."""
    tok, chat = env("TELEGRAM_BOT_TOKEN"), env("TELEGRAM_CHAT_ID")
    if not (tok and chat):
        print("[info] Telegram не налаштовано — звіт лише в журналі")
        return
    data = urllib.parse.urlencode({"chat_id": chat, "text": text[:4000], "disable_web_page_preview": "true"}).encode()
    try:
        urllib.request.urlopen(f"https://api.telegram.org/bot{tok}/sendMessage", data=data, timeout=20)
    except Exception as e:  # noqa: BLE001
        print("[warn] Telegram не відповів:", type(e).__name__)
