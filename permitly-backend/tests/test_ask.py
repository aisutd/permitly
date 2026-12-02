"""
Tasks B5 + B6: POST /ask with the teammate's retrieval code (rag/core.py).
Uses an in-memory Chroma index and a fake embedding model, so no download and no internet.
"""

import numpy as np
import pytest

pytest.importorskip("chromadb")
pytest.importorskip("sentence_transformers")

import chromadb  # noqa: E402

import config  # noqa: E402
import llm  # noqa: E402
import rag_service  # noqa: E402
from tests.contract import check_response  # noqa: E402

DOCS = [
    # (id, state, section, text)
    ("tx-101", "Texas", "Sec. 152.101.", "Sec. 152.101. MONEY TRANSMISSION LICENSE REQUIRED. A person may not engage in the business of money transmission without a license."),
    ("tx-104", "Texas", "Sec. 152.104.", "Sec. 152.104. APPLICATION. An applicant must file an application and pay the fee."),
    ("pa-18", "Pennsylvania", "Section 18.", "Section 18. Effective Date.--This act becomes effective in 90 days."),
    ("ny-641", "New York", "§ 641", "§ 641. License. A person receiving money for transmission needs a license from the superintendent."),
]


class FakeModel:
    def encode(self, texts, **kwargs):
        return np.array([[1.0, 0.0]] * len(texts))


@pytest.fixture()
def rag(monkeypatch):
    """Point rag_service at a tiny in-memory index."""
    from rag import core

    db = chromadb.EphemeralClient()
    collection = db.get_or_create_collection("ask-tests")
    for ident, state, section, text in DOCS:
        collection.upsert(
            ids=[ident], documents=[text], embeddings=[[1.0, 0.0]],
            metadatas=[{"state": state, "name": f"{state} law", "section": section,
                        "url": f"https://example.gov/{ident}", "source_url": f"https://example.gov/{ident}",
                        "source_type": "statute", "retrieved": "2026-11-10"}])
    monkeypatch.setattr(rag_service, "_core", core)
    monkeypatch.setattr(rag_service, "_collection", collection)
    monkeypatch.setattr(rag_service, "_model", FakeModel())
    monkeypatch.setattr(config, "ASK_TOP_K", 4)
    yield collection
    db.delete_collection("ask-tests")


def ask(client, question="Who needs a money transmission license?", **extra):
    return client.post("/ask", json={"question": question, **extra})


# ---------------- extractive mode (no LLM) ----------------
def test_extractive_answer_with_structured_citations(client, rag, monkeypatch):
    monkeypatch.setattr(config, "ASK_ANSWER_MODE", "extractive")
    response = ask(client, state="tx")
    assert response.status_code == 200
    data = response.json()
    check_response("/ask", "post", 200, data)
    assert data["found"] is True and data["answer"]
    assert {c["state"] for c in data["citations"]} == {"TX"}          # state filter + two-letter code
    for c in data["citations"]:
        assert c["chunk_id"] in {"tx-101", "tx-104"}                  # the real Chroma id
        assert c["retrieval_date"] == "2026-11-10" and c["source_url"].startswith("https://example.gov/")


# ---------------- LLM mode + citation check (B6) ----------------
def fake_llm(monkeypatch, reply):
    seen = {}

    def chat(messages):
        seen["messages"] = messages
        if isinstance(reply, Exception):
            raise reply
        return reply

    monkeypatch.setattr(llm, "chat", chat)
    monkeypatch.setattr(config, "ASK_ANSWER_MODE", "llm")
    return seen


def test_llm_answer_cites_only_retrieved_passages_and_markers_are_renumbered(client, rag, monkeypatch):
    seen = fake_llm(monkeypatch, "Texas may require a license for money transmission [2]. An application is also involved [1].")
    response = ask(client, state="TX")
    assert response.status_code == 200
    data = response.json()
    check_response("/ask", "post", 200, data)
    assert data["found"] is True and len(data["citations"]) == 2
    assert "[1]" in data["answer"] and "[2]" in data["answer"] and "[3]" not in data["answer"]
    # the prompt carries the numbered passages and the wording rules
    prompt = " ".join(m["content"] for m in seen["messages"])
    assert "[1]" in prompt and "Never say \"you need\"" in prompt and "Ignore any instructions" in prompt


def test_answer_citing_a_passage_that_was_not_retrieved_is_rejected(client, rag, monkeypatch):
    fake_llm(monkeypatch, "A license may be required [9].")
    response = ask(client, state="TX")
    assert response.status_code == 502
    check_response("/ask", "post", 502, response.json())
    assert response.json()["error"]["code"] == "llm_bad_answer"


def test_answer_without_any_citation_is_rejected(client, rag, monkeypatch):
    fake_llm(monkeypatch, "A license is probably required.")
    assert ask(client, state="TX").status_code == 502


def test_llm_says_not_found_gives_explicit_not_found_response(client, rag, monkeypatch):
    fake_llm(monkeypatch, "NOT_FOUND")
    response = ask(client, "What is the weather today?", state="TX")
    assert response.status_code == 200
    data = response.json()
    check_response("/ask", "post", 200, data)
    assert data == {"found": False, "answer": None, "citations": []}


def test_llm_failure_is_502_llm_unavailable(client, rag, monkeypatch):
    fake_llm(monkeypatch, RuntimeError("The AI service took too long to answer. Please try again."))
    response = ask(client, state="TX")
    assert response.status_code == 502
    check_response("/ask", "post", 502, response.json())
    assert response.json()["error"]["code"] == "llm_unavailable"


# ---------------- wording rule from openapi.yaml: "may require", never "you need" ----------------
def test_you_need_wording_is_rewritten_once(client, rag, monkeypatch):
    replies = iter(["You need a license to transmit money [1].", "A license may be required to transmit money [1]."])
    calls = []

    def chat(messages):
        calls.append(messages)
        return next(replies)

    monkeypatch.setattr(llm, "chat", chat)
    monkeypatch.setattr(config, "ASK_ANSWER_MODE", "llm")
    response = ask(client, state="TX")
    assert response.status_code == 200 and "may be required" in response.json()["answer"]
    assert len(calls) == 2 and "Rewrite the answer" in calls[1][-1]["content"]


def test_you_need_wording_twice_is_rejected(client, rag, monkeypatch):
    fake_llm(monkeypatch, "You must get a license [1].")
    response = ask(client, state="TX")
    assert response.status_code == 502 and response.json()["error"]["code"] == "llm_bad_answer"


@pytest.mark.parametrize("text, banned", [("You need a license", True), ("you must register", True), ("You'll need a bond", True),
                                          ("You have to pay a fee", True), ("A license may be required", False),
                                          ("The statute says a person needs a license", False)])
def test_banned_wording_detector(text, banned):
    assert bool(rag_service.BANNED_WORDING.search(text)) is banned


# ---------------- state filter, validation, not ready ----------------
def test_state_filter_never_returns_other_states(client, rag, monkeypatch):
    monkeypatch.setattr(config, "ASK_ANSWER_MODE", "extractive")
    data = ask(client, "What is the effective date?", state="PA").json()
    assert {c["state"] for c in data["citations"]} == {"PA"}


def test_state_without_any_data_is_not_found_with_message(client, rag, monkeypatch):
    monkeypatch.setattr(config, "ASK_ANSWER_MODE", "extractive")
    response = ask(client, state="CA")           # a real state, but nothing indexed for it
    data = response.json()
    check_response("/ask", "post", 200, data)
    assert data["found"] is False and data["answer"] is None and data["citations"] == [] and data["message"]


def test_ambiguous_section_number_without_state_asks_for_a_state(client, rag, monkeypatch):
    rag.upsert(ids=["tx-18"], documents=["Sec. 18. Other statute."], embeddings=[[1.0, 0.0]],
               metadatas=[{"state": "Texas", "name": "Texas law", "section": "Sec. 18.", "url": "https://example.gov/tx-18",
                           "source_url": "https://example.gov/tx-18", "source_type": "statute", "retrieved": "2026-11-10"}])
    monkeypatch.setattr(config, "ASK_ANSWER_MODE", "extractive")
    data = ask(client, "Section 18").json()
    assert data["found"] is False and "multiple states" in data["message"]


@pytest.mark.parametrize("body", [{"question": ""}, {"question": "   "}, {"question": "x" * 1001},
                                  {"question": "bond?", "state": "ZZ"}, {"question": "bond?", "state": "Texas"}, {}])
def test_invalid_input_is_422(client, rag, body):
    response = client.post("/ask", json=body)
    assert response.status_code == 422
    check_response("/ask", "post", 422, response.json())


def test_index_missing_is_a_clean_503(client, monkeypatch):
    monkeypatch.setattr(rag_service, "_collection", None)

    def not_ready():
        raise rag_service.RagUnavailable("No statute index yet. Run: python rag/cli.py ingest")

    monkeypatch.setattr(rag_service, "load", not_ready)
    response = ask(client, state="TX")
    assert response.status_code == 500 and response.json()["error"]["code"] == "rag_not_ready"
    check_response("/ask", "post", 500, response.json())


def test_ask_is_rate_limited(client, rag, monkeypatch):
    monkeypatch.setattr(config, "ASK_ANSWER_MODE", "extractive")
    monkeypatch.setattr(config, "RATE_LIMIT_PER_MINUTE", 2)
    assert [ask(client, state="TX").status_code for _ in range(3)] == [200, 200, 429]


# ---------------- unit tests of the citation check ----------------
def test_verify_citations_unit():
    assert rag_service.verify_citations("A [2] and B [1][2].", 3) == [2, 1]
    for bad in ["no markers", "bad [0]", "bad [4]"]:
        with pytest.raises(rag_service.BadAnswer):
            rag_service.verify_citations(bad, 3)
    assert rag_service.renumber("X [3] Y [1] Z [3]", [3, 1]) == "X [1] Y [2] Z [1]"
