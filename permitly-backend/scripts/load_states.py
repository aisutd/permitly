"""
load_states.py
==============
Task B4: load the team's extraction data into Supabase (table "states").

  python scripts/load_states.py data/states.csv

The CSV needs these columns (empty cell = missing value = NULL):
  code,name,bond_min,bond_max,bond_formula_text,net_worth_min,net_worth_text,
  fee_application,fee_annual,fees_text,timeline,source_url,last_updated
Run it again any time: rows are upserted by state code.
"""

import csv
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import db  # noqa: E402

NUMBERS = {"bond_min", "bond_max", "net_worth_min", "fee_application", "fee_annual"}
COLUMNS = ["code", "name", "bond_min", "bond_max", "bond_formula_text", "net_worth_min", "net_worth_text",
           "fee_application", "fee_annual", "fees_text", "timeline", "source_url", "last_updated"]


def read_rows(path: str) -> list[dict]:
    with open(path, newline="", encoding="utf-8-sig") as file:
        reader = csv.DictReader(file)
        missing = [c for c in ("code", "name") if c not in (reader.fieldnames or [])]
        if missing:
            raise SystemExit(f"The CSV needs the columns: {missing}")
        rows = []
        for line, raw in enumerate(reader, start=2):
            row = {c: (raw.get(c) or "").strip() or None for c in COLUMNS}
            if not row["code"] or len(row["code"]) != 2 or not row["name"]:
                raise SystemExit(f"Line {line}: 'code' must be a 2-letter state code and 'name' must not be empty.")
            row["code"] = row["code"].upper()
            for key in NUMBERS:
                if row[key] is not None:
                    try:
                        row[key] = float(row[key].replace(",", "").replace("$", ""))
                    except ValueError:
                        raise SystemExit(f"Line {line}: '{key}' must be a number, got {raw.get(key)!r}.")
            rows.append(row)
    return rows


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python scripts/load_states.py data/states.csv")
    data = read_rows(sys.argv[1])
    db.get_client().table("states").upsert(data).execute()
    print(f"Loaded {len(data)} states into Supabase.")
