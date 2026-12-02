# Permitly mock API (Task S2)

A fake copy of the Permitly API so the frontend can be built and demoed **with no backend running**:
no Python model, no database, no LLM key. It only needs Python 3 (standard library, nothing to install).

## Run it
```
python mocks/mock_server.py
```
It starts on http://127.0.0.1:4010. Stop it with `Ctrl + C`.
Options: `PORT=5000` (other port), `MOCK_DELAY_MS=0` (no fake delay; default is 300 ms).

## Point the frontend at it
The mock uses the same URLs as the real API, so the only change is the base URL:
```
real API:  http://127.0.0.1:8000
mock API:  http://127.0.0.1:4010
```
Example (Vite; for Next.js use `process.env.NEXT_PUBLIC_API_BASE`):
```js
const API_BASE = import.meta.env.VITE_API_BASE ?? "http://127.0.0.1:8000";
// .env.local while building:  VITE_API_BASE=http://127.0.0.1:4010
```
Every mock answer has the header `X-Mock-Data: true`.

If you prefer no server at all, import the JSON files in `mocks/fixtures/` directly (for example with MSW).

## IMPORTANT: the data is fake
State numbers, sections and answers are placeholders for building the UI. They are **not legal data**.
Source links point to `example.com/mock-statute/...` on purpose. Never show them to real users.

## Endpoints and answer shapes
They follow `openapi.yaml` (task S1). `tests/test_mocks.py` checks every mock answer against it,
so if the contract changes and a fixture does not, the test fails.

| Method | Path | Fixture files |
|---|---|---|
| GET | `/health` | health.json |
| POST | `/classify` | classify_high / medium / low / needs_review.json |
| GET | `/states` | states_list.json (a plain array) |
| GET | `/states/{code}` | state_tx / ca / ny / fl / wa / wy.json, state_not_found.json |
| POST | `/ask` | ask_bond / net_worth / fees / license / not_found / state_no_data.json |

- **/classify**: `risk_level` is `low`, `medium` or `high`; `probability` 0 to 1; `reasons` is a list of readable strings.
  Extra fields (`probabilities`, `top_reasons`, `similar_examples`, `needs_review`, `warnings`) are also sent, as in the real backend.
- **/states/{code}**: `bond`, `net_worth`, `fees` are objects or `null`; `timeline` is text or `null`. `NY` has a formula-based bond
  (numbers null, text set) and `WY` is almost all `null`, to test null handling.
- **/ask**: `{"found", "answer", "citations": [{"state", "section", "source_url", "chunk_id", "retrieval_date"}]}`.
  **"Not found in sources" is a normal 200**: `{"found": false, "answer": null, "citations": []}`.
  The real backend may add a `message` field saying why (for example a state with no data).
- **Errors**: `{"error": {"code", "message", "request_id"}}` with `invalid_input` (422), `rate_limited` (429, `Retry-After`),
  `llm_unavailable` (502, only `/ask`), `internal_error` (500), `state_not_found` (404).

## How to trigger each case

| You want | Send |
|---|---|
| high / medium / low | `/classify` text: nothing special = high; `tutor` or `marketplace` = medium; `software` or `subscription` = low |
| needs_review with warnings | `/classify` text containing `unclear` |
| 422 invalid input | `/classify` with empty text, text over 2000 characters, or text containing `xyzzy` (model cannot judge it); `/ask` with empty question or `state: "ZZ"` / `"Texas"`; `GET /states/TEXAS` |
| 500 server error | `/classify` or `/ask` text containing `error500` |
| 429 rate limit | text containing `ratelimit` |
| 502 AI service down | `/ask` question containing `llmdown` |
| answer with citations | `/ask` question containing `bond`, `net worth`, `fee`, or `license` (the web page's "Check my business" tab always asks about a license) |
| **not found in sources** | `/ask` question containing `notfound`, any question without the words above (for example "What is the weather?"), or a real state with no mock data (like `PA`, `MT`) |
| slow answer (3 s, test the spinner) | `/ask` question containing `slowtest` |
| 404 state | `GET /states/ZZ` |

## Check that the mock works
```
pytest tests/test_mocks.py -q
```
