"""
db.py
=====
Supabase (Postgres) connection. The backend uses the SERVICE key, so keep it secret
(env variable only). If Supabase is not configured, everything here quietly does nothing,
so the API still runs on your laptop without a database.

Now:   request_logs (B8)
Next:  states / state_requirements (B4), document chunks with pgvector (B5)
"""

import logging
import threading

import config

log = logging.getLogger("permitly.db")

_client = None


def is_configured() -> bool:
    return bool(config.SUPABASE_URL and config.SUPABASE_SERVICE_KEY)


def get_client():
    """Create the Supabase client once and reuse it."""
    global _client
    if not is_configured():
        raise RuntimeError("SUPABASE_URL / SUPABASE_SERVICE_KEY are missing in the .env file.")
    if _client is None:
        from supabase import create_client  # imported here so the API starts even without the library

        _client = create_client(config.SUPABASE_URL, config.SUPABASE_SERVICE_KEY)
    return _client


def log_request(row: dict) -> None:
    """Save one request log row WITHOUT slowing the answer (runs in a background thread).
    A logging problem must never break a user request, so every error is swallowed."""
    if not (config.LOG_TO_SUPABASE and is_configured()):
        return

    def _insert() -> None:
        try:
            get_client().table("request_logs").insert(row).execute()
        except Exception as error:  # noqa: BLE001
            log.warning("Could not save request log to Supabase: %s", type(error).__name__)

    threading.Thread(target=_insert, daemon=True).start()


# ---------------------------------------------------------------------------
# Task B4: state extraction data (table "states", see supabase/schema.sql)
# ---------------------------------------------------------------------------
def merge_requirements(row, requirements):
    mapping = {
        "bond_min_usd": "bond_min",
        "bond_max_usd": "bond_max",
        "net_worth_min_usd": "net_worth_min",
        "application_fee_usd": "fee_application",
        "renewal_fee_usd": "fee_annual",
    }

    for req in requirements:
        field = mapping.get(req["field_name"])
        if field and req["value"] is not None:
            row[field] = req["value"]

    return row


def fetch_states() -> list[dict]:
    client = get_client()
    rows = client.table("states").select("*").order("code").execute().data or []
    requirements = client.table("state_requirements").select("*").execute().data or []

    return [
        merge_requirements(row, [
            req for req in requirements
            if req["state_code"] == row["code"]
        ])
        for row in rows
    ]


def fetch_state(code: str) -> dict | None:
    client = get_client()
    rows = client.table("states").select("*").eq("code", code.upper()).limit(1).execute().data or []

    if not rows:
        return None

    requirements = client.table("state_requirements").select("*").eq("state_code", code.upper()).execute().data or []

    return merge_requirements(rows[0], requirements)
