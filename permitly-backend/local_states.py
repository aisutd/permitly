"""
local_states.py
===============
State licensing data from the team's verified answer keys (data/state_answer_keys/*.json).

/states uses Supabase when it is configured. Without Supabase, the API serves these files
instead, so the map works on a laptop with no database.

Each answer key becomes one row with the same columns as the Supabase "states" table
(supabase/schema.sql), so states.row_to_state works on it unchanged. To put the same data
into Supabase:  python scripts/load_states.py data/states.csv  after  python local_states.py
"""

import csv
import json
from pathlib import Path

KEYS_DIR = Path(__file__).resolve().parent / "data" / "state_answer_keys"
CSV_PATH = Path(__file__).resolve().parent / "data" / "states.csv"

COLUMNS = ["code", "name", "bond_min", "bond_max", "bond_formula_text", "net_worth_min", "net_worth_text",
           "fee_application", "fee_annual", "fees_text", "timeline", "source_url", "last_updated"]

STATE_NAMES = {"CA": "California", "DE": "Delaware", "FL": "Florida", "IL": "Illinois",
               "KY": "Kentucky", "TX": "Texas", "WA": "Washington"}

# Official statute pages. California has no verified link yet, so it stays empty.
SOURCE_URLS = {
    "DE": "https://delcode.delaware.gov/title5/c023/sc02/index.html",
    "FL": "https://www.leg.state.fl.us/Statutes/index.cfm?App_mode=Display_Statute&URL=0500-0599/0560/0560.html",
    "IL": "https://www.ilga.gov/legislation/ILCS/details?ActID=4549&SeqEnd=2500000&SeqStart=1500000",
    "KY": "https://apps.legislature.ky.gov/law/statutes/chapter.aspx?id=38627",
    "TX": "https://statutes.capitol.texas.gov/Docs/FI/htm/FI.152.htm",
    "WA": "https://app.leg.wa.gov/rcw/default.aspx?cite=19.230&full=true",
}


def _sentences(*parts):
    text = " ".join(p.strip().rstrip(".") + "." for p in parts if p and p.strip())
    return text or None


def answer_key_to_row(data: dict) -> dict:
    info, fields = data["record_info"], data["fields"]
    code = info["state"].upper()

    def value(name):
        return (fields.get(name) or {}).get("value")

    def note(name):
        return ((fields.get(name) or {}).get("note") or "").strip() or None

    days = value("decision_days")
    renewal_note = note("renewal_fee_usd")
    return {
        "code": code,
        "name": STATE_NAMES.get(code, code),
        "bond_min": value("bond_min_usd"),
        "bond_max": value("bond_max_usd"),
        "bond_formula_text": note("bond_structure") or note("bond_min_usd"),
        "net_worth_min": value("net_worth_min_usd"),
        "net_worth_text": note("net_worth_structure") or note("net_worth_min_usd"),
        "fee_application": value("application_fee_usd"),
        "fee_annual": value("renewal_fee_usd"),
        "fees_text": _sentences(note("application_fee_usd"), renewal_note and f"Renewal: {renewal_note}"),
        "timeline": _sentences(days and f"{days} days after the application is complete", note("decision_days")),
        "source_url": SOURCE_URLS.get(code),
        "last_updated": info.get("source_date"),
    }


def fetch_states() -> list[dict]:
    rows = [answer_key_to_row(json.loads(p.read_text(encoding="utf-8"))) for p in KEYS_DIR.glob("*.json")]
    return sorted(rows, key=lambda r: r["code"])


def fetch_state(code: str) -> dict | None:
    return next((r for r in fetch_states() if r["code"] == code.upper()), None)


def write_csv(path: Path = CSV_PATH) -> int:
    """Write the rows in the CSV format scripts/load_states.py loads into Supabase."""
    rows = fetch_states()
    with open(path, "w", newline="", encoding="utf-8") as file:
        writer = csv.DictWriter(file, fieldnames=COLUMNS)
        writer.writeheader()
        writer.writerows({k: "" if v is None else v for k, v in row.items()} for row in rows)
    return len(rows)


if __name__ == "__main__":
    print(f"Wrote {write_csv()} states to {CSV_PATH}")
