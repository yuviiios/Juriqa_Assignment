"use client";

import { useEffect, useRef, useState } from "react";
import { consumeSSE, previewAnswer } from "@/lib/clientSSE";
import type { VerifiedQuote } from "@/lib/quoteVerification";

export interface DocumentSummary {
  id: string;
  filename: string;
  fileType: "pdf" | "docx";
  fileSize: number;
  uploadedAt: string;
}
interface Message {
  role: "user" | "assistant";
  content: string;
  quotes?: VerifiedQuote[];
  incomplete?: boolean;
}
type Mode = "chat" | "agentic" | "multi";

export default function ChatPanel({ documents, mode, onQuoteClick }: {
  documents: DocumentSummary[];
  mode: Mode;
  onQuoteClick: (quote: VerifiedQuote) => void;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [draft, setDraft] = useState("");
  const [progress, setProgress] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const controllerRef = useRef<AbortController | null>(null);
  const draftRef = useRef("");
  const messagesRef = useRef<Message[]>([]);
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
  const endRef = useRef<HTMLDivElement>(null);
  const documentId = mode === "multi" ? null : documents[0]?.id;

  useEffect(() => {
    messagesRef.current = [];
    setMessages([]); setError(""); setDraft(""); setProgress("");
    if (!documentId) return;
    let cancelled = false;
    fetch(`/api/history?documentId=${documentId}`)
      .then(async (response) => response.ok ? response.json() : Promise.reject(new Error("Could not load chat history")))
      .then((data) => { if (!cancelled) { messagesRef.current = data.messages || []; setMessages(messagesRef.current); } })
      .catch((err) => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; controllerRef.current?.abort(); };
  }, [documentId]);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages, draft, progress]);

  function append(message: Message) {
    const next = [...messagesRef.current, message];
    messagesRef.current = next;
    setMessages(next);
    if (documentId) {
      saveQueue.current = saveQueue.current
        .catch(() => undefined)
        .then(async () => {
          const response = await fetch("/api/history", {
            method: "PUT", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ documentId, messages: next }),
          });
          if (!response.ok) throw new Error("Could not save chat history");
        }).catch((err) => setError(err.message));
    }
  }

  async function send() {
    const question = input.trim();
    if (!question || loading) return;
    setInput(""); setError(""); setDraft(""); setProgress("");
    draftRef.current = "";
    append({ role: "user", content: question });
    setLoading(true);
    const controller = new AbortController();
    controllerRef.current = controller;
    let completed = false;
    try {
      const endpoint = mode === "multi" ? "/api/multi-chat" :
        mode === "agentic" ? "/api/agentic-chat" : "/api/chat";
      const body = mode === "multi"
        ? { documentIds: documents.map((doc) => doc.id), question }
        : { documentId: documents[0].id, question };
      const response = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body), signal: controller.signal,
      });
      await consumeSSE(response, (event) => {
        if (event.error) throw new Error(event.error);
        if (event.progress) setProgress(event.progress);
        if (event.token) {
          draftRef.current += event.token;
          setDraft(previewAnswer(draftRef.current));
        }
        if (event.done) {
          completed = true;
          append({ role: "assistant", content: event.answer, quotes: event.quotes || [] });
          setDraft(""); setProgress("");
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
      if (controllerRef.current === controller) controllerRef.current = null;
      setLoading(false); setDraft(""); setProgress("");
    }
  }

  function stop() {
    controllerRef.current?.abort();
    controllerRef.current = null;
    const partial = previewAnswer(draftRef.current);
    if (partial) append({ role: "assistant", content: partial, incomplete: true });
    setDraft(""); setProgress(""); setLoading(false);
  }

  return <section className="chat-panel">
    <div className="chat-heading">
      <div>
        <div className="eyebrow">{mode === "multi" ? "CROSS-DOCUMENT ANALYSIS" : mode === "agentic" ? "AGENTIC RESEARCH" : "DOCUMENT QUESTIONS"}</div>
        <h2>{mode === "multi" ? `${documents.length} contracts` : mode === "agentic" ? "Research with tools" : "Ask the contract"}</h2>
      </div>
      <span className="verified-pill">Evidence checked</span>
    </div>
    {mode === "multi" && <div className="chat-doc-list">{documents.map((doc) => <span key={doc.id}>{doc.filename}</span>)}</div>}
    <div className="chat-messages">
      {messages.length === 0 && !loading && <div className="chat-empty">
        <div className="empty-icon">§</div>
        <h3>Start with a question</h3>
        <p>{mode === "multi" ? "Compare terms, obligations or risks across the selected contracts." :
          mode === "agentic" ? "The researcher can search, inspect sections and then cite exact text." :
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
      </div>)}
      {loading && <div className="message assistant draft-message">
        <div className="message-label">{progress || "DRAFT · VERIFYING CITATIONS"}</div>
        <div className="message-body">{draft || (progress ? "" : "Reading the document…")}</div>
      </div>}
      {error && <div className="error-banner" role="alert">{error}</div>}
      <div ref={endRef} />
    </div>
    <form className="chat-composer" onSubmit={(event) => { event.preventDefault(); void send(); }}>
      <textarea value={input} onChange={(event) => setInput(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); } }}
        placeholder={mode === "multi" ? "How do these contracts differ on liability?" : "What does this contract say about termination?"}
        rows={2} disabled={loading} aria-label="Question" />
      <div className="composer-bottom">
        <span>Answers are grounded in verified quotes</span>
        {loading ? <button type="button" className="stop-button" onClick={stop}>Stop</button> :
          <button type="submit" className="primary-button" disabled={!input.trim()}>Ask question <span>↗</span></button>}
      </div>
    </form>
  </section>;
}
