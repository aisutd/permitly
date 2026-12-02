# Permitly backend: status after merging Jason's and the teammate's work

Last full check: 71 backend tests pass (`pytest -q`), 16 teammate tests pass (`pytest rag/test_core.py`).
Every API answer and every mock answer is checked against `openapi.yaml` by the tests.

## Task status

| ID | Task | Status | Notes |
|---|---|---|---|
| S1 | API contract (openapi.yaml) | DONE (teammate) | In the repo root. Backend and mocks are tested against it. "Agreed by frontend and backend" must be confirmed by the team. |
| S2 | Mock API for frontend | DONE on the mock side | `mocks/`, matches openapi.yaml. Frontend must confirm their app runs on it. |
| Web | Demo web page: "Check my business" (risk + laws of the states named in the text), "Risk only", "Ask the statutes"; document list or "No documents found" | DONE | `web/index.html`. Tested in a simulated browser (jsdom) against the mock, the real backend and an in-memory index; **not tried in a real browser or with the real statute index**. |
| B1 | Config, CORS, health | DONE | |
| B2 | Load models at startup | DONE | Classifier + RAG index + embedding model load once at startup. The embedding model is shared with the classifier. Loading the real MiniLM model was not tested here (no access to Hugging Face). |
| B3 | POST /classify | DONE | |
| B4 | GET /states, /states/{code} | PARTLY | Endpoints, Supabase table, CSV loader and tests are done (fake database). **No data is loaded yet** and it was not run against a real Supabase project. |
| B5 | POST /ask (RAG) | DONE in code | Tested with an in-memory index and a fake LLM. Needs `python rag/cli.py ingest` and an LLM key. Not run with a real index or LLM. |
| B6 | Citation verification | DONE | Every citation must be a passage that was retrieved, else 502 `llm_bad_answer`. Unit + endpoint tests. |
| B7 | LLM timeouts + errors | DONE | One `llm.chat()` for profile and `/ask`: 15 s timeout, one retry, clean JSON errors. |
| B8 | Rate limit + request log | DONE | Includes `/ask`, `/states`. |
| B9 | Evaluation set + script | DONE (teammate) | 36 questions (12 each: Texas, Pennsylvania, New York). Teammate's results: retrieval hit rate 91.67%, hit@1 80.56%, valid citations 100%. I did not re-run it. Misses: Q04 (TX 152.106), Q15 (PA Section 3), Q23 (PA Section 10.1). |
| B10 | Spot-check extraction data | NOT STARTED | Needs the extraction data (B4). |
| B11 | Re-ingestion script | PARTLY | `python rag/cli.py ingest` already re-pulls, re-chunks, re-embeds and refreshes retrieval dates; now documented in README. I could not run it (statute sites are not reachable from my environment). |
| B12 | Deploy | PARTLY | Steps are in README. Not deployed. Needs Supabase, a host, the Chroma index, and enough RAM for PyTorch. |

## What was merged

- **Teammate's RAG** is in `rag/` unchanged (core.py, tests, sources, evaluation). Only two small edits: the command-line file `main.py` is renamed `cli.py` (so it cannot clash with the FastAPI `main.py`) and `permitly_rag.py` imports it by that name.
- **New glue:** `rag_service.py` (retrieve -> answer -> verify citations -> openapi shape), `states.py`, `db.py` additions, `scripts/load_states.py`, `/ask`, `/states`.
- **`/classify` now follows the contract:** `risk_level` is low/medium/high, plus `probability` and `reasons`.

## Classifier comparison (Jason's vs the teammate's)

The teammate's `risk_model.py`, `assess.py`, `run_assess.py` are the same code as Jason's before the upgrade; `profile_builder.py` and `main.py` are the older versions. The real differences were the model settings and the extra scripts. Test: 76 labeled rows, 5-fold cross-validation repeated 30 times, 3 different seeds (seed 0 shown first, then 1 and 2 gave the same picture).

| Version | Accuracy | High recall | Low recall |
|---|---|---|---|
| Teammate `baseline.py` (single words, default LR) | 0.714 | 0.84 | 0.64 |
| Teammate repo `train_model` (word pairs, "balanced") | 0.71 | 0.85 | 0.66-0.68 |
| Jason's earlier settings (C=10, weights High 2 / Medium 1.5 / Low 1) | 0.69 | 0.92 | 0.58 |
| **Now: C=10, sublinear TF-IDF, weights High 1.5 / Medium 1 / Low 1** | **0.70-0.71** | **0.92** | **0.65-0.68** |

- The project goal is to catch High-risk businesses. The new settings keep Jason's High recall (0.92 vs 0.85) and fix most of the accuracy and Low recall lost by weighting Medium 1.5x.
- Caution: only 76 rows, and the settings were chosen on the same rows. Differences of 0.01-0.03 are within noise (fold spread is about 0.11). Re-check when there is more data.
- Adopted from the teammate: (1) the idea of finding similar examples **by meaning** (`predict.py`): `python train_model.py --similar-examples embeddings` (optional; falls back to word-based neighbours if the model is missing); (2) sharing the one MiniLM model between RAG and the classifier; (3) not over-weighting Medium.
- Not adopted: embeddings as the classifier itself. The teammate's `embeddings.py` could not be run here (no model download), so there is no evidence it is better. Test it with `python train_model.py --compare` on your machine.

## How the implementation matches openapi.yaml

The code was fixed so that it no longer breaks the contract. Tests check this (`tests/contract.py`).

- Description limits are the contract's: not empty, at most 2000 characters (was 10 minimum).
- Only status codes listed in the contract are used. "Not ready" cases (model not trained, statute index missing,
  database not configured) are now 500 with their own `code` (`model_not_trained`, `rag_not_ready`, `database_unavailable`), not 503.
- The dev endpoints `/assess`, `/risk`, `/profile` still work for the test page at `/` but are hidden from the generated schema,
  so `/openapi.json` lists exactly the contract paths (a test checks this).
- The wording rule ("may require" / "likely", never "you need") is now enforced in code for LLM answers:
  if the answer says "you need / you must / you have to / you should", the LLM is asked once to rewrite it, and if it
  still does, the answer is rejected (502 `llm_bad_answer`).

Still true, and allowed by the contract (extra fields are not errors), but worth telling the frontend:
1. `/classify` also returns `probabilities`, `top_reasons`, `similar_examples`, `needs_review`, `warnings`.
2. `/ask` may add a `message` field when nothing was found (for example "select a state"). `/health` adds `classifier_loaded`, `rag_loaded`.
3. **No "unknown" risk level.** The contract allows only low / medium / high. When the model knows none of the words in a
   description (gibberish, not English), `/classify` returns 422 `invalid_input` instead of guessing a level.
   If the team prefers to show "not enough information" instead of an error, add `unknown` to the `risk_level` enum
   in openapi.yaml and tell the backend; it is a small change.

## Not verified / known limits

- Real Hugging Face model, real LLM, real Supabase, real statute download, real Chroma index: none was available here.
- In `llm` mode, "not found in sources" depends on the LLM replying `NOT_FOUND`; there is no similarity threshold, because the teammate's `retrieve()` does not expose distances.
- After re-ingesting, restart the server (the index is opened at startup).
- Retrain the model on your own machine (`python train_model.py ...`): the saved `.joblib` file only works with the same scikit-learn version.
