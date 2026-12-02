import { ApiError } from "./errors";
import { mockAsk, mockClassify, mockGetState, mockGetStates } from "./mocks";
import type { AskResult, ClassifyResult, RiskLevel, StateDetail, StateSummary } from "./types";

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
}

type BackendGroup = Record<string, number | string | null> | null;

interface BackendState {
  code: string;
  name: string;
  bond?: BackendGroup;
  net_worth?: BackendGroup;
  fees?: BackendGroup;
  timeline?: string | null;
}

const money = (n: unknown) =>
  typeof n === "number" ? `$${n.toLocaleString("en-US")}` : null;

function stateRequirements(s: BackendState): string[] {
  const out: string[] = [];
  if (s.bond) {
    const range = [money(s.bond.min), money(s.bond.max)].filter(Boolean).join(" – ");
    const text = (s.bond.formula_text as string | null) ?? (range ? `Surety bond: ${range}` : null);
    if (text) out.push(text.startsWith("Surety") ? text : `Surety bond: ${text}`);
  }
  if (s.net_worth) {
    const text = (s.net_worth.text as string | null) ?? money(s.net_worth.min);
    if (text) out.push(`Net worth: ${text}`);
  }
  if (s.fees) {
    const parts = [
      money(s.fees.application) && `application ${money(s.fees.application)}`,
      money(s.fees.annual) && `annual ${money(s.fees.annual)}`,
    ].filter(Boolean);
    const text = (s.fees.text as string | null) ?? parts.join(", ");
    if (text) out.push(`Fees: ${text}`);
  }
  if (s.timeline) out.push(`Timeline: ${s.timeline}`);
  return out;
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
  if (!r.found || !r.answer) return { status: "not_found" };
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

export async function getStates(): Promise<StateSummary[]> {
  if (USE_MOCKS) return mockGetStates();
  const rows = await request<BackendState[]>("/states");
  return rows.map(({ code, name }) => ({ code, name }));
}

export async function getState(code: string): Promise<StateDetail> {
  if (USE_MOCKS) return mockGetState(code);
  const s = await request<BackendState>(`/states/${code}`);
  return { code: s.code, name: s.name, requirements: stateRequirements(s) };
}