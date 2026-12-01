"""
states.py
=========
Task B4: turn one row of the Supabase "states" table into the State shape of openapi.yaml.

Rule from the task list: a missing value is null, never an error.
bond / net_worth / fees are null when ALL of their numbers and text are missing.
"""


def _group(**values) -> dict | None:
    return values if any(v is not None for v in values.values()) else None


def row_to_state(row: dict) -> dict:
    def num(key):  # Postgres numeric can come back as string or Decimal; the API promises a number
        value = row.get(key)
        return None if value is None else float(value)

    return {
        "code": row["code"],
        "name": row["name"],
        "bond": _group(min=num("bond_min"), max=num("bond_max"), formula_text=row.get("bond_formula_text")),
        "net_worth": _group(min=num("net_worth_min"), text=row.get("net_worth_text")),
        "fees": _group(application=num("fee_application"), annual=num("fee_annual"), text=row.get("fees_text")),
        "timeline": row.get("timeline"),
        "source_url": row.get("source_url"),
        "last_updated": str(row["last_updated"]) if row.get("last_updated") else None,
    }
