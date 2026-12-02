import { ApiError } from "./errors";
import type { AskResult, ClassifyResult, StateDetail, StateSummary } from "./types";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function mockClassify(description: string): Promise<ClassifyResult> {
  await sleep(800);
  const d = description.toLowerCase();
  if (d.includes("error")) throw new ApiError("The classifier is unavailable. Please try again.");
  if (d.includes("remit") || d.includes("money") || d.includes("transfer")) {
    return {
      risk_level: "high",
      probability: 0.92,
      reasons: ["Moves money on behalf of customers", "Mentions cross-border transfers"],
    };
  }
  if (d.includes("bake") || d.includes("sell")) {
    return { risk_level: "low", probability: 0.88, reasons: ["Sells goods only; no money transmission"] };
  }
  return { risk_level: "medium", probability: 0.55, reasons: ["Description is ambiguous"] };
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

export async function mockGetStates(): Promise<StateSummary[]> {
  await sleep(500);
  return [
    { code: "TX", name: "Texas" },
    { code: "CA", name: "California" },
    { code: "NY", name: "New York" },
  ];
}

export async function mockGetState(code: string): Promise<StateDetail> {
  await sleep(500);
  if (code === "FL") throw new ApiError("Couldn't load Florida's requirements. Please try again.");
  if (code === "WY") return { code, name: code, requirements: [] };
  return { code, name: code, requirements: ["Sample requirement"] };
}
