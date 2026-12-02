import { ApiError } from "./errors";
import { mockAsk, mockClassify, mockGetState, mockGetStates } from "./mocks";
import type { AskResult, ClassifyResult, StateDetail, StateSummary } from "./types";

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
    throw new ApiError(body?.error?.message ?? body?.message ?? "Something went wrong. Please try again.");
  }
  return (await res.json()) as T;
}

export function classify(description: string): Promise<ClassifyResult> {
  if (USE_MOCKS) return mockClassify(description);
  return request<ClassifyResult>("/classify", {
    method: "POST",
    body: JSON.stringify({ description }),
  });
}

export function ask(question: string, stateCode?: string): Promise<AskResult> {
  if (USE_MOCKS) return mockAsk(question, stateCode);
  return request<AskResult>("/ask", {
    method: "POST",
    body: JSON.stringify({ question, state: stateCode }),
  });
}

export function getStates(): Promise<StateSummary[]> {
  if (USE_MOCKS) return mockGetStates();
  return request<StateSummary[]>("/states");
}

export function getState(code: string): Promise<StateDetail> {
  if (USE_MOCKS) return mockGetState(code);
  return request<StateDetail>(`/states/${code}`);
}
