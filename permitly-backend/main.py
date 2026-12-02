"""
main.py
=======
The web API (FastAPI). This is what the frontend calls.

Run it:        uvicorn main:app --reload
Dev page:      http://127.0.0.1:8000        (ONE box: type a description, get the answer)
API docs:      http://127.0.0.1:8000/docs   (FastAPI makes this test page for free)

The official endpoints follow openapi.yaml (task S1):
  GET  /health         -> is the server alive? (always 200)                         [B1]
  POST /classify       -> risk_level (low/medium/high), probability, reasons        [B3]
  POST /ask            -> RAG answer from the statutes + citations                  [B5, B6]
  GET  /states         -> extraction data for every state (Supabase)                [B4]
  GET  /states/{code}  -> extraction data for one state                             [B4]

The web page at "/" (web/index.html) uses /classify and /ask.
Dev-only endpoints (not in openapi.yaml, hidden from /docs):
  POST /assess  -> risk + LLM profile      POST /risk -> risk only      POST /profile -> LLM profile only

Every error is JSON: {"error": {"code", "message", "request_id"}}  (never a stack trace)  [B7]
"""

import logging
import re
import time
import uuid
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse
from pydantic import BaseModel, Field, field_validator
from starlette.exceptions import HTTPException as StarletteHTTPException

import config
import db
import local_states
import rag_service
import risk_model
import states
from assess import assess_business
from errors import ApiError
from page import PAGE
from profile_builder import build_profile
from ratelimit import rate_limit
from risk_model import predict_risk

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("permitly.api")


# ---------------------------------------------------------------------------
# B2: load the models ONCE when the server starts (not on every request).
# ---------------------------------------------------------------------------
@asynccontextmanager
async def lifespan(app: FastAPI):
    started = time.perf_counter()
    try:
        bundle = risk_model.load_model()
        log.info("Classifier (%s) loaded in %.2f s", bundle.get("model_type", "?"), time.perf_counter() - started)

        # Embedding model: only loaded when it is needed (embeddings classifier, or the
        # future RAG search). It is the slow one, so we pay the cost here, not in a request.
        if bundle.get("model_type") == "embeddings" or config.PRELOAD_EMBEDDINGS:
            t = time.perf_counter()
            risk_model.embed(["warm up"])
            log.info("Embedding model loaded in %.2f s", time.perf_counter() - t)
    except FileNotFoundError:
        log.warning("No trained model yet. Run: python train_model.py  (/classify returns a not-ready error until then)")
    except Exception as error:  # noqa: BLE001 - a bad model file must not stop the server from starting
        log.error("Could not load the classifier: %s", type(error).__name__)

    # RAG (statute index + embedding model). Optional: /ask says "not ready" if it is missing.
    t = time.perf_counter()
    try:
        rag_service.load()
        log.info("RAG index and embedding model loaded in %.2f s", time.perf_counter() - t)
    except rag_service.RagUnavailable as error:
        log.warning("RAG not available: %s  (/ask returns a not-ready error until it is)", error)
    except Exception as error:  # noqa: BLE001
        log.error("Could not load RAG: %s", type(error).__name__)
    log.info("Startup finished in %.2f s", time.perf_counter() - started)
    yield


app = FastAPI(title="Permitly Risk API", lifespan=lifespan)

# B1: CORS. Only the frontend addresses listed in ALLOWED_ORIGINS may call the API from a browser.
app.add_middleware(
    CORSMiddleware,
    allow_origins=config.ALLOWED_ORIGINS,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
    expose_headers=["X-Request-ID"],
)


# ---------------------------------------------------------------------------
# B8: request id + latency log. We log the path and timing, NEVER the user's text.
# ---------------------------------------------------------------------------
@app.middleware("http")
async def log_requests(request: Request, call_next):
    request_id = uuid.uuid4().hex[:8]
    request.state.request_id = request_id
    started = time.perf_counter()
    try:
        response = await call_next(request)
    except Exception:  # noqa: BLE001 - last safety net: clean JSON, details only in the server log
        log.exception("[%s] unhandled error on %s %s", request_id, request.method, request.url.path)
        response = _error_response(500, "internal_error", "Something went wrong on our side. Please try again.", request_id)

    latency_ms = int((time.perf_counter() - started) * 1000)
    response.headers["X-Request-ID"] = request_id
    log.info("[%s] %s %s -> %s in %d ms", request_id, request.method, request.url.path, response.status_code, latency_ms)
    if request.url.path != "/health":
        db.log_request({"request_id": request_id, "method": request.method, "path": request.url.path,
                        "status": response.status_code, "latency_ms": latency_ms})
    return response


# ---------------------------------------------------------------------------
# B7: clean JSON errors
# ---------------------------------------------------------------------------
def _error_response(status: int, code: str, message: str, request_id: str, headers: dict | None = None):
    return JSONResponse(
        status_code=status,
        content={"error": {"code": code, "message": message, "request_id": request_id}},
        headers=headers,
    )


def _rid(request: Request) -> str:
    return getattr(request.state, "request_id", "-")


@app.exception_handler(ApiError)
async def handle_api_error(request: Request, error: ApiError):
    return _error_response(error.status, error.code, error.message, _rid(request), error.headers)


@app.exception_handler(StarletteHTTPException)
async def handle_http_error(request: Request, error: StarletteHTTPException):
    return _error_response(error.status_code, "http_error", str(error.detail), _rid(request))


@app.exception_handler(RequestValidationError)
async def handle_validation_error(request: Request, error: RequestValidationError):
    first = error.errors()[0] if error.errors() else {}
    message = str(first.get("msg", "Invalid input.")).replace("Value error, ", "")
    return _error_response(422, "invalid_input", message, _rid(request))


# ---------------------------------------------------------------------------
# B3: input and output shapes
# ---------------------------------------------------------------------------
class DescriptionIn(BaseModel):
    description: str = Field(description="What the business does with money (plain English).")

    @field_validator("description")
    @classmethod
    def check_text(cls, value: str) -> str:
        # Same limits as openapi.yaml: not empty, at most 2000 characters. Text the model cannot
        # judge (gibberish, numbers only) is handled later, by the model itself.
        value = value.strip()
        if len(value) < config.MIN_DESCRIPTION_CHARS:
            raise ValueError("description must not be empty")
        if len(value) > config.MAX_DESCRIPTION_CHARS:
            raise ValueError(
                f"Description is too long ({len(value)} characters, maximum {config.MAX_DESCRIPTION_CHARS}). "
                "Please shorten it to what the business does with money."
            )
        return value


class Reason(BaseModel):
    term: str     # a word or 2-word phrase from the description
    weight: float  # bigger = pushed the model harder toward the answer


class SimilarExample(BaseModel):
    description: str
    label: str
    similarity: float


class ClassifyOut(BaseModel):
    # --- the fields required by openapi.yaml ---
    risk_level: str                        # "low" | "medium" | "high"
    probability: float                     # model probability of risk_level (0 to 1)
    reasons: list[str]                     # readable top reasons, most important first
    # --- extra fields (allowed by the contract, handy for the UI) ---
    probabilities: dict[str, float]
    top_reasons: list[Reason]
    similar_examples: list[SimilarExample]
    needs_review: bool
    warnings: list[str]


class AskIn(BaseModel):
    question: str
    state: str | None = Field(default=None, description="Optional two-letter state code, e.g. TX.")

    @field_validator("question")
    @classmethod
    def check_question(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Question is empty. Please type a question about money transmitter licensing.")
        if len(value) > config.MAX_QUESTION_CHARS:
            raise ValueError(f"Question is too long ({len(value)} characters, maximum {config.MAX_QUESTION_CHARS}).")
        return value

    @field_validator("state")
    @classmethod
    def check_state(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        code = value.strip().upper()
        if code not in rag_service.STATE_NAMES:
            raise ValueError(f"Unknown state code '{value.strip()}'. Use a two-letter code like TX.")
        return code


class Citation(BaseModel):
    state: str
    section: str
    source_url: str
    chunk_id: str
    retrieval_date: str


class AskOut(BaseModel):
    found: bool                            # false = "not found in sources"
    answer: str | None
    citations: list[Citation]
    message: str | None = None             # extra: why nothing was found (for example "select a state")


def _need_model():
    try:
        risk_model.load_model()
    except FileNotFoundError:
        raise ApiError(500, "model_not_trained", "The risk model is not trained yet. Run: python train_model.py")


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------
@app.get("/", response_class=HTMLResponse, include_in_schema=False)
def home():
    return PAGE


@app.get("/health")
def health():
    return {"status": "ok", "classifier_loaded": risk_model.is_loaded(), "rag_loaded": rag_service.is_loaded()}


@app.post("/classify", response_model=ClassifyOut, dependencies=[Depends(rate_limit)])
def classify(body: DescriptionIn):
    _need_model()
    result = predict_risk(body.description)
    if result["general_risk"] == "Unknown":
        # openapi.yaml has no "unknown" level, so text the model cannot judge is an input problem (422).
        raise ApiError(422, "invalid_input",
                       "The model could not understand this description. Please write in English about what the business does with money.")
    level = result["general_risk"].lower()
    probabilities = {k.lower(): v for k, v in result["probabilities"].items()}
    return ClassifyOut(
        risk_level=level,
        probability=probabilities[level],
        reasons=[f'Mentions "{r["term"]}", a phrase common in {level}-risk descriptions' for r in result["top_reasons"]],
        probabilities=probabilities,
        top_reasons=result["top_reasons"],
        similar_examples=[{**e, "label": e["label"].lower()} for e in result["similar_examples"]],
        needs_review=result["needs_review"],
        warnings=result["warnings"],
    )


@app.post("/ask", response_model=AskOut, response_model_exclude_unset=True, dependencies=[Depends(rate_limit)])
def ask(body: AskIn):
    try:
        return rag_service.answer_question(body.question, body.state)
    except rag_service.RagUnavailable as error:
        raise ApiError(500, "rag_not_ready", str(error))
    except RuntimeError as error:          # LLM missing key / timeout / rate limit, already retried once (llm.py)
        raise ApiError(502, "llm_unavailable", str(error))
    except rag_service.BadAnswer as error:  # B6: the answer failed the citation check
        log.warning("Answer rejected by the citation check: %s", error)
        raise ApiError(502, "llm_bad_answer", "The answer could not be verified against the statute text. Please try again.")


def _state_source():
    """Supabase when configured; otherwise the local answer keys; otherwise a clean error."""
    if db.is_configured():
        return db
    if local_states.fetch_states():
        return local_states
    raise ApiError(500, "database_unavailable",
                   "The state database is not configured (SUPABASE_URL / SUPABASE_SERVICE_KEY) "
                   "and there are no local answer keys in data/state_answer_keys.")


@app.get("/states", response_model=None, dependencies=[Depends(rate_limit)])
def list_states():
    return [states.row_to_state(row) for row in _state_source().fetch_states()]


@app.get("/states/{code}", response_model=None, dependencies=[Depends(rate_limit)])
def get_state(code: str):
    if not re.fullmatch(r"[A-Za-z]{2}", code):
        raise ApiError(422, "invalid_input", "State code must be two letters, like TX.")
    row = _state_source().fetch_state(code)
    if row is None:
        raise ApiError(404, "state_not_found", f"No state with code {code.upper()}")
    return states.row_to_state(row)


@app.post("/risk", include_in_schema=False, dependencies=[Depends(rate_limit)])
def risk(body: DescriptionIn):
    _need_model()
    return predict_risk(body.description)


@app.post("/profile", include_in_schema=False, dependencies=[Depends(rate_limit)])
def profile(body: DescriptionIn):
    try:
        return build_profile(body.description).model_dump()
    except RuntimeError as error:  # missing key, timeout, rate limit (messages come from llm.py)
        raise ApiError(503, "llm_unavailable", str(error))
    except ValueError as error:    # the LLM answered, but not with a valid profile (twice)
        raise ApiError(502, "llm_bad_answer", str(error))


@app.post("/assess", include_in_schema=False, dependencies=[Depends(rate_limit)])
def assess(body: DescriptionIn):
    _need_model()
    # If only the LLM half fails, assess_business still returns the risk half
    # and explains the problem in "profile_error".
    return assess_business(body.description)
