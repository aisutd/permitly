import {
  FormEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import usaMap from "@svg-maps/usa";
import { ask, classify, getStates } from "@/api/client";
import type { Citation, ClassifyResult, StateInfo } from "@/api/types";

const mapLocations: { id: string; name: string; path: string }[] =
  usaMap.locations;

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

/** Split "First sentence. More detail." into a headline and the rest. */
function headline(text: string | null | undefined): [string | null, string | null] {
  if (!text) return [null, null];
  const match = /^(.+?\.)\s+(.+)$/s.exec(text);
  return match ? [match[1], match[2]] : [text, null];
}

function getProfile(state: StateInfo | undefined) {
  const minimum = state?.bond?.min;
  const maximum = state?.bond?.max;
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
    fees: formatAmount(state?.fees?.application),
  };
}

function StateRequirements({
  state,
  profile,
}: {
  state: StateInfo;
  profile: ReturnType<typeof getProfile>;
}) {
  // fees.text may carry a "Renewal: ..." part; show it under the renewal fee.
  const [applicationNote, renewalNote] = (state.fees?.text ?? "").split(/\s*Renewal:\s*/, 2);
  const [timeline, timelineNote] = headline(state.timeline);
  const sourceDate = state.lastUpdated;

  return (
    <>
      <dl className="detail-grid">
        <div>
          <dt>Surety bond</dt>
          <dd>
            <strong>{profile.bond}</strong>
            {state.bond?.formulaText && <span>{state.bond.formulaText}</span>}
          </dd>
        </div>
        <div>
          <dt>Minimum net worth</dt>
          <dd>
            <strong>{formatAmount(state.netWorth?.min)}</strong>
            {state.netWorth?.text && <span>{state.netWorth.text}</span>}
          </dd>
        </div>
        <div>
          <dt>Application fee</dt>
          <dd>
            <strong>{profile.fees}</strong>
            {applicationNote && <span>{applicationNote}</span>}
          </dd>
        </div>
        <div>
          <dt>Renewal fee</dt>
          <dd>
            <strong>{formatAmount(state.fees?.annual)}</strong>
            {renewalNote && <span>{renewalNote}</span>}
          </dd>
        </div>
        <div>
          <dt>Decision timeline</dt>
          <dd>
            <strong>{timeline ?? "Unavailable"}</strong>
            {timelineNote && <span>{timelineNote}</span>}
          </dd>
        </div>
        <div>
          <dt>Last updated</dt>
          <dd>
            <strong>
              {sourceDate ? (
                <time dateTime={sourceDate}>{sourceDateFormat.format(new Date(sourceDate))}</time>
              ) : (
                "Unavailable"
              )}
            </strong>
            <span>Date of the checked-in source snapshot</span>
          </dd>
        </div>
      </dl>
      {state.sourceUrl && (
        <ul className="state-detail-sources" aria-label="Sources">
          <li><a href={state.sourceUrl}>{state.name} statute (official source)</a></li>
        </ul>
      )}
    </>
  );
}

const classifierResults = {
  "license-likely": "License likely",
  "likely-exempt": "Likely exempt",
  unclear: "Unclear",
} as const;

const examples = [
  {
    id: "remittance",
    description:
      "We’re building an app that lets gig workers send part of their pay to family abroad.",
  },
  {
    id: "marketplace",
    description:
      "A marketplace where buyers pay sellers through our platform. We’re not sure if we hold the funds or our payment partner does.",
  },
] as const;

type Assessment = {
  result: keyof typeof classifierResults;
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
  | { id: string; role: "assistant"; status: "not_found"; message?: string }
  | {
      id: string;
      role: "assistant";
      status: "error";
      text: string;
      question: string;
      stateCode: string;
    };

// convertor to translate the diff words to API and Figma Make
function toAssessment(result: ClassifyResult): Assessment {
  const p = result.probability;
  // p is the model's probability for the level it picked (one of three), so it is never below ~0.33.
  const confidence = p >= 0.8 ? "High" : p >= 0.6 ? "Medium" : "Low";
  const [firstReason, ...otherReasons] = result.reasons;

  return {
    result:
      result.risk === "high"
        ? "license-likely"
        : result.risk === "low"
          ? "likely-exempt"
          : "unclear",
    confidence,
    reason: firstReason ?? "No explanation was returned.",
    chips:
      otherReasons.length > 0
        ? otherReasons
        : [`${Math.round(p * 100)}% likelihood`],
    demo: false,
  };
}

const suggestedQuestions = [
  { id: "texas-bond", question: "What’s the bond requirement in Texas?" },
  { id: "delaware-license", question: "Does Delaware require a license?" },
  { id: "payroll-exemption", question: "Is payroll processing exempt?" },
] as const;

export default function App() {
  const defaultState = mapLocations.find((state) => state.id === "tx");
  const [selectedExampleId, setSelectedExampleId] = useState("remittance");
  const [description, setDescription] = useState<string>(examples[0].description);  
  const [assessment, setAssessment] = useState<Assessment | null>(null);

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

  // All state licensing data comes from the backend (GET /states).
  const [states, setStates] = useState<Map<string, StateInfo>>(() => new Map());
  const [statesStatus, setStatesStatus] = useState<"loading" | "ready" | "error">("loading");
  const [statesError, setStatesError] = useState("");
  const [statesReload, setStatesReload] = useState(0);

  const selectedState = useMemo(
    () =>
      mapLocations.find((state) => state.id === selectedId) ??
      defaultState ??
      mapLocations[0],
    [selectedId, defaultState],
  );
  const selectedInfo = states.get(selectedState.id);
  const selectedProfile = getProfile(selectedInfo);
  const selectedExample =
    examples.find((example) => example.id === selectedExampleId) ?? examples[0];
  
  useEffect(() => {
    let cancelled = false;
    setStatesStatus("loading");
    getStates()
      .then((list) => {
        if (cancelled) return;
        setStates(new Map(list.map((state) => [state.code.toLowerCase(), state])));
        setStatesStatus("ready");
      })
      .catch((e) => {
        if (cancelled) return;
        setStatesError(
          e instanceof Error ? e.message : "Something went wrong. Please try again.",
        );
        setStatesStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [statesReload]);

  // Assess the first example with the real classifier when the page opens.
  useEffect(() => {
    void assessDescription(examples[0].description);
  }, []);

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

  function selectExample(example: (typeof examples)[number]) {
    setSelectedExampleId(example.id);
    setDescription(example.description);
    void assessDescription(example.description);
  }

  async function assessDescription(input: string = description) {
    const text = input.trim();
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
          : { id, role: "assistant", status: "not_found", message: result.message };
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
                  onClick={() => void assessDescription()}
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
                  : !assessError && assessment && `Classifier result: ${classifierResults[assessment.result]}. Confidence: ${assessment.confidence}. ${assessment.reason}`}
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
              ) : assessment && (
                <>
                  <div className="risk-row">
                    <span>Classifier result</span>
                    <div className="result-output">
                      <div className="classifier-output">
                        <strong className={`risk-badge ${assessment.result}`}>
                          <span aria-hidden="true" />
                          {classifierResults[assessment.result]}
                        </strong>
                        <span className="confidence">
                          Confidence: {assessment.confidence}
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
            <span className="map-count">{statesStatus === "loading" ? "Loading states…" : statesStatus === "error" ? "State data unavailable" : `${states.size} states with data`}</span>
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
                  {state.name} · {getProfile(states.get(state.id)).bandName}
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
                const profile = getProfile(states.get(state.id));
                const summary = states.has(state.id)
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
            {statesStatus === "loading" ? (
              <p className="state-detail-empty" role="status">Loading state requirements…</p>
            ) : statesStatus === "error" ? (
              <div role="alert" className="assessment-error">
                <p>{statesError}</p>
                <button type="button" onClick={() => setStatesReload((n) => n + 1)}>
                  Try again
                </button>
              </div>
            ) : selectedInfo ? (
              <StateRequirements state={selectedInfo} profile={selectedProfile} />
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
                        {m.message ??
                          "I couldn’t find this in the sources I have, so I won’t guess. Try rephrasing, or pick a different state on the map."}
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
