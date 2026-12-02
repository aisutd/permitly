import { ApiError } from "./errors";
import type { AskResult, ClassifyResult, StateInfo } from "./types";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function mockClassify(description: string): Promise<ClassifyResult> {
  await sleep(800);
  const d = description.toLowerCase();
  if (d.includes("error")) throw new ApiError("The classifier is unavailable. Please try again.");
  if (d.includes("remit") || d.includes("money") || d.includes("transfer")) {
    return {
      risk: "high",
      probability: 0.92,
      reasons: ["Moves money on behalf of customers", "Mentions cross-border transfers"],
    };
  }
  if (d.includes("bake") || d.includes("sell")) {
    return { risk: "low", probability: 0.12, reasons: ["Sells goods only; no money transmission"] };
  }
  return { risk: "medium", probability: 0.55, reasons: ["Description is ambiguous"] };
}

export async function mockAsk(question: string, stateCode?: string): Promise<AskResult> {
  await sleep(1000);
  const q = question.toLowerCase();
  if (q.includes("error")) throw new ApiError("The assistant is unavailable. Please try again.");
  if (q.includes("unknown")) return { status: "not_found" };
  return {
    status: "answered",
    answer: `This is a sample answer for ${stateCode ?? "all states"}.`,
    citations: [
      {
        state: stateCode ?? "TX",
        section: "§151.302",
        sourceUrl: "https://example.com/statute",
        chunkId: "tx-151-302-0",
        retrievedAt: "2026-11-01",
      },
    ],
  };
}

const mockState = (code: string, name: string, bondMax: number | null): StateInfo => ({
  code,
  name,
  bond: bondMax == null ? null : { min: 100000, max: bondMax, formulaText: "Sample bond rule" },
  netWorth: { min: 100000, text: null },
  fees: { application: 500, annual: 250, text: null },
  timeline: "90 days after the application is complete.",
  sourceUrl: "https://example.com/statute",
  lastUpdated: "2026-11-01",
});

export async function mockGetStates(): Promise<StateInfo[]> {
  await sleep(500);
  return [mockState("TX", "Texas", 500000), mockState("CA", "California", 7000000), mockState("NY", "New York", null)];
}

export async function mockGetState(code: string): Promise<StateInfo> {
  await sleep(500);
  if (code === "FL") throw new ApiError("Couldn't load Florida's requirements. Please try again.");
  return mockState(code, code, 500000);
}
