"""
Task S2: the mock API must (a) give every answer the frontend needs and (b) match openapi.yaml exactly.
"""

import json
import os
import threading
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

import pytest

os.environ["MOCK_DELAY_MS"] = "0"
from mocks import mock_server  # noqa: E402
from tests.contract import check_response  # noqa: E402


@pytest.fixture(scope="module")
def base():
    server = ThreadingHTTPServer(("127.0.0.1", 0), mock_server.Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_address[1]}"
    server.shutdown()


def call(base, method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(base + path, data=data, method=method, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(request) as response:
            return response.status, json.loads(response.read()), response.headers
    except urllib.error.HTTPError as error:
        return error.code, json.loads(error.read()), error.headers


def contract_call(base, method, path, contract_path, body=None):
    status, data, headers = call(base, method, path, body)
    check_response(contract_path, method.lower(), status, data)   # fails if openapi.yaml disagrees
    return status, data, headers


def test_health(base):
    assert contract_call(base, "GET", "/health", "/health")[0] == 200


@pytest.mark.parametrize("text, level", [("We let users send money to family abroad.", "high"),
                                         ("An online tutoring marketplace for parents.", "medium"),
                                         ("We sell accounting software by subscription.", "low"),
                                         ("The business purpose is unclear to me.", "medium")])
def test_classify_levels(base, text, level):
    status, data, headers = contract_call(base, "POST", "/classify", "/classify", {"description": text})
    assert (status, data["risk_level"]) == (200, level)
    assert headers["X-Mock-Data"] == "true"


def test_classify_error_cases(base):
    for text, expected in [("trigger error500 please", 500), ("trigger ratelimit please", 429),
                           ("", 422), ("x" * 2001, 422), ("xyzzy qwerty asdf zxcv", 422)]:
        status, data, headers = contract_call(base, "POST", "/classify", "/classify", {"description": text})
        assert status == expected, text
        assert set(data["error"]) == {"code", "message", "request_id"}
    assert call(base, "POST", "/classify", {"description": "trigger ratelimit please"})[2]["Retry-After"] == "30"


def test_states_list_is_a_plain_array(base):
    status, data, _ = contract_call(base, "GET", "/states", "/states")
    assert status == 200 and isinstance(data, list) and len(data) >= 5


def test_state_details_nulls_and_not_found(base):
    assert contract_call(base, "GET", "/states/tx", "/states/{code}")[1]["code"] == "TX"
    wy = contract_call(base, "GET", "/states/WY", "/states/{code}")[1]      # missing fields are null, not errors
    assert wy["bond"] is None and wy["fees"] is None and wy["last_updated"] is None
    ny = contract_call(base, "GET", "/states/NY", "/states/{code}")[1]
    assert ny["bond"]["min"] is None and ny["bond"]["formula_text"]
    status, data, _ = contract_call(base, "GET", "/states/ZZ", "/states/{code}")
    assert (status, data["error"]["code"]) == (404, "state_not_found")
    assert call(base, "GET", "/states/TEXAS")[0] == 422


def test_ask_with_citations_and_state_filter(base):
    status, data, _ = contract_call(base, "POST", "/ask", "/ask", {"question": "What is the bond requirement?", "state": "ca"})
    assert (status, data["found"]) == (200, True) and data["citations"]
    assert {c["state"] for c in data["citations"]} == {"CA"}


def test_ask_license_question_and_notfound_trigger(base):
    status, data, _ = contract_call(base, "POST", "/ask", "/ask", {"question": "Does this activity require a money transmitter license? We send money.", "state": "TX"})
    assert (status, data["found"], len(data["citations"])) == (200, True, 2)
    status, data, _ = contract_call(base, "POST", "/ask", "/ask", {"question": "license notfound", "state": "TX"})
    assert data == {"found": False, "answer": None, "citations": []}


def test_ask_not_found_in_sources(base):
    status, data, _ = contract_call(base, "POST", "/ask", "/ask", {"question": "What is the weather today?"})
    assert (status, data) == (200, {"found": False, "answer": None, "citations": []})
    status, data, _ = contract_call(base, "POST", "/ask", "/ask", {"question": "What is the bond requirement?", "state": "MT"})
    assert data["found"] is False and data["citations"] == []     # a real state with no mock data


def test_ask_error_cases(base):
    expected = [({"question": "llmdown please"}, 502), ({"question": "error500 please"}, 500),
                ({"question": "ratelimit please"}, 429), ({"question": ""}, 422),
                ({"question": "bond?", "state": "ZZ"}, 422), ({"question": "bond?", "state": "Texas"}, 422)]
    for body, status in expected:
        assert contract_call(base, "POST", "/ask", "/ask", body)[0] == status, body
    assert contract_call(base, "POST", "/ask", "/ask", {"question": "llmdown"})[1]["error"]["code"] == "llm_unavailable"


def test_unknown_route_and_bad_json(base):
    assert call(base, "GET", "/nope")[0] == 404
    request = urllib.request.Request(base + "/classify", data=b"not json", method="POST")
    with pytest.raises(urllib.error.HTTPError) as caught:
        urllib.request.urlopen(request)
    assert caught.value.code == 422


def test_mock_texts_follow_the_wording_rule():
    """openapi.yaml: say "may require" / "likely", never "you need"."""
    import re
    banned = re.compile(r"\byou(?:'ll|\s+will)?\s+(?:need|must|have\s+to|are\s+required|should)\b", re.IGNORECASE)
    for path in mock_server.FIXTURES.glob("ask_*.json"):
        assert not banned.search(json.loads(path.read_text(encoding="utf-8")).get("answer") or ""), path.name
