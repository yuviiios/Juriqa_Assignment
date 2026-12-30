"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUp, Bot, Check, Copy, Database, FileCheck2, GitBranch, Globe2, MessageSquarePlus,
  PanelLeft, PanelRight, Scale, Sparkles, Timer, X } from "lucide-react";
import EvidencePanel from "./EvidencePanel";
import { consumeSSE, previewAnswer } from "@/lib/clientSSE";
import type { VerifiedQuote } from "@/lib/quoteVerification";
import { maskPII, type ResearchStep, type WebSearchMode } from "@/lib/researchSources";
import type { SavedMessage } from "@/lib/storage";

export interface DocumentSummary {
  id: string;
  filename: string;
  fileType: "pdf" | "docx";
  fileSize: number;
  uploadedAt: string;
}
export default function ChatPanel({ documents, children, onQuoteClick }: {
  documents: DocumentSummary[];
  children: ReactNode;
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
  const [maxWebResults, setMaxWebResults] = useState(3);
  const [left, setLeft] = useState(false);
  const [right, setRight] = useState(false);
  const [inspected, setInspected] = useState<SavedMessage>();
  const [tab, setTab] = useState("Workflow");
  const [threadId, setThreadId] = useState<string>();
  const [threads, setThreads] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);
  const preview = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const docIds = documents.map(doc => doc.id).join(",");
  const [suggestions, setSuggestions] = useState<{ ids: string; questions: string[] }>();

  useEffect(() => {
    setSuggestions(undefined);
    if (!docIds) return;
    const controller = new AbortController();
    fetch("/api/suggestions?documentIds=" + docIds, { signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(data => {
        if (!controller.signal.aborted && Array.isArray(data?.questions)) {
          setSuggestions({ ids: docIds, questions: data.questions });
        }
      })
      .catch(() => {
        // Suggestions are optional. The composer works even if the lookup fails.
      });
    return () => controller.abort();
  }, [docIds]);

  const storageKey = "juriqa:threads:" + docIds;
  useEffect(() => {
    setThreadId(undefined);
    setCopied(false);
    setThreads([]);
    try {
      const stored = JSON.parse(localStorage.getItem(storageKey) || "[]");
      if (Array.isArray(stored)) setThreads(stored.filter(id => typeof id === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)));
    } catch {
      // Chat remains available when browser storage is disabled.
    }
  }, [storageKey]);

  function newChat() {
    const id = crypto.randomUUID();
    const list = [id, ...threads];
    setThreads(list);
    setThreadId(id);
    try {
      localStorage.setItem(storageKey, JSON.stringify(list));
    } catch {
      setError("This browser cannot remember new conversation IDs.");
    }
    field.current?.focus();
  }

  useEffect(() => {
    setInput("");
    setInspected(undefined);
    setTab("Workflow");
    setLoading(false);
    messagesRef.current = [];
    setMessages([]); setError(""); setDraft(""); setSteps([]);
    let cancelled = false;
    setHistoryReady(false);
    if (docIds) {
      fetch(`/api/history?documentIds=${docIds}${threadId ? "&threadId=" + threadId : ""}`)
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
  }, [docIds, threadId]);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages, draft, steps]);

  function append(message: SavedMessage) {
    const next = [...messagesRef.current, message];
    messagesRef.current = next;
    setMessages(next);
    if (!serverManaged.current || message.incomplete) {
      const body = serverManaged.current
        ? { documentIds: docIds.split(","), threadId, question: next.at(-2)?.content, draft: message.content }
        : { documentIds: docIds.split(","), threadId, messages: next };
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

  const settings = { documentIds: documents.map(doc => doc.id), topK, webSearchMode, maxWebResults, threadId };
  async function send() {
    const question = input.trim();
    if (!question || loading || !historyReady || !docIds) return;
    setInspected(undefined);
    setTab("Workflow");
    setInput(""); setError(""); setDraft(""); setSteps([]);
    draftRef.current = "";
    append({ role: "user", content: maskPII(question).query });
    setLoading(true);
    const controller = new AbortController();
    controllerRef.current = controller;
    let completed = false;
    try {
      const response = await fetch("/api/agentic-chat", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...settings, question }), signal: controller.signal,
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
        const partial = maskPII(previewAnswer(draftRef.current)).query;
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
    const partial = maskPII(previewAnswer(draftRef.current)).query;
    if (partial) append({ role: "assistant", content: partial, incomplete: true, workflow: steps });
    setDraft(""); setSteps([]); setLoading(false);
  }

  const latest = inspected ?? [...messages].reverse().find(m => m.role === "assistant");
  const trace = loading ? steps : latest?.workflow || [];
  const ready = !!docIds && historyReady && !loading;
  const prompts = suggestions?.ids === docIds ? suggestions.questions : [];

  function inspect(message: SavedMessage, panel: string) {
    setInspected(message);
    setTab(panel);
    setRight(window.innerWidth <= 980);
    setLeft(false);
  }

  function togglePanel(side: "left" | "right") {
    const narrow = window.matchMedia("(max-width: 980px)").matches;
    if (side === "left") {
      setLeft(!left);
      if (narrow) setRight(false);
    } else {
      setRight(!right);
      if (narrow) setLeft(false);
    }
  }

  return <>
    <header className="console-header">
      <button aria-label="Toggle knowledge base" onClick={() => togglePanel("left")}><PanelLeft size={20} /></button>
      <a className="brand" href="#" aria-label="Document library">
        <span className="brand-symbol">J<span>.</span></span>
        <span className="brand-name">JURIQA <small>CONTRACT INTELLIGENCE</small></span>
      </a>
      <div className="thread-menu">
        <select aria-label="Conversation" disabled={!ready} value={threadId || ""}
          onChange={e => { setCopied(false); setThreadId(e.target.value || undefined); }}>
          <option value="">Original chat</option>
          {threads.map(id => <option key={id} value={id}>Chat {id.slice(0, 8)}</option>)}
        </select>
        {threadId && <button aria-label="Copy conversation ID" onClick={() => {
          navigator.clipboard.writeText(threadId).then(() => setCopied(true)).catch(() => setError("Could not copy ID."));
        }}>{copied ? <Check size={16} /> : <Copy size={16} />}</button>}
      </div>
      <button className="new-chat" disabled={!ready} onClick={newChat}><MessageSquarePlus size={17} /> New chat</button>
      <button aria-label="Toggle evidence panel" onClick={() => togglePanel("right")}><PanelRight size={20} /></button>
    </header>
    <div className={`studio ${left ? "left-toggle" : ""} ${right ? "right-toggle" : ""}`}>
      {(left || right) && <button className="scrim" aria-label="Dismiss sidebar" onClick={() => { setLeft(false); setRight(false); }} />}
      <aside className="source-desk">
        <button className="dismiss" onClick={() => setLeft(false)}><X size={16} /> Close knowledge base</button>
        <div className="settings-scroll">
          {children}
          <section>
            <h2><Database size={16} /> Contract retrieval</h2>
            <label className="setting">Passages per search
              <select disabled={loading} value={topK} onChange={e => setTopK(Number(e.target.value))}>
                {Array.from({ length: 10 }, (_, i) => <option key={i + 1}>{i + 1}</option>)}
              </select>
            </label>
            <input aria-label="Retrieval depth" disabled={loading} type="range" min={1} max={10} value={topK}
              onChange={e => setTopK(Number(e.target.value))} />
          </section>
          <section>
            <h2><Globe2 size={16} /> Web background <span>Tavily</span></h2>
            <div className="segments" role="group" aria-label="Web background">
              {(["off", "auto", "on"] as const).map(mode => <button key={mode} disabled={loading}
                aria-pressed={mode === webSearchMode} onClick={() => setWebSearchMode(mode)}>{mode}</button>)}
            </div>
            <p>{webSearchMode === "auto" ? "Search when contract citations fail verification." :
              webSearchMode === "on" ? "Search for public background on eligible questions." : "Use only selected contracts."}</p>
            <label className="setting">Max web results
              <select disabled={loading || webSearchMode === "off"} value={maxWebResults}
                onChange={e => setMaxWebResults(Number(e.target.value))}>
                {[1, 2, 3].map(n => <option key={n}>{n}</option>)}
              </select>
            </label>
            {webSearchMode !== "off" && <p>Only supported topics and jurisdictions reach Tavily. Web results appear separately.</p>}
          </section>
        </div>
        <button className="preview-button" onClick={() => preview.current?.showModal()}>{"{ }"} Preview request</button>
      </aside>
      <section className="chat-panel">
        <div className="chat-messages">
          {!messages.length && !loading && <div className="chat-empty">
            <div className="empty-icon"><Bot size={30} /></div>
            <h1>Contract Knowledge Assistant</h1>
            <p>{!docIds ? "Upload or select a contract to get started." :
              documents.length > 1 ? "Compare the selected contracts and open the evidence behind each answer." :
              "Explore clauses, deadlines and exceptions with verified citations and a live workflow."}</p>
            {prompts.length > 0 && <div className="starter-list">{prompts.map((question, index) => {
              const Icon = [Timer, Scale, Sparkles][index];
              return <button key={question} onClick={() => { setInput(question); field.current?.focus(); }}>
                <Icon size={16} />{question}
              </button>;
            })}</div>}
          </div>}
          {messages.map((message, index) => <article className={`message ${message.role}`} key={index}>
            {message.incomplete && <div className="draft-warning">Stopped draft · Unverified</div>}
            <div className="message-body">{message.content.split(/(\[\d+\])/g).map((part, i) => {
              const quote = message.quotes?.[Number(part.slice(1, -1)) - 1];
              return quote && /^\[\d+\]$/.test(part) ? <button key={i} className="citation"
                onClick={() => onQuoteClick(quote)} title={quote.text} aria-label={`Open verified quote ${part} from ${quote.documentName}`}>
                {part}
              </button> : part;
            })}</div>
            {message.role === "assistant" && <div className="answer-actions">
              {!!message.quotes?.length && <span><FileCheck2 size={14} /> {message.quotes.length} verified {message.quotes.length === 1 ? "quote" : "quotes"}</span>}
              {message.workflow && !loading && <button onClick={() => inspect(message, "Workflow")}>
                <GitBranch size={14} /> Workflow
              </button>}
              {!loading && !!message.webResults?.length && <button onClick={() => inspect(message, "Citations")}>
                <Globe2 size={14} /> {message.webResults.length} web results
              </button>}
            </div>}
          </article>)}
          {loading && <div className="message assistant draft-message" role="status">
            <strong>{steps.at(-1)?.heading || "Preparing your question…"}</strong>
            {draft && <div className="message-body"><span className="draft-warning">Unverified draft</span>{"\n"}{draft}</div>}
          </div>}
          {error && <div className="error-banner" role="alert">{error}</div>}
          <div ref={endRef} />
        </div>
        <form className="chat-composer" onSubmit={event => { event.preventDefault(); void send(); }}>
          <textarea ref={field} value={input} onChange={e => setInput(e.target.value)}
            onKeyDown={event => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void send();
              }
            }}
            placeholder={docIds ? "Ask about your contract, obligations or risks…" : "Select a contract to send a question…"}
            rows={2} disabled={loading} maxLength={4000} aria-label="Question" />
          <div className="composer-bottom">
            <span className="chip">Top K · {topK}</span><span className="chip web">Web · {webSearchMode}</span>
            {loading ? <button type="button" className="stop-button" onClick={stop}>Stop</button> :
              <button type="submit" className="send" disabled={!input.trim() || !ready}>Send <ArrowUp size={17} /></button>}
          </div>
        </form>
        <div className="composer-note">Enter to send · Shift + Enter for a new line</div>
      </section>
      <EvidencePanel onClose={() => setRight(false)} previous={!!inspected && inspected !== messages.at(-1)} onLatest={() => setInspected(undefined)} tab={tab} onTab={setTab} trace={trace} loading={loading} latest={latest} onQuoteClick={onQuoteClick} />
    </div>
    <dialog ref={preview} className="request-preview" aria-label="Request preview">
      <div className="dialog-title"><strong>Request preview</strong>
        <button aria-label="Close preview" onClick={() => preview.current?.close()}><X size={20} /></button>
      </div>
      <p>POST /api/agentic-chat · Recognized identifiers are masked in this preview.</p>
      <pre>{JSON.stringify({ ...settings, question: maskPII(input.trim()).query }, null, 2)}</pre>
    </dialog>
  </>;
}
