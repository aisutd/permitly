"""
demo_server.py
==============
Try the whole web page (risk check + "Ask the statutes") WITHOUT building the real statute index.

    python scripts/demo_server.py          ->  http://127.0.0.1:8000

It starts the REAL API (real classifier, real /ask code, real citation check) on top of a tiny
in-memory index of 5 INVENTED sample passages, so you can see documents, links and the
"No documents found" message. The passages are NOT real law. For real answers run
`python rag/cli.py ingest` and then `uvicorn main:app`.

Needs these small packages (no PyTorch):  pip install chromadb beautifulsoup4 requests pypdf
(rag/core.py imports them at the top). The embedding model is replaced by a tiny fake one,
so nothing is downloaded and the ranking is NOT meaningful: it only demonstrates the flow.
Answers use ASK_ANSWER_MODE=extractive (no LLM key needed).
"""

import os
import sys
import types
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
os.chdir(ROOT)

try:  # rag/core.py imports sentence-transformers at the top; the demo does not need the real one
    import sentence_transformers  # noqa: F401
except ImportError:
    stub = types.ModuleType("sentence_transformers")
    stub.SentenceTransformer = object
    sys.modules["sentence_transformers"] = stub

missing = []
for module, package in [("chromadb", "chromadb"), ("bs4", "beautifulsoup4"), ("requests", "requests"), ("pypdf", "pypdf")]:
    try:
        __import__(module)
    except ImportError:
        missing.append(package)
if missing:
    raise SystemExit("The demo needs a few more packages. Run this, then start the demo again:\n\n"
                     f"    pip install {' '.join(missing)}\n")

import chromadb  # noqa: E402
import numpy as np  # noqa: E402
import uvicorn  # noqa: E402

import config  # noqa: E402
import rag_service  # noqa: E402
from rag import core  # noqa: E402

SAMPLES = [  # (id, state, section, text) - invented demo text, NOT real law
    ("demo-tx-1", "Texas", "Sec. 1.", "[DEMO TEXT] Sec. 1. LICENSE REQUIRED. A person may need a license before moving money for other people."),
    ("demo-tx-2", "Texas", "Sec. 2.", "[DEMO TEXT] Sec. 2. APPLICATION. An applicant may have to file an application and pay a fee."),
    ("demo-ny-1", "New York", "Sec. 1.", "[DEMO TEXT] Sec. 1. VIOLATIONS. A licensee that breaks the rules may be penalized."),
    ("demo-pa-1", "Pennsylvania", "Section 1.", "[DEMO TEXT] Section 1. EFFECTIVE DATE. This sample act becomes effective in 90 days."),
    ("demo-pa-2", "Pennsylvania", "Section 2.", "[DEMO TEXT] Section 2. TERM OF LICENSE. A sample license may last one year."),
]


class FakeModel:
    def encode(self, texts, **kwargs):
        return np.array([[1.0, 0.0]] * len(texts))


def main() -> None:
    collection = chromadb.EphemeralClient().get_or_create_collection("demo")
    for ident, state, section, text in SAMPLES:
        collection.upsert(ids=[ident], documents=[text], embeddings=[[1.0, 0.0]], metadatas=[{
            "state": state, "name": f"DEMO - {state} (sample text)", "section": section,
            "url": f"https://example.gov/demo/{ident}", "source_url": f"https://example.gov/demo/{ident}",
            "source_type": "statute", "retrieved": "2026-01-01"}])
    rag_service._core, rag_service._collection, rag_service._model = core, collection, FakeModel()
    config.ASK_ANSWER_MODE = "extractive"
    print("DEMO MODE: /ask uses 5 invented sample passages, not real law. Open http://127.0.0.1:8000")
    import main  # noqa: E402
    uvicorn.run(main.app, host="127.0.0.1", port=int(os.getenv("PORT", "8000")), log_level="warning")


if __name__ == "__main__":
    main()
