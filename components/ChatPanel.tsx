"use client";

import { useEffect, useRef, useState } from "react";
import { consumeSSE, previewAnswer } from "@/lib/clientSSE";
import type { VerifiedQuote } from "@/lib/quoteVerification";
import { maskPII, safeWebUrl, type ResearchStep, type WebSearchMode } from "@/lib/researchSources";
import type { SavedMessage } from "@/lib/storage";

export interface DocumentSummary {
  id: string;
  filename: string;
  fileType: "pdf" | "docx";
  fileSize: number;
  uploadedAt: string;
}
type Mode = "chat" | "agentic" | "multi";

function ResearchDetails({ workflow, webResults, confidence, coverage }: SavedMessage) {
  const webStatus = workflow?.find((step) => step.heading === "Web search unavailable");
  return <>
    {confidence && coverage && <p className="research-progress">
      Evidence confidence {confidence.label.toLowerCase()} · {coverage.passages} passages reviewed
    </p>}
    {webStatus && <p className="draft-warning">{webStatus.heading}. {webStatus.text}</p>}
    {webResults?.length === 0 && <p className="research-progress">No web results found.</p>}
    {workflow?.length ? <details className="research-details">
      <summary>Research steps ({workflow.length})</summary>
      <ol>{workflow.map((step, index) => <li key={index}>
        <strong>{step.heading}</strong> {step.text}
      </li>)}</ol>
    </details> : null}
    {webResults?.length ? <details className="research-details">
      <summary>Web background ({webResults.length})</summary>
      {webResults.map((source, index) => safeWebUrl(source.url) && <div className="web-result" key={index}>
        <a href={source.url} target="_blank" rel="noopener noreferrer">{source.title} ↗</a>
        <span>{new URL(source.url).hostname} · {source.score}% match</span>
        <p>{source.snippet}</p>
      </div>)}
    </details> : null}
  </>;
}

export default function ChatPanel({ documents, mode, onQuoteClick }: {
  documents: DocumentSummary[];
  mode: Mode;
  onQuoteClick: (quote: VerifiedQuote) => void;
}) {
  const [messages, setMessages] = useState<SavedMessage[]>([]);
  const [input, setInput] = useState("");
  const [draft, setDraft] = useState("");
  const [steps, setSteps] = useState<ResearchStep[]>([]);
  const [topK, setTopK] = useState(4);
  const [webSearchMode, setWebSearchMode] = useState<WebSearchMode>("off");
  const [loading, setLoading] = useState(false);
  const [historyReady, setHistoryReady] = useState(false);
  const serverManaged = useRef(false);
  const [error, setError] = useState("");
  const controllerRef = useRef<AbortController | null>(null);
  const draftRef = useRef("");
  const messagesRef = useRef<SavedMessage[]>([]);
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
  const endRef = useRef<HTMLDivElement>(null);
  const documentId = mode === "multi" ? null : documents[0]?.id;
  const docIds = documents.map(doc => doc.id).join(",");

  useEffect(() => {
    messagesRef.current = [];
    setMessages([]); setError(""); setDraft(""); setSteps([]);
    let cancelled = false;
    setHistoryReady(false);
    if (docIds) {
      fetch(`/api/history?documentIds=${docIds}`)
        .then(async (response) => response.ok ? response.json() : Promise.reject(new Error("Could not load chat history")))
        .then((data) => { if (!cancelled) {
          serverManaged.current = data.serverManaged;
          messagesRef.current = data.messages || [];
          setMessages(messagesRef.current);
          setHistoryReady(true);
        } })
        .catch((err) => { if (!cancelled) setError(err.message); });
    }
    return () => { cancelled = true; controllerRef.current?.abort(); };
  }, [docIds]);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages, draft, steps]);

  function append(message: SavedMessage) {
    const next = [...messagesRef.current, message];
    messagesRef.current = next;
    setMessages(next);
    if (serverManaged.current ? message.incomplete : documentId) {
      const body = serverManaged.current
        ? { documentIds: docIds.split(","), question: next.at(-2)?.content, draft: message.content }
        : { documentId, messages: next };
      saveQueue.current = saveQueue.current
        .catch(() => undefined)
        .then(async () => {
          const response = await fetch("/api/history", {
            method: "PUT", headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          });
          if (!response.ok) throw new Error("Could not save chat history");
        }).catch((err) => setError(err.message));
    }
  }

  async function send() {
    const question = input.trim();
    if (!question || loading || !historyReady) return;
    setInput(""); setError(""); setDraft(""); setSteps([]);
    draftRef.current = "";
    append({ role: "user", content: mode === "agentic" || serverManaged.current ? maskPII(question).query : question });
    setLoading(true);
    const controller = new AbortController();
    controllerRef.current = controller;
    let completed = false;
    try {
      const endpoint = mode === "multi" ? "/api/multi-chat" :
        mode === "agentic" ? "/api/agentic-chat" : "/api/chat";
      const body = mode === "multi"
        ? { documentIds: documents.map((doc) => doc.id), question }
        : { documentId: documents[0].id, question, ...(mode === "agentic" && { topK, webSearchMode }) };
      const response = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body), signal: controller.signal,
      });
      await consumeSSE(response, (event) => {
        if (controller.signal.aborted || completed) return;
        if (event.error) throw new Error(event.error);
        if (event.step) setSteps((current) => [...current, event.step]);
        if (event.resetDraft) {
          draftRef.current = "";
          setDraft("");
        }
        if (event.token) {
          draftRef.current += event.token;
          setDraft(previewAnswer(draftRef.current));
        }
        if (event.done) {
          completed = true;
          append({ role: "assistant", content: event.answer, quotes: event.quotes || [],
            workflow: event.workflow, webResults: event.webResults, confidence: event.confidence, coverage: event.coverage });
          draftRef.current = "";
          setDraft(""); setSteps([]);
        }
      });
      if (!completed && !controller.signal.aborted) throw new Error("The answer ended before verification completed");
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : "Could not answer");
        const partial = previewAnswer(draftRef.current);
        if (partial) append({ role: "assistant", content: partial, incomplete: true });
      }
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        setLoading(false); setDraft(""); setSteps([]);
      }
    }
  }

  function stop() {
    controllerRef.current?.abort();
    controllerRef.current = null;
    const partial = previewAnswer(draftRef.current);
    if (partial) append({ role: "assistant", content: partial, incomplete: true, workflow: steps });
    setDraft(""); setSteps([]); setLoading(false);
  }

  const [sourceFilter, setSourceFilter] = useState("All");
  const [tab, setTab] = useState("Workflow");
  const latest = [...messages].reverse().find(m => m.role === "assistant");
  const trace = loading ? steps : latest?.workflow || [];
  return <><section className="chat-panel">
    <div className="chat-heading">
      <div>
        <div className="eyebrow">{mode === "multi" ? "CROSS-DOCUMENT ANALYSIS" : mode === "agentic" ? "AGENTIC RESEARCH" : "DOCUMENT QUESTIONS"}</div>
        <h2>{mode === "multi" ? `${documents.length} contracts` : mode === "agentic" ? "Research with tools" : "Ask the contract"}</h2>
      </div>
      <span className="verified-pill">{mode === "agentic" ? "Contract quotes" : "Evidence checked"}</span>
    </div>
    {mode === "multi" && <div className="chat-doc-list">{documents.map((doc) => <span key={doc.id}>{doc.filename}</span>)}</div>}
    <div className="chat-messages">
      {messages.length === 0 && !loading && <div className="chat-empty">
        <div className="empty-icon">§</div>
        <h3>{mode === "agentic" ? "Research this contract" : "Start with a question"}</h3>
        {mode === "agentic" && <div className="starter-list">{["When does this agreement renew?", "Which exceptions affect liability?", "How can either party terminate?"].map(q => <button key={q} onClick={() => setInput(q)}>{q}</button>)}</div>}
        <p>{mode === "multi" ? "Compare terms, obligations or risks across the selected contracts." :
          mode === "agentic" ? "Search for related clauses, inspect sections and follow the research steps as the answer takes shape." :
          "Ask about a clause, obligation, deadline or risk. Answers link to exact contract text."}</p>
      </div>}
      {messages.map((message, index) => <div className={`message ${message.role}`} key={index}>
        <div className="message-label">{message.role === "user" ? "YOU" : message.incomplete ? "STOPPED DRAFT" : "JURIQA ANALYSIS"}</div>
        <div className="message-body">{message.content}</div>
        {message.incomplete && <p className="draft-warning">Generation was stopped before citations could be verified.</p>}
        {message.quotes?.map((quote, quoteIndex) => <button
          type="button" className="citation" key={quoteIndex}
          onClick={() => onQuoteClick(quote)}
          aria-label={`Open verified quote from ${quote.documentName}`}>
          <span className="citation-top"><strong>✓ VERIFIED SOURCE {quoteIndex + 1}</strong><span>{quote.documentName} ↗</span></span>
          <span className="citation-text">“{quote.text}”</span>
        </button>)}
        <ResearchDetails {...message} />
      </div>)}
      {loading && <div className="message assistant draft-message">
        <div role="status">
          <div className="message-label">{steps.at(-1)?.heading || "Reading the document…"}</div>
          {steps.length > 0 && <p className="research-progress">{steps.at(-1)?.text}</p>}
        </div>
        {draft && <div className="message-body"><span className="draft-warning">Unverified draft</span>{"\n"}{draft}</div>}
      </div>}
      {error && <div className="error-banner" role="alert">{error}</div>}
      <div ref={endRef} />
    </div>
    <form className="chat-composer" onSubmit={(event) => { event.preventDefault(); void send(); }}>
      {mode === "agentic" && <div className="research-controls">
        <label>Passages per search
          <select value={topK} onChange={(event) => setTopK(Number(event.target.value))} disabled={loading}>
            {Array.from({ length: 10 }, (_, i) => <option key={i + 1}>{i + 1}</option>)}
          </select>
        </label>
        <label>Web background
          <select value={webSearchMode} disabled={loading}
            onChange={(event) => setWebSearchMode(event.target.value as WebSearchMode)}>
            <option value="off">Off</option>
            <option value="auto">Auto · if evidence is insufficient</option>
            <option value="on">On · every question</option>
          </select>
        </label>
        {webSearchMode !== "off" && <p>Tavily receives a public topic and jurisdiction. Results appear below the contract answer.</p>}
      </div>}
      <textarea value={input} onChange={(event) => setInput(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); } }}
        placeholder={mode === "multi" ? "How do these contracts differ on liability?" : "What does this contract say about termination?"}
        rows={2} disabled={loading} maxLength={4000} aria-label="Question" />
      <div className="composer-bottom">
        <span>Answers are grounded in verified quotes</span>
        {loading ? <button type="button" className="stop-button" onClick={stop}>Stop</button> :
          <button type="submit" className="primary-button" disabled={!input.trim() || !historyReady}>Ask question <span>↗</span></button>}
      </div>
    </form>
  </section>{mode === "agentic" && <aside className="evidence-desk"><div className="desk-label">RESEARCH INSPECTOR</div><h2>Evidence desk</h2>
    <div className="desk-tabs">{["Workflow","Sources","Architecture"].map(t => <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>{t}</button>)}</div>
    {tab === "Workflow" && (trace.length ? <ol className="desk-timeline">{trace.map((s,i) => <li key={i}><strong>{s.heading}</strong><p>{s.text}</p></li>)}</ol> : <p>Ask a question to see the research steps here.</p>)}
    {tab === "Sources" && <><div className="source-filters">{["All","Contracts","Web"].map(f => <button key={f} aria-pressed={f === sourceFilter} onClick={() => setSourceFilter(f)}>{f}</button>)}</div>{sourceFilter !== "Web" && !loading && latest?.quotes?.map((q,i) => <button key={i} className="desk-quote" onClick={() => onQuoteClick(q)}><small>CONTRACT SOURCE {i+1}</small><strong>{q.documentName}</strong>{q.text}</button>)}
      {sourceFilter !== "Contracts" && !loading && latest?.webResults?.filter(r => safeWebUrl(r.url)).map((r,i) => <a key={i} className="desk-quote" href={r.url} target="_blank" rel="noreferrer"><small>PUBLIC BACKGROUND</small>{r.title}</a>)}
      {(loading || (!latest?.quotes?.length && !latest?.webResults?.length)) && <p>Sources appear when a question returns evidence.</p>}</>}
    {tab === "Architecture" && <details className="request-preview"><summary>Preview research request</summary><pre>{JSON.stringify({documentId, question: input.trim(), topK, webSearchMode}, null, 2)}</pre></details>}
    {tab === "Architecture" && <ol className="desk-timeline">{[["Screen question","Mask supported personal identifiers."],["Search contracts","Retrieve passages from the selected document."],["Follow references","Inspect linked clauses and refine the search."],["Verify citations","Match quoted language to the source text."],["Route background","Auto checks for public background when citation verification fails."]].map(([title, detail]) => <li key={title}><strong>{title}</strong><p>{detail}</p></li>)}</ol>}
  </aside>}</>;
}
