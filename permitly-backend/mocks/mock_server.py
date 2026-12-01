"""
mock_server.py
==============
Task S2: a FAKE Permitly API for the frontend. No backend, no model, no database, no API key.
Only the Python standard library is needed.

    python mocks/mock_server.py            ->  http://127.0.0.1:4010
    PORT=5000 MOCK_DELAY_MS=0 python mocks/mock_server.py

It serves the same URLs as the real API, so the frontend only changes the base URL:
    real:  http://127.0.0.1:8000        mock:  http://127.0.0.1:4010

All answers come from the JSON files in mocks/fixtures/. Special words in the request
trigger the error cases (see mocks/README.md, section "How to trigger each case").
The answers follow openapi.yaml (task S1); tests/test_mocks.py checks every one against it.
"""

import copy
import json
import os
import re
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

FIXTURES = Path(__file__).parent / "fixtures"
PORT = int(os.getenv("PORT", "4010"))
DELAY = float(os.getenv("MOCK_DELAY_MS", "300")) / 1000  # pretend the network is a bit slow
MAX_DESCRIPTION_CHARS = 2000


def fixture(name: str):
    with open(FIXTURES / f"{name}.json", encoding="utf-8") as f:
        return json.load(f)


def error_body(code: str, message: str, request_id: str) -> dict:
    return {"error": {"code": code, "message": message, "request_id": request_id}}


STATE_CODES = [s["code"] for s in fixture("states_list")]  # states that HAVE mock data
ALL_US_CODES = set("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split())


class Handler(BaseHTTPRequestHandler):
    server_version = "PermitlyMock/1.0"

    # ---------- helpers ----------
    def _send(self, status: int, body, headers: dict | None = None):
        payload = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Access-Control-Allow-Origin", "*")  # mock only: any frontend may call it
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Expose-Headers", "X-Request-ID, X-Mock-Data, Retry-After")
        self.send_header("X-Request-ID", "mock0000")
        self.send_header("X-Mock-Data", "true")  # so nobody mistakes this for the real API
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(payload)

    def _read_json(self):
        length = int(self.headers.get("Content-Length") or 0)
        try:
            data = json.loads(self.rfile.read(length) or b"{}")
            return data if isinstance(data, dict) else None
        except json.JSONDecodeError:
            return None

    def _common_errors(self, text: str, can_llm_fail: bool = False):
        """Special words that make a POST endpoint fail on purpose. Returns True if it answered."""
        low = text.lower()
        if "error500" in low:
            self._send(500, fixture("error_internal"))
        elif "ratelimit" in low:
            self._send(429, fixture("error_rate_limited"), {"Retry-After": "30"})
        elif can_llm_fail and "llmdown" in low:
            self._send(502, fixture("error_llm_unavailable"))  # openapi.yaml: /ask gives 502 when the LLM fails
        else:
            return False
        return True

    def log_message(self, fmt, *args):  # short log line
        print(f"[mock] {self.command} {self.path} -> {args[1] if len(args) > 1 else ''}")

    # ---------- routes ----------
    def do_OPTIONS(self):  # browser preflight (CORS)
        self._send(204, {})

    def do_GET(self):
        time.sleep(DELAY)
        path = urlparse(self.path).path.rstrip("/") or "/"
        if path == "/health":
            return self._send(200, fixture("health"))
        if path == "/states":
            return self._send(200, fixture("states_list"))       # a plain array, as in openapi.yaml
        match = re.fullmatch(r"/states/([^/]+)", path)
        if match:
            raw = match.group(1)
            if not re.fullmatch(r"[A-Za-z]{2}", raw):
                return self._send(422, error_body("invalid_input", "State code must be two letters, like TX.", "mock0422"))
            code = raw.upper()
            if code in STATE_CODES:
                return self._send(200, fixture(f"state_{code.lower()}"))
            body = fixture("state_not_found")
            body["error"]["message"] = f"No state with code {code}"
            return self._send(404, body)
        self._send(404, error_body("http_error", "Not Found", "mock0404"))

    def do_POST(self):
        path = urlparse(self.path).path.rstrip("/")
        data = self._read_json()
        if data is None:
            time.sleep(DELAY)
            return self._send(422, error_body("invalid_input", "The request body must be JSON.", "mock0422"))
        if path == "/classify":
            return self._classify(data)
        if path == "/ask":
            return self._ask(data)
        time.sleep(DELAY)
        self._send(404, error_body("http_error", "Not Found", "mock0404"))

    # ---------- POST /classify ----------
    def _classify(self, data: dict):
        time.sleep(DELAY)
        text = str(data.get("description", "")).strip()
        if not text:
            return self._send(422, error_body("invalid_input", "description must not be empty", "mock0422"))
        if len(text) > MAX_DESCRIPTION_CHARS:
            return self._send(422, error_body("invalid_input", f"Description is too long ({len(text)} characters, maximum {MAX_DESCRIPTION_CHARS}).", "mock0422"))
        if self._common_errors(text):
            return
        low = text.lower()
        if "xyzzy" in low:  # text the model cannot judge: a 422, because openapi.yaml has no "unknown" level
            return self._send(422, fixture("error_unreadable"))
        elif "unclear" in low:
            name = "classify_needs_review"
        elif "tutor" in low or "marketplace" in low:
            name = "classify_medium"
        elif "software" in low or "subscription" in low:
            name = "classify_low"
        else:
            name = "classify_high"
        self._send(200, fixture(name))

    # ---------- POST /ask ----------
    def _ask(self, data: dict):
        question = str(data.get("question", "")).strip()
        state = data.get("state")
        time.sleep(3.0 if "slowtest" in question.lower() else DELAY)  # slow answer: test the loading spinner
        if len(question) < 3:
            return self._send(422, error_body("invalid_input", "Question is empty or too short.", "mock0422"))
        if state is not None and str(state).strip().upper() not in ALL_US_CODES:
            return self._send(422, error_body("invalid_input", f"Unknown state code '{state}'. Use a two-letter code like TX.", "mock0422"))
        if self._common_errors(question, can_llm_fail=True):
            return

        low = question.lower()
        if "notfound" in low:
            name = "ask_not_found"
        elif "bond" in low or "slowtest" in low:
            name = "ask_bond"
        elif "net worth" in low:
            name = "ask_net_worth"
        elif "fee" in low or "cost" in low:
            name = "ask_fees"
        elif "licen" in low:
            name = "ask_license"
        else:
            name = "ask_not_found"

        # State filter (B5): with a state, citations must come from THAT state only.
        # A real state that has no mock data: nothing is retrieved -> "not found in sources" (+ a message).
        if state is not None and str(state).upper() not in STATE_CODES:
            name = "ask_state_no_data"
        body = fixture(name)
        if state is not None and body["citations"]:
            code = str(state).upper()
            for c in body["citations"]:
                c["state"] = code
                c["source_url"] = f"https://example.com/mock-statute/{code.lower()}"
                c["chunk_id"] = c["chunk_id"].replace("mock-tx-", f"mock-{code.lower()}-")
        self._send(200, body)


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"Permitly MOCK API running on http://127.0.0.1:{PORT}  (fake data, no backend needed)")
    print("Press Ctrl + C to stop.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
