import {
  FormEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import usaMap from "@svg-maps/usa";
import { ask, classify, getStates } from "@/api/client";
import type { Citation, ClassifyResult } from "@/api/types";
type NumericField = { value: number | null; note: string };

type StateRecord = {
  record_info: { source_date: string };
  fields: {
    bond_structure: { note: string };
    bond_min_usd: NumericField;
    bond_max_usd: NumericField;
    net_worth_min_usd: NumericField;
    application_fee_usd: NumericField;
    renewal_fee_usd: NumericField;
    decision_days: NumericField;
  };
  sources: { label: string; href: string }[];
  bondFormula?: (minimum: string, maximum: string) => string;
};

const mapLocations: { id: string; name: string; path: string }[] =
  usaMap.locations;

type LiveState = {
  code: string;
  name: string;
  bond?: { min?: number | null; max?: number | null; formula_text?: string | null } | null;
  net_worth?: { min?: number | null; text?: string | null } | null;
  fees?: { application?: number | null; annual?: number | null; text?: string | null } | null;
  timeline?: string | number | null;
  source_url?: string | null;
  last_updated?: string | null;
};

function toStateRecords(rows: LiveState[]) {
  const records = new Map<string, StateRecord>();
  const numeric = (value?: number | null, note?: string | null): NumericField => ({
    value: typeof value === "number" && Number.isFinite(value) ? value : null,
    note: note ?? "",
  });
  for (const row of rows) {
    if (!row.bond && !row.net_worth && !row.fees && row.timeline == null) continue;
    records.set(row.code.toLowerCase(), {
      record_info: { source_date: row.last_updated ?? "" },
      fields: {
        bond_structure: { note: row.bond?.formula_text ?? "" },
        bond_min_usd: numeric(row.bond?.min),
        bond_max_usd: numeric(row.bond?.max),
        net_worth_min_usd: numeric(row.net_worth?.min, row.net_worth?.text),
        application_fee_usd: numeric(row.fees?.application, row.fees?.text),
        renewal_fee_usd: numeric(row.fees?.annual),
        decision_days: numeric(null, row.timeline == null ? "" : typeof row.timeline === "number" ? `${row.timeline} days` : row.timeline),
      },
      sources: row.source_url && /^https?:\/\//i.test(row.source_url) ? [{ label: `${row.name} source`, href: row.source_url }] : [],
    });
  }
  return records;
}

const statesByName = [...mapLocations].sort((first, second) =>
  first.name.localeCompare(second.name),
);

const sourceDateFormat = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeZone: "UTC",
});

const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

const bondBands = [
  { name: "$5,000,000 or more", className: "strict", minimum: 5_000_000 },
  {
    name: "$1,000,000 to under $5,000,000",
    className: "moderate",
    minimum: 1_000_000,
  },
  { name: "Under $1,000,000", className: "lenient", minimum: 0 },
];

const legend = [...bondBands, { name: "No data", className: "no-data" }];

function formatAmount(amount: number | null | undefined) {
  return amount == null ? "Unavailable" : usd.format(amount);
}

function getProfile(stateId: string, stateRecords: Map<string, StateRecord>) {
  const record = stateRecords.get(stateId)?.fields;
  const minimum = record?.bond_min_usd.value;
  const maximum = record?.bond_max_usd.value;
  const applicationFee = record?.application_fee_usd.value;
  const band =
    maximum == null
      ? undefined
      : bondBands.find((band) => maximum >= band.minimum);
  const bond =
    minimum != null && maximum != null && minimum !== maximum
      ? `${usd.format(minimum)}–${usd.format(maximum)}`
      : formatAmount(maximum ?? minimum);

  return {
    risk: band?.className ?? "no-data",
    bandName: band?.name ?? "No data",
    bond,
    fees: formatAmount(applicationFee),
  };
}

function StateRequirements({
  record,
  profile,
}: {
  record: StateRecord;
  profile: ReturnType<typeof getProfile>;
}) {
  const fields = record.fields;
  const decisionDays = fields.decision_days.value;
  const sourceDate = record.record_info.source_date;
  const bondFormula = record.bondFormula?.(
    formatAmount(fields.bond_min_usd.value),
    formatAmount(fields.bond_max_usd.value),
  );
  const bondNote = bondFormula || fields.bond_min_usd.note || fields.bond_structure.note;

  return (
    <>
      <dl className="detail-grid">
        <div>
          <dt>Surety bond</dt>
          <dd>
            <strong>{profile.bond}</strong>
            {bondNote && <span>{bondNote}</span>}
          </dd>
        </div>
        <div>
          <dt>Minimum net worth</dt>
          <dd>
            <strong>{formatAmount(fields.net_worth_min_usd.value)}</strong>
            {fields.net_worth_min_usd.note && <span>{fields.net_worth_min_usd.note}</span>}
          </dd>
        </div>
        <div>
          <dt>Application fee</dt>
          <dd>
            <strong>{profile.fees}</strong>
            {fields.application_fee_usd.note && <span>{fields.application_fee_usd.note}</span>}
          </dd>
        </div>
        <div>
          <dt>Renewal fee</dt>
          <dd>
            <strong>{formatAmount(fields.renewal_fee_usd.value)}</strong>
            {fields.renewal_fee_usd.note && <span>{fields.renewal_fee_usd.note}</span>}
          </dd>
        </div>
        <div>
          <dt>Decision timeline</dt>
          <dd>
            <strong>{decisionDays == null ? "Unavailable" : `${decisionDays} days after the application is complete`}</strong>
            {fields.decision_days.note && <span>{fields.decision_days.note}</span>}
          </dd>
        </div>
        <div>
          <dt>Last updated</dt>
          <dd>
            <strong>{sourceDate && Number.isFinite(Date.parse(sourceDate)) ? <time dateTime={sourceDate}>{sourceDateFormat.format(new Date(sourceDate))}</time> : "Unavailable"}</strong>
            <span>Date supplied by the database</span>
          </dd>
        </div>
      </dl>
      <ul className="state-detail-sources" aria-label="Sources">
        {record.sources.map(({ label, href }) => (
          <li key={href}><a href={href}>{label}</a></li>
        ))}
      </ul>
    </>
  );
}

const classifierResults = {
  "license-likely": "License likely",
  "likely-exempt": "Likely exempt",
  unclear: "Unclear",
} as const;

const liveRiskClasses = {
  high: "license-likely",
  medium: "unclear",
  low: "likely-exempt",
} as const;

const examples = [
  {
    id: "remittance",
    description:
      "We’re building an app that lets gig workers send part of their pay to family abroad.",
    result: "license-likely",
    confidence: "High",
    reason:
      "Your app receives workers’ pay and sends it to family abroad, which most states treat as money transmission.",
    chips: ["holds funds", "pays third parties", "cross-border"],
  },
  {
    id: "marketplace",
    description:
      "A marketplace where buyers pay sellers through our platform. We’re not sure if we hold the funds or our payment partner does.",
    result: "unclear",
    confidence: "Low",
    reason:
      "Depends on who holds the funds and whether you act as the seller’s agent.",
    chips: ["funds holder unknown", "possible agent of payee"],
  },
] as const;

type Assessment = {
  result: keyof typeof classifierResults;
  riskLevel?: ClassifyResult["risk_level"];
  confidence: string;
  reason: string;
  chips: readonly string[];
  demo: boolean;
};

type ChatMessage =
  | { id: string; role: "user"; text: string }
  | { id: string; role: "assistant"; status: "loading" }
  | {
      id: string;
      role: "assistant";
      status: "answered";
      text: string;
      citations: Citation[];
    }
  | { id: string; role: "assistant"; status: "not_found" }
  | {
      id: string;
      role: "assistant";
      status: "error";
      text: string;
      question: string;
      stateCode: string;
    };

function toAssessment(result: ClassifyResult): Assessment {
  const [firstReason, ...otherReasons] = result.reasons;

  return {
    result: liveRiskClasses[result.risk_level],
    riskLevel: result.risk_level,
    confidence: new Intl.NumberFormat("en-US", {
      style: "percent",
      maximumFractionDigits: 1,
    }).format(result.probability),
    reason: firstReason ?? "No explanation was returned.",
    chips: otherReasons,
    demo: false,
  };
}

function assessmentLabel(assessment: Assessment) {
  const level = assessment.riskLevel;
  return level
    ? `${level[0].toUpperCase()}${level.slice(1)} risk`
    : classifierResults[assessment.result];
}

const suggestedQuestions = [
  {
    id: "texas-bond",
    question: "What’s the bond requirement in Texas?",
    answer:
      "Texas requires the greater of $100,000 or 100% of your average daily money transmission liability, capped at $500,000.",
    citation: "Texas Finance Code Ch. 152",
  },
  {
    id: "montana-license",
    question: "Does Montana require a license?",
    answer:
      "In this sample, Montana does not require a state money transmitter license, but federal requirements may still apply.",
    citation: "Montana Code Annotated",
  },
  {
    id: "payroll-exemption",
    question: "Is payroll processing exempt?",
    answer:
      "Payroll processing may be exempt when the provider acts only as an agent and does not control the underlying funds flow.",
    citation: "State payroll exemption",
  },
] as const;

export default function App() {
  const defaultState = mapLocations.find((state) => state.id === "tx");
  const [selectedExampleId, setSelectedExampleId] = useState("remittance");
  const [description, setDescription] = useState<string>(examples[0].description);  
  const [assessment, setAssessment] = useState<Assessment>({
    result: examples[0].result,
    confidence: examples[0].confidence,
    reason: examples[0].reason,
    chips: examples[0].chips,
    demo: false,
  });

  const [assessError, setAssessError] = useState("");
  const [isAssessing, setIsAssessing] = useState(false);
  const [selectedId, setSelectedId] = useState("tx");
  const [query, setQuery] = useState("");
  const [chatOpen, setChatOpen] = useState(false);
  const [chatQuery, setChatQuery] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const busy = messages.some(
    (m) => m.role === "assistant" && m.status === "loading",
  );
  const chatDialogRef = useRef<HTMLDialogElement>(null);
  const chatCloseRef = useRef<HTMLButtonElement>(null);
  const chatSendRef = useRef<HTMLButtonElement>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  const chatQuestionRef = useRef<HTMLInputElement>(null);
  const chatOpenerRef = useRef<HTMLElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const [stateRecords, setStateRecords] = useState<Map<string, StateRecord>>(() => new Map());
  const [detailStatus, setDetailStatus] = useState<"loading" | "success" | "error">("loading");
  const [detailError, setDetailError] = useState("");
  const [detailReload, setDetailReload] = useState(0);

  const assessmentTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const selectedState = useMemo(
    () =>
      mapLocations.find((state) => state.id === selectedId) ??
      defaultState ??
      mapLocations[0],
    [selectedId, defaultState],
  );
  const selectedProfile = getProfile(selectedState.id, stateRecords);
  const selectedRecord = stateRecords.get(selectedState.id);
  const selectedExample =
    examples.find((example) => example.id === selectedExampleId) ?? examples[0];
  
  useEffect(() => {
    let cancelled = false;
    setDetailStatus("loading");
    getStates()
      .then((rows) => {
        if (cancelled) return;
        setStateRecords(toStateRecords(rows));
        setDetailStatus("success");
      })
      .catch((e) => {
        if (cancelled) return;
        setDetailError(e instanceof Error ? e.message : "Unable to load state data.");
        setDetailStatus("error");
      });
    return () => { cancelled = true; };
  }, [detailReload]);

  useEffect(() => {
    const dialog = chatDialogRef.current;
    if (chatOpen && dialog && !dialog.open) {
      dialog.showModal();
      chatQuestionRef.current?.focus({ preventScroll: true });
    }
  }, [chatOpen]);

  useEffect(() => {
    const end = chatEndRef.current;
    const thread = end?.parentElement;
    if (thread) thread.scrollTop = thread.scrollHeight;
  }, [chatOpen, messages]);

  useEffect(
    () => () => {
      if (assessmentTimer.current) {
        clearTimeout(assessmentTimer.current);
      }
    },
    [],
  );

  function selectExample(example: (typeof examples)[number]) {
    if (assessmentTimer.current) {
      clearTimeout(assessmentTimer.current);
    }
    setIsAssessing(false);
    setSelectedExampleId(example.id);
    setDescription(example.description);
    setAssessment({
      result: example.result,
      confidence: example.confidence,
      reason: example.reason,
      chips: example.chips,
      demo: false,
    });
  }

  async function assessDescription() {
  const text = description.trim();
  if (!text) {
    setAssessError("Please describe your product first.");
    return;
  }
  setAssessError("");
  setIsAssessing(true);
  try {
    const result = await classify(text);
    setAssessment(toAssessment(result));
  } catch (e) {
    setAssessError(
      e instanceof Error ? e.message : "Something went wrong. Please try again.",
    );
  } finally {
    setIsAssessing(false);
  }
}

  function assessDescriptionOld() {
    if (assessmentTimer.current) {
      clearTimeout(assessmentTimer.current);
    }
    setIsAssessing(true);

    assessmentTimer.current = setTimeout(() => {
      const normalized = description.toLowerCase();
      const likelyTerms = ["hold", "wallet", "send", "transfer"].filter(
        (term) => normalized.includes(term),
      );
      const exemptTerms = ["software", "never touch", "bank"].filter((term) =>
        normalized.includes(term),
      );

      if (likelyTerms.length > 0) {
        setAssessment({
          result: "license-likely",
          confidence: "High",
          reason:
            "The demo found language suggesting your product may receive or move funds.",
          chips: likelyTerms,
          demo: true,
        });
      } else if (exemptTerms.length > 0) {
        setAssessment({
          result: "likely-exempt",
          confidence: "High",
          reason:
            "The demo found language suggesting software-only services or a bank-controlled funds flow.",
          chips: exemptTerms,
          demo: true,
        });
      } else {
        setAssessment({
          result: "unclear",
          confidence: "Low",
          reason: "The demo did not find a clear funds-flow signal.",
          chips: ["no keyword match"],
          demo: true,
        });
      }

      setIsAssessing(false);
      assessmentTimer.current = null;
    }, 1500);
  }

  function selectState(id: string, name: string) {
    setSelectedId(id);
    setQuery(`What's the bond requirement in ${name}?`);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    chatOpenerRef.current =
      submitter instanceof HTMLElement ? submitter : null;
    setChatOpen(true);
    sendQuestion(query);
  }

  async function runAsk(question: string, id: string, stateCode: string) {
    let reply: ChatMessage;
    try {
      const result = await ask(question, stateCode);
      reply =
        result.status === "answered"
          ? {
            id,
            role: "assistant",
            status: "answered",
            text: result.answer,
            citations: result.citations,
          }
          : { id, role: "assistant", status: "not_found" };
    } catch (e) {
      reply = {
        id,
        role: "assistant",
        status: "error",
        text:
          e instanceof Error
            ? e.message
            : "Something went wrong. Please try again.",
        question,
        stateCode,
      };
    }
    setMessages((prev) => prev.map((m) => (m.id === id ? reply : m)));
  }

  function sendQuestion(raw: string) {
    const question = raw.trim();
    if (!question || busy) return;
    const loadingId = crypto.randomUUID();
    setMessages((prev) => [
      ...prev,
      { id: crypto.randomUUID(), role: "user", text: question },
      { id: loadingId, role: "assistant", status: "loading" },
    ]);
    chatQuestionRef.current?.focus();
    void runAsk(question, loadingId, selectedId.toUpperCase());
  }

  function retryQuestion(id: string, question: string, stateCode: string) {
    if (busy) return;
    chatQuestionRef.current?.focus();
    const loading: ChatMessage = { id, role: "assistant", status: "loading" };
    setMessages((prev) => prev.map((m) => (m.id === id ? loading : m)));
    void runAsk(question, id, stateCode);
  }

  function handleChatSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!chatQuery.trim() || busy) return;
    sendQuestion(chatQuery);
    setChatQuery("");
  }

  return (
    <main className="page-shell">
      <a className="skip-link" href="#assess">Skip to assessment</a>
      <header className="site-header">
        <a className="brand" href="#" aria-label="Permitly home">
          <span className="brand-mark" aria-hidden="true">
            P
          </span>
          <span>Permitly</span>
        </a>
        <nav className="primary-nav" aria-label="Primary navigation">
          <a href="#assess">Assess</a>
          <a href="#state-map">State map</a>
          <a href="#ask">Ask</a>
          <a href="#how-it-works">How it works</a>
        </nav>
        <a className="nav-cta" href="#assess">
          Try a description
        </a>
      </header>

      <div className="workflow-progress" aria-label="Permitly workflow">
        <span>1 Describe</span>
        <span aria-hidden="true">→</span>
        <span className="active" aria-current="step">
          2 Assess
        </span>
        <span aria-hidden="true">→</span>
        <span>3 Explore states</span>
      </div>

      <section className="hero" id="assess" tabIndex={-1} aria-labelledby="page-title">
        <div className="hero-copy">
          <h1 id="page-title">
            <span className="headline-line">Know where your product</span>
            <span className="headline-line headline-accent">
              needs permission.
            </span>
          </h1>
          <p className="hero-description">
            Turn a product description into a clear first look at state money
            transmitter licensing exposure, bonds, and filing fees.
          </p>

          <section className="workflow-stage" aria-labelledby="describe-step">
            <p className="section-step" id="describe-step">
              1 Describe
            </p>
            <div className="example-picker" aria-label="Example descriptions">
              {examples.map((example, index) => (
                <button
                  className={`example-option ${
                    selectedExample.id === example.id ? "active" : ""
                  }`}
                  key={example.id}
                  type="button"
                  aria-pressed={selectedExample.id === example.id}
                  onClick={() => selectExample(example)}
                >
                  <span>Example {index + 1}</span>
                  {example.description}
                </button>
              ))}
            </div>
            <div className="scenario-card">
              <p className="scenario-label">Product description</p>
              <label className="sr-only" htmlFor="product-description">
                Product description
              </label>
              <textarea
                className="scenario-input"
                id="product-description"
                ref={descriptionRef}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                rows={3}
              />
              <div className="assessment-action">
                <button
                  type="button"
                  onClick={assessDescription}
                  disabled={isAssessing || !description.trim()}
                >
                  Assess
                </button>
              </div>
            </div>
          </section>

          <section className="workflow-stage" aria-labelledby="assess-step">
            <p className="section-step active" id="assess-step">
              2 Assess
            </p>
            <div className="scenario-card assessment-card">
              <p className="sr-only" role="status">
                {isAssessing
                  ? "Checking state statutes…"
                  : !assessError && `Classifier result: ${assessmentLabel(assessment)}. ${assessment.demo ? "Confidence" : "Model probability"}: ${assessment.confidence}. ${assessment.reason}`}
              </p>
              {assessError && !isAssessing && (
                <div role="alert" className="assessment-error">
                  <p>{assessError}</p>
                  <button
                    type="button"
                    onClick={() => {
                      descriptionRef.current?.focus();
                      void assessDescription();
                    }}
                  >
                    Try again
                  </button>
                </div>
              )}
            
              {isAssessing ? (
                <div className="assessment-progress">
                  <span>Checking state statutes…</span>
                  <div className="progress-track" aria-hidden="true">
                    <span />
                  </div>
                </div>
              ) : (
                <>
                  <div className="risk-row">
                    <span>Classifier result</span>
                    <div className="result-output">
                      <div className="classifier-output">
                        <strong className={`risk-badge ${assessment.result}`}>
                          <span aria-hidden="true" />
                          {assessmentLabel(assessment)}
                        </strong>
                        <span className="confidence">
                          {assessment.demo ? "Confidence" : "Model probability"}: {assessment.confidence}
                        </span>
                      </div>
                      {assessment.demo && (
                        <span className="demo-logic">
                          Demo logic, not the real model.
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="result-reason" id="how-it-works" tabIndex={-1}>
                    <p className="result-reason-title">Why this result</p>
                    <p>{assessment.reason}</p>
                    <div
                      className="reason-chips"
                      aria-label="Classification signals"
                    >
                      {assessment.chips.map((chip) => (
                        <span key={chip}>{chip}</span>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>

            <form className="prompt-bar" id="ask" tabIndex={-1} onSubmit={handleSubmit}>
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
              >
                <path
                  d="m21 21-4.35-4.35m2.35-5.4A7.75 7.75 0 1 1 3.5 11.25a7.75 7.75 0 0 1 15.5 0Z"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                />
              </svg>
              <label className="sr-only" htmlFor="state-prompt">
                Ask Permitly about state requirements
              </label>
              <input
                id="state-prompt"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="What's the bond requirement in Texas?"
              />
              <button type="submit" aria-haspopup="dialog">
                Ask Permitly
                <span aria-hidden="true">↗</span>
              </button>
            </form>
          </section>
        </div>

        <div className="map-panel" id="state-map" tabIndex={-1}>
          <p className="section-step">3 Explore states</p>
          <div className="map-heading">
            <div>
              <p className="kicker">State requirements</p>
              <h2>Licensing strictness by state</h2>
            </div>
            <span className="map-count">{detailStatus === "loading" ? "Loading states…" : detailStatus === "error" ? "State data unavailable" : `${stateRecords.size} states with data`}</span>
          </div>

          <div className="state-picker">
            <label htmlFor="state-picker">Select a state</label>
            <select
              id="state-picker"
              value={selectedId}
              aria-controls="state-details"
              onChange={(event) =>
                selectState(
                  event.currentTarget.value,
                  statesByName[event.currentTarget.selectedIndex].name,
                )
              }
            >
              {statesByName.map((state) => (
                <option key={state.id} value={state.id}>
                  {state.name} · {getProfile(state.id, stateRecords).bandName}
                </option>
              ))}
            </select>
          </div>
          <div className="map-wrap">
            <svg
              className="usa-map"
              viewBox={usaMap.viewBox}
              role="group"
              aria-label="Maximum surety bonds by state"
            >
              {mapLocations.map((state) => {
                const profile = getProfile(state.id, stateRecords);
                const summary = stateRecords.has(state.id)
                  ? `${state.name} · Surety bond: ${profile.bond} · Application fee: ${profile.fees}`
                  : `${state.name} · No data`;
                return (
                  <path
                    className={`state-shape ${profile.risk} ${
                      selectedId === state.id ? "selected" : ""
                    }`}
                    key={state.id}
                    d={state.path}
                    role="button"
                    tabIndex={-1}
                    aria-label={summary}
                    aria-pressed={selectedId === state.id}
                    onClick={() => selectState(state.id, state.name)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        selectState(state.id, state.name);
                      }
                    }}
                  >
                    <title>{summary}</title>
                  </path>
                );
              })}
            </svg>
          </div>
          <p className="map-note">
            Colors show the maximum surety bond in the available data.
          </p>

          <div className="legend" aria-label="Maximum surety bond legend">
            {legend.map((item) => (
              <div className="legend-item" key={item.name}>
                <span className={`legend-dot ${item.className}`} />
                {item.name}
              </div>
            ))}
          </div>

          <section id="state-details" className="state-detail" aria-labelledby="state-detail-title">
            <div className="state-detail-heading">
              <div>
                <p className="scenario-label">Selected state</p>
                <h3 id="state-detail-title">{selectedState.name}</h3>
              </div>
            </div>
            <p className="state-band" role="status">
              {selectedState.name} · Maximum bond category: {selectedProfile.bandName}
            </p>
            {detailStatus === "loading" ? (
              <p role="status">Loading state requirements…</p>
            ) : detailStatus === "error" ? (
              <div role="alert"><p>{detailError}</p><button type="button" onClick={() => setDetailReload((n) => n + 1)}>Try again</button></div>
            ) : selectedRecord ? (
              <StateRequirements record={selectedRecord} profile={selectedProfile} />
            ) : (
              <p className="state-detail-empty">
                No licensing data is available for {selectedState.name} in this dataset.
              </p>
            )}
          </section>
        </div>
      </section>

    <footer>
      <span>Demo only · Sample data, not verified legal requirements</span>
      <span>
      Permitly provides preliminary information, not legal advice.
      Verify requirements with state regulators or qualified legal counsel.
      </span>
    </footer>

      {chatOpen && (
        <dialog
          ref={chatDialogRef}
          className="chat-panel"
          aria-labelledby="chat-title"
          aria-describedby="chat-disclaimer"
          onClose={() => {
            setChatOpen(false);
            chatOpenerRef.current?.focus();
          }}
          onClick={(event) => {
            const dialog = event.currentTarget;
            if (event.target === dialog && event.clientX < dialog.getBoundingClientRect().left) {
              dialog.close();
            }
          }}
          onKeyDown={(event) => {
            if (event.key !== "Tab") return;
            const first = chatCloseRef.current;
            const last = chatSendRef.current;
            const boundary = event.shiftKey ? first : last;
            const destination = event.shiftKey ? last : first;
            if (event.target === boundary && destination) {
              event.preventDefault();
              destination.focus();
            }
          }}
        >
            <div className="chat-header">
              <div>
                <p className="scenario-label">Compliance assistant</p>
                <h2 id="chat-title">Ask Permitly</h2>
              </div>
              <button
                className="chat-close"
                ref={chatCloseRef}
                type="button"
                aria-label="Close chat"
                onClick={() => chatDialogRef.current?.close()}
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                >
                  <path
                    d="M6 6l12 12M18 6 6 18"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            </div>
            <p className="chat-disclaimer" id="chat-disclaimer" role="note">
             Demo responses may be incomplete or outdated.
             Verify licensing requirements with official state sources.
             This is not legal advice.
            </p>

            <div className="chat-suggestions">
              <p>Suggested questions</p>
              <div>
                {suggestedQuestions.map((suggestion) => (
                  <button
                    key={suggestion.id}
                    type="button"
                    disabled={busy}
                    onClick={() => sendQuestion(suggestion.question)}
                  >
                    {suggestion.question}
                  </button>
                ))}
              </div>
            </div>

            <div className="chat-thread" role="log" aria-label="Chat messages" tabIndex={0}>
              {messages.length === 0 && (
                <div className="chat-empty">
                  Select a suggested question or ask about any state’s rules.
                </div>
              )}

              {messages.map((m) => {
                if (m.role === "user") {
                  return (
                    <div className="chat-message user-message" key={m.id}>
                      <span>User</span>
                      <p>{m.text}</p>
                    </div>
                  );
                }
                return (
                  <div className="chat-message assistant-message" key={m.id}>
                    <div className="assistant-label">
                      <span className="answer-mark" aria-hidden="true">
                        P
                      </span>
                      Permitly
                    </div>

                    {m.status === "loading" && (
                      <div className="chat-loading" role="status">
                        <span />
                        <span />
                        <span />
                        <em className="sr-only">Searching the sources…</em>
                      </div>
                    )}

                    {m.status === "answered" && (
                      <>
                        <p>{m.text}</p>
                        <div className="citation-list">
                          {m.citations.map((c) => (
                            <a
                              className="citation-chip"
                              key={c.chunkId}
                              href={c.sourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={`Retrieved ${c.retrievedAt}`}
                            >
                              {c.state} {c.section}
                            </a>
                          ))}
                        </div>
                      </>
                    )}

                    {m.status === "not_found" && (
                      <p className="chat-not-found">
                        I couldn’t find this in the sources I have, so I won’t guess. Try
                        rephrasing, or pick a different state on the map.
                      </p>
                    )}

                    {m.status === "error" && (
                      <div className="chat-error" role="alert">
                        <p>{m.text}</p>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => retryQuestion(m.id, m.question, m.stateCode)}
                        >
                          Try again
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
              <div ref={chatEndRef} />
            </div>

            <form className="chat-input" onSubmit={handleChatSubmit}>
              <label className="sr-only" htmlFor="chat-question">
                Ask about any state’s rules
              </label>
              <input
                id="chat-question"
                value={chatQuery}
                onChange={(event) => setChatQuery(event.target.value)}
                placeholder="Ask about any state’s rules…"
                ref={chatQuestionRef}
              />
              <button
                type="submit"
                ref={chatSendRef}
                aria-label="Send question"
                aria-disabled={busy || !chatQuery.trim()}
              >
                <span aria-hidden="true">↗</span>
              </button>
            </form>
        </dialog>
      )}
    </main>
  );
}
