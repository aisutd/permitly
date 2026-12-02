"""Task B4: GET /states and /states/{code}, using a fake database (no Supabase needed)."""

from decimal import Decimal

import pytest

import db
import local_states
from tests.contract import check_response

ROWS = [
    {"code": "TX", "name": "Texas", "bond_min": Decimal("300000"), "bond_max": Decimal("2000000"),
     "bond_formula_text": None, "net_worth_min": Decimal("100000"), "net_worth_text": "Minimum net worth.",
     "fee_application": Decimal("1000"), "fee_annual": None, "fees_text": None,
     "timeline": "About 90 days", "source_url": "https://example.gov/tx", "last_updated": "2026-11-01"},
    # almost everything missing: must come back as nulls, never as an error
    {"code": "WY", "name": "Wyoming", "bond_min": None, "bond_max": None, "bond_formula_text": None,
     "net_worth_min": None, "net_worth_text": None, "fee_application": None, "fee_annual": None, "fees_text": None,
     "timeline": None, "source_url": None, "last_updated": None},
    # formula-based bond: only text, no numbers
    {"code": "NY", "name": "New York", "bond_min": None, "bond_max": None, "bond_formula_text": "Formula-based; see source",
     "net_worth_min": None, "net_worth_text": None, "fee_application": None, "fee_annual": None, "fees_text": None,
     "timeline": None, "source_url": "https://example.gov/ny", "last_updated": "2026-10-20"},
]


@pytest.fixture()
def fake_db(monkeypatch):
    monkeypatch.setattr(db, "is_configured", lambda: True)
    monkeypatch.setattr(db, "fetch_states", lambda: ROWS)
    monkeypatch.setattr(db, "fetch_state", lambda code: next((r for r in ROWS if r["code"] == code.upper()), None))


def test_list_states_matches_contract(client, fake_db):
    response = client.get("/states")
    assert response.status_code == 200
    data = response.json()
    check_response("/states", "get", 200, data)
    assert [s["code"] for s in data] == ["TX", "WY", "NY"]


def test_numbers_are_numbers_and_missing_values_are_null(client, fake_db):
    tx = client.get("/states/tx").json()          # code is case-insensitive
    check_response("/states/{code}", "get", 200, tx)
    assert tx["bond"] == {"min": 300000.0, "max": 2000000.0, "formula_text": None}
    assert tx["fees"] == {"application": 1000.0, "annual": None, "text": None}
    wy = client.get("/states/WY").json()
    check_response("/states/{code}", "get", 200, wy)
    assert wy["bond"] is None and wy["net_worth"] is None and wy["fees"] is None and wy["timeline"] is None
    ny = client.get("/states/NY").json()
    assert ny["bond"] == {"min": None, "max": None, "formula_text": "Formula-based; see source"}


def test_unknown_state_is_404(client, fake_db):
    response = client.get("/states/ZZ")
    assert response.status_code == 404
    check_response("/states/{code}", "get", 404, response.json())
    assert response.json()["error"]["code"] == "state_not_found"


def test_bad_code_is_422(client, fake_db):
    for bad in ("T", "TEXAS", "T1"):
        response = client.get(f"/states/{bad}")
        assert response.status_code == 422 and response.json()["error"]["code"] == "invalid_input"


def test_no_database_gives_clean_503(client, monkeypatch):
    monkeypatch.setattr(db, "is_configured", lambda: False)
    monkeypatch.setattr(local_states, "fetch_states", lambda: [])
    response = client.get("/states")
    assert response.status_code == 500 and response.json()["error"]["code"] == "database_unavailable"
    check_response("/states", "get", 500, response.json())


def test_no_database_serves_local_answer_keys(client, monkeypatch):
    monkeypatch.setattr(db, "is_configured", lambda: False)
    rows = client.get("/states").json()
    assert {"CA", "DE", "FL", "IL", "KY", "TX", "WA"} <= {r["code"] for r in rows}
    check_response("/states", "get", 200, rows)

    response = client.get("/states/de")
    assert response.status_code == 200
    delaware = response.json()
    assert delaware["name"] == "Delaware"
    assert delaware["bond"]["min"] == 100000 and delaware["bond"]["max"] == 500000
    assert delaware["fees"]["application"] == 172.5 and delaware["fees"]["annual"] == 230
    assert delaware["source_url"].startswith("https://delcode.delaware.gov/")
    check_response("/states/{code}", "get", 200, delaware)
