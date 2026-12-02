# Permitly Backend (risk classifier + LLM profile + statute RAG + state data)

One FastAPI server. The API follows `openapi.yaml` (the team contract, task S1).

| Method | Path | What it does |
|---|---|---|
| GET | `/health` | Always 200. Says if the classifier and the RAG index are loaded. |
| POST | `/classify` | `risk_level` (low/medium/high), `probability`, `reasons` (+ extras, see STATUS.md) |
| POST | `/ask` | Answer from the statutes with structured `citations`, or `found: false` ("not found in sources") |
| GET | `/states`, `/states/{code}` | Extraction data from Supabase (missing values are `null`) |
| POST | `/assess`, `/risk`, `/profile` | Dev only (hidden from /docs): risk + LLM profile |

Errors are always JSON: `{"error": {"code", "message", "request_id"}}`.

## Setup (once, VS Code terminal)
1. `python3 -m venv venv` then `source venv/bin/activate` (Windows: `venv\Scripts\activate`)
2. `pip install -r requirements-rag.txt` installs the API and the shared sentence encoder for the hybrid classifier and chatbot.
3. Copy `.env.example` to `.env` and fill it in. NEVER commit `.env`.

## Run
1. `python train_model.py --data data/labeled_descriptions.csv --model hybrid` writes `models/risk_model.joblib`. The hybrid classifier uses the same sentence encoder as the chatbot.
   (optional: add `--similar-examples embeddings` to find similar examples by meaning)
2. `uvicorn main:app --reload`   -> http://127.0.0.1:8000 (the web page) and /docs
3. Tests: `pytest -q`. The first run on a fresh machine may download the sentence encoder.

## RAG (`/ask`) - the teammate's code lives in `rag/`
1. Build the statute index (internet needed, downloads the embedding model the first time):
   `python rag/cli.py ingest`      <- this is also B11, the one-command re-ingestion: it re-pulls the
   sources in `rag/sources.csv`, re-chunks, re-embeds and refreshes each chunk's retrieval date.
   Run it again any time the laws change, then restart the server.
2. Try it in the terminal without the API: `python rag/cli.py ask "Who needs a license?" --state Texas`
3. Evaluation (B9): `python rag/eval/eval_rag.py`  (questions in `rag/eval/questions.csv`, results in `rag/eval/results.json`)
4. The teammate's own tests: `pytest rag/test_core.py`
5. `ASK_ANSWER_MODE` in `.env`: `llm` (an LLM writes a short answer and every citation is verified, needs `LLM_API_KEY`)
   or `extractive` (no LLM: the answer is the retrieved excerpts).

## State data (`/states`)
1. Supabase SQL Editor: run `supabase/schema.sql` (creates `states` and `request_logs`, RLS on).
2. Put the service URL and key in `.env` (`SUPABASE_URL`, `SUPABASE_SERVICE_KEY`; secret, backend only).
3. Fill `data/states_template.csv` (header only) and run: `python scripts/load_states.py data/states.csv`

## The web page (`web/index.html`, served at `/`)
Two tabs:
1. **Check my business** (the main one): describe what you plan to do ("I will transfer money to family in Texas"). It calls
   `/classify` for the **risk level** and, in parallel, `/ask` for the **laws** of each state it finds in your text
   (or the state you pick). You see the risk, then for each state the answer plus the **documents** with links,
   or **"No documents found"**. If one part fails, the other still shows.
2. **Ask the statutes**: `/ask` alone, with a state picker and sample questions.

Design: a cheque-and-permit look (security-paper tint, double-rule borders, a rubber stamp for the risk level, a ledger for the documents, a coin per state). Fonts (Old Standard TT, Public Sans) load from Google Fonts and fall back to Georgia/system fonts when offline.

The risk level comes from the classifier (trained on labeled descriptions), not from the law text; the laws are found
separately by searching the statutes. Neither is legal advice.
- Real backend: `uvicorn main:app --reload`, open http://127.0.0.1:8000
- See the whole flow without building the statute index: `pip install chromadb beautifulsoup4 requests pypdf`, then
  `python scripts/demo_server.py` (5 invented sample passages, clearly labelled DEMO, not real law)
- Same page on fake data: start `python mocks/mock_server.py`, then open http://127.0.0.1:8000/?api=http://127.0.0.1:4010

## Frontend without a backend
`python mocks/mock_server.py` -> http://127.0.0.1:4010, same URLs, fake data. See `mocks/README.md`.

## Deploy (Render / Railway / Fly)
Start: `uvicorn main:app --host 0.0.0.0 --port $PORT`. Add every variable of `.env.example`,
set `TRUST_PROXY=true` and `ALLOWED_ORIGINS`. Install `requirements-rag.txt` for the hybrid classifier.
The server needs `models/risk_model.joblib` and, for `/ask`,
the Chroma index (`rag/.chroma`, build it with `python rag/cli.py ingest` in the build step) plus RAM for PyTorch.
