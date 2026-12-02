import { ApiError } from "./errors";
import { mockAsk, mockClassify, mockGetState, mockGetStates } from "./mocks";
import type { AskResult, ClassifyResult, RiskLevel, StateInfo } from "./types";

const BASE_URL = import.meta.env.VITE_API_URL ?? "http://localhost:8000";
const USE_MOCKS = import.meta.env.VITE_USE_MOCKS === "true";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE_URL}${path}`, {
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(30000), // give up after 30 seconds
      ...init,
    });
  } catch {
    throw new ApiError("Can't reach the server. Check your connection and try again.");
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    // Backend errors look like { error: { code, message, request_id } }.
    const message = body?.error?.message ?? body?.message;
    throw new ApiError(message ?? "Something went wrong. Please try again.");
  }
  return (await res.json()) as T;
}

// ---------------------------------------------------------------------------
// Backend response shapes (permitly-backend/main.py, openapi.yaml) and the
// adapters that turn them into the types the UI uses (./types.ts).
// ---------------------------------------------------------------------------
interface BackendClassify {
  risk_level: RiskLevel;
  probability: number;
  reasons: string[];
}

interface BackendCitation {
  state: string;
  section: string;
  source_url: string;
  chunk_id: string;
  retrieval_date: string;
}

interface BackendAsk {
  found: boolean;
  answer: string | null;
  citations: BackendCitation[];
  message?: string | null; // why nothing was found, e.g. "select a state"
}

interface BackendState {
  code: string;
  name: string;
  bond: { min: number | null; max: number | null; formula_text: string | null } | null;
  net_worth: { min: number | null; text: string | null } | null;
  fees: { application: number | null; annual: number | null; text: string | null } | null;
  timeline: string | null;
  source_url: string | null;
  last_updated: string | null;
}

function toStateInfo(s: BackendState): StateInfo {
  return {
    code: s.code,
    name: s.name,
    bond: s.bond && { min: s.bond.min, max: s.bond.max, formulaText: s.bond.formula_text },
    netWorth: s.net_worth && { min: s.net_worth.min, text: s.net_worth.text },
    fees: s.fees && { application: s.fees.application, annual: s.fees.annual, text: s.fees.text },
    timeline: s.timeline,
    sourceUrl: s.source_url,
    lastUpdated: s.last_updated,
  };
}

export async function classify(description: string): Promise<ClassifyResult> {
  if (USE_MOCKS) return mockClassify(description);
  const r = await request<BackendClassify>("/classify", {
    method: "POST",
    body: JSON.stringify({ description }),
  });
  return { risk: r.risk_level, probability: r.probability, reasons: r.reasons };
}

export async function ask(question: string, stateCode?: string): Promise<AskResult> {
  if (USE_MOCKS) return mockAsk(question, stateCode);
  const r = await request<BackendAsk>("/ask", {
    method: "POST",
    body: JSON.stringify({ question, state: stateCode }),
  });
  if (!r.found || !r.answer) return { status: "not_found", message: r.message ?? undefined };
  return {
    status: "answered",
    answer: r.answer,
    citations: r.citations.map((c) => ({
      state: c.state,
      section: c.section,
      sourceUrl: c.source_url,
      chunkId: c.chunk_id,
      retrievedAt: c.retrieval_date,
    })),
  };
}

export async function getStates(): Promise<StateInfo[]> {
  if (USE_MOCKS) return mockGetStates();
  const rows = await request<BackendState[]>("/states");
  return rows.map(toStateInfo);
}

export async function getState(code: string): Promise<StateInfo> {
  if (USE_MOCKS) return mockGetState(code);
  return toStateInfo(await request<BackendState>(`/states/${code}`));
}
