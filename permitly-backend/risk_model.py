"""
risk_model.py
=============
Uses the TRAINED model to:
  (a) predict general_risk  -> High / Medium / Low   (Logistic Regression)
  (b) find the 3 most similar labeled examples        (kNN = k-nearest neighbors)

Text features can use TF-IDF, sentence embeddings, or both.

This file does NOT train anything. Training happens in train_model.py.
"""

import logging
from pathlib import Path

import joblib
import numpy as np
from scipy.sparse import hstack
from sklearn.feature_extraction.text import ENGLISH_STOP_WORDS
from sklearn.preprocessing import normalize

log = logging.getLogger("permitly.risk")

# Where the trained model is saved (train_model.py creates this file).
MODEL_PATH = Path(__file__).resolve().parent / "models" / "risk_model.joblib"

# Only used when model_type = "embeddings".
EMBED_MODEL_NAME = "all-MiniLM-L6-v2"

_embedder = None   # loaded only if we need embeddings (it is slow to load)
_bundle = None     # the trained model, loaded the first time we need it

# ---- Safety checks for strange input (rough thresholds, tune when you have more data) ----
# The model can only judge words it saw during training. If a description has none
# (gibberish, another language, numbers only), the honest answer is "Unknown",
# NOT a made-up High/Medium/Low.
FEW_KNOWN_TERMS = 10      # fewer known words/phrases than this -> result is unreliable
LOW_SIMILARITY = 0.10     # best similar example below this -> nothing close in the data
LONG_TEXT_CHARS = 1000    # training examples are ~100-500 characters long


def embed(texts: list[str]) -> np.ndarray:
    """Turn sentences into numbers by MEANING (embeddings). Optional, heavier."""
    global _embedder
    if _embedder is None:
        try:
            from sentence_transformers import SentenceTransformer
        except ImportError:
            raise RuntimeError(
                "Embeddings need an extra library. Run:  pip install sentence-transformers"
            )
        try:
            _embedder = SentenceTransformer(EMBED_MODEL_NAME, local_files_only=True)
        except OSError:
            _embedder = SentenceTransformer(EMBED_MODEL_NAME)
    return _embedder.encode(texts, normalize_embeddings=True)


def set_embedder(model) -> None:
    """Reuse an already loaded SentenceTransformer (the RAG one is the same all-MiniLM-L6-v2),
    so the server keeps ONE copy of the embedding model in memory."""
    global _embedder
    _embedder = model


def load_model() -> dict:
    """Load the saved model from disk (only once)."""
    global _bundle
    if _bundle is None:
        if not MODEL_PATH.exists():
            raise FileNotFoundError(
                "No trained model found. Run:  python train_model.py  first."
            )
        _bundle = joblib.load(MODEL_PATH)
    return _bundle


def is_loaded() -> bool:
    return _bundle is not None


TOP_REASONS = 5  # how many reasons to return


def top_reasons(bundle: dict, vector, label: str, n: int = TOP_REASONS) -> list[dict]:
    """WHY did the model pick this label? (only for the TF-IDF model)

    For every word/phrase in the description we compute:
        push = TF-IDF value of the word  x  how much this word pulls toward `label`
    "How much it pulls" = the word's weight for `label` minus the average weight over
    all labels (because Logistic Regression only cares about differences between labels).
    We return the words with the biggest positive push.
    """
    if "vectorizer" not in bundle:
        return []  # embeddings are 384 anonymous numbers: no readable words to show

    clf = bundle["clf"]
    class_index = list(clf.classes_).index(label)
    word_weights = clf.coef_[:, :vector.shape[1]]
    pull = word_weights[class_index] - word_weights.mean(axis=0)

    names = bundle["vectorizer"].get_feature_names_out()
    row = vector.tocoo()
    pushes = [(names[col], float(value * pull[col])) for col, value in zip(row.col, row.data)]
    # keep only positive pushes, and skip filler like "in" or "the" that explain nothing
    pushes = [(term, push) for term, push in pushes
              if push > 0 and not all(word in ENGLISH_STOP_WORDS for word in term.split())]
    pushes.sort(key=lambda item: item[1], reverse=True)
    return [{"term": term, "weight": round(push, 3)} for term, push in pushes[:n]]


def _to_numbers(bundle: dict, texts: list[str]):
    """Convert text to numbers the SAME way the model was trained."""
    if "vectorizer" in bundle:
        return bundle["vectorizer"].transform(texts)
    return embed(texts)


def hybrid_features(words, sentences, weight: float):
    """Combine normalized word features with weighted sentence features."""
    return normalize(hstack([words, sentences * weight], format="csr"))


def predict_risk(description: str) -> dict:
    """Return general_risk, probabilities, top_reasons (the words that decided it),
    the 3 most similar labeled examples, and warnings when the input looks strange (needs_review = True)."""
    bundle = load_model()
    vector = _to_numbers(bundle, [description])  # 1 row of numbers

    # How many words/phrases of this description does the model actually know?
    # (Only available for the TF-IDF model.)
    known_terms = int(vector.getnnz()) if hasattr(vector, "getnnz") else None

    # Case 1: the model knows NOTHING in this text -> do not guess.
    if known_terms == 0:
        return {
            "general_risk": "Unknown",
            "probabilities": {},
            "top_reasons": [],
            "similar_examples": [],
            "needs_review": True,
            "warnings": [
                "no_known_words: none of the words match the training data. "
                "Is the text English and about a business that handles money?"
            ],
        }

    # Keep word features for examples and explanations, and add sentence features
    # for classification when the fitted bundle includes them.
    weight = bundle.get("embedding_weight")
    classifier_vector = (
        hybrid_features(vector, embed([description]), weight) if weight is not None else vector
    )
    clf = bundle["clf"]
    label = clf.predict(classifier_vector)[0]
    probabilities = {
        cls: round(float(p), 3) for cls, p in zip(clf.classes_, clf.predict_proba(classifier_vector)[0])
    }

    # (b) kNN: find the closest labeled descriptions.
    # If the model was trained with --similar-examples embeddings, neighbours are found by MEANING
    # (sentence embeddings), which is better for paraphrases. If the embedding model is not
    # available we quietly fall back to the word-based neighbours.
    distances = indices = None
    if bundle.get("nn_emb") is not None:
        try:
            distances, indices = bundle["nn_emb"].kneighbors(embed([description]))
        except Exception as error:  # noqa: BLE001
            log.warning("Semantic neighbours unavailable (%s); using word-based neighbours.", type(error).__name__)
    if distances is None:
        distances, indices = bundle["nn"].kneighbors(vector)
    similar_examples = []
    for distance, idx in zip(distances[0], indices[0]):
        similar_examples.append(
            {
                "description": bundle["texts"][idx],
                "label": bundle["labels"][idx],
                "similarity": round(float(1 - distance), 3),  # 1.0 = identical
            }
        )

    # Case 2: we can answer, but the answer may be unreliable. Say why.
    warnings = []
    if known_terms is not None and known_terms < FEW_KNOWN_TERMS:
        warnings.append(
            f"few_known_words: only {known_terms} words/phrases match the training data, "
            "so this result is unreliable."
        )
    if similar_examples and similar_examples[0]["similarity"] < LOW_SIMILARITY:
        warnings.append("no_close_examples: no labeled example is similar to this description.")
    if len(description) > LONG_TEXT_CHARS:
        warnings.append(
            f"long_text: {len(description)} characters, much longer than the training examples "
            "(about 100-500). Try a short summary of what the business does with money."
        )

    return {
        "general_risk": str(label),
        "probabilities": probabilities,
        "top_reasons": top_reasons(bundle, classifier_vector[:, :vector.shape[1]], str(label)),
        "similar_examples": similar_examples,
        "needs_review": bool(warnings),
        "warnings": warnings,
    }
