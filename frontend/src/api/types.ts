export type RiskLevel = "high" | "medium" | "low";

export interface ClassifyResult {
  risk: RiskLevel;
  probability: number; // 0 to 1
  reasons: string[];
}

export interface Citation {
  state: string;
  section: string;
  sourceUrl: string;
  chunkId: string;
  retrievedAt: string;
}

export type AskResult =
  | { status: "answered"; answer: string; citations: Citation[] }
  | { status: "not_found"; message?: string };

/** One state's licensing data, as served by GET /states (openapi.yaml, schema "State"). */
export interface StateInfo {
  code: string;
  name: string;
  bond: { min: number | null; max: number | null; formulaText: string | null } | null;
  netWorth: { min: number | null; text: string | null } | null;
  fees: { application: number | null; annual: number | null; text: string | null } | null;
  timeline: string | null;
  sourceUrl: string | null;
  lastUpdated: string | null;
}