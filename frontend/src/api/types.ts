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
  | { status: "not_found" };

export interface StateSummary {
  code: string;
  name: string;
}

export interface StateDetail extends StateSummary {
  requirements: string[];
}