"""Classifier integration: optional "similar examples by meaning" (idea from the teammate's predict.py)."""

import hashlib
from pathlib import Path

import numpy as np
import pytest

import risk_model
import train_model

DATA = Path(__file__).resolve().parent.parent / "data" / "labeled_descriptions.csv"


def fake_embed(texts):
    """A tiny stand-in for MiniLM: hash each word into 32 slots, then normalise."""
    out = np.zeros((len(texts), 32))
    for i, text in enumerate(texts):
        for word in text.lower().split():
            out[i, int(hashlib.md5(word.encode()).hexdigest(), 16) % 32] += 1
    return out / np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-9)


@pytest.fixture()
def trained_with_embeddings(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)                                   # train_model writes reports/ into the cwd
    monkeypatch.setattr(risk_model, "MODEL_PATH", tmp_path / "models" / "risk_model.joblib")
    monkeypatch.setattr(risk_model, "_bundle", None)
    monkeypatch.setattr(risk_model, "embed", fake_embed)
    train_model.main(str(DATA), "tfidf", False, "embeddings")
    yield
    risk_model._bundle = None


def test_embedding_neighbours_are_used_when_trained_with_them(trained_with_embeddings):
    bundle = risk_model.load_model()
    assert bundle["model_type"] == "tfidf" and bundle["nn_emb"] is not None   # classifier unchanged, extra index added
    result = risk_model.predict_risk("We let users send money to family in Vietnam.")
    assert result["general_risk"] in {"High", "Medium", "Low"} and len(result["similar_examples"]) == 3
    assert all(0 <= e["similarity"] <= 1 for e in result["similar_examples"])


def test_falls_back_to_word_neighbours_if_embedding_model_is_missing(trained_with_embeddings, monkeypatch):
    def broken(_):
        raise RuntimeError("sentence-transformers is not installed")

    monkeypatch.setattr(risk_model, "embed", broken)
    result = risk_model.predict_risk("We let users send money to family in Vietnam.")
    assert len(result["similar_examples"]) == 3            # still answers, no crash


def test_default_training_keeps_word_neighbours_only(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(risk_model, "MODEL_PATH", tmp_path / "models" / "risk_model.joblib")
    monkeypatch.setattr(risk_model, "_bundle", None)
    train_model.main(str(DATA), "tfidf", False)
    assert risk_model.load_model().get("nn_emb") is None
    risk_model._bundle = None
