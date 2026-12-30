"use client";

import { useEffect, useState } from "react";
import DocumentUpload from "@/components/DocumentUpload";
import DocumentViewer from "@/components/DocumentViewer";
import ChatPanel, { DocumentSummary } from "@/components/ChatPanel";
import ComparisonView from "@/components/ComparisonView";
import type { CitationTarget } from "@/components/PDFViewer";
import type { VerifiedQuote } from "@/lib/quoteVerification";

type View = "library" | "chat" | "agentic" | "multi" | "compare" | "select-multi" | "select-compare";

export default function Home() {
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [view, setView] = useState<View>("library");
  const [selectedDoc, setSelectedDoc] = useState<DocumentSummary | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [activeIds, setActiveIds] = useState<string[]>([]);
  const [target, setTarget] = useState<CitationTarget | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/documents").then(async (response) => {
      if (!response.ok) throw new Error("Could not load the document library");
      return response.json();
    }).then(setDocuments).catch((err) => setError(err.message)).finally(() => setLoading(false));
  }, []);

  function open(doc: DocumentSummary, mode: "chat" | "agentic" = "chat") {
    setReader(false); setSelectedDoc(doc); setTarget(null); setView(mode); setError("");
  }
  const [reader, setReader] = useState(false);
  function cited(quote: VerifiedQuote) {
    const doc = documents.find((item) => item.id === quote.documentId);
    if (!doc) return;
    if (selectedDoc?.id !== doc.id || (view !== "chat" && view !== "agentic")) {
      setSelectedDoc(doc); setView("chat");
    }
    setReader(true);
    setTarget({ text: quote.text, occurrence: quote.occurrence, nonce: Date.now() });
  }
  async function remove(doc: DocumentSummary) {
    if (!window.confirm(`Delete "${doc.filename}" and its saved chat history?`)) return;
    try {
      const response = await fetch(`/api/documents?id=${encodeURIComponent(doc.id)}`, { method: "DELETE" });
      if (!response.ok) throw new Error("Could not delete the document");
      setDocuments((current) => current.filter((item) => item.id !== doc.id));
      if (selectedDoc?.id === doc.id) setView("library");
    } catch (err) { setError(err instanceof Error ? err.message : "Could not delete the document"); }
  }
  function toggle(id: string) {
    setSelectedIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }
  const activeDocs = activeIds.map((id) => documents.find((doc) => doc.id === id)).filter(Boolean) as DocumentSummary[];
  const selecting = view === "select-multi" || view === "select-compare";
  const canContinue = view === "select-compare" ? selectedIds.length === 2 : selectedIds.length >= 2 && selectedIds.length <= 4;

  return <div className="app-shell">
    <header className="app-header">
      <button type="button" className="brand" onClick={() => setView("library")} aria-label="Open document library">
        <span className="brand-symbol">J<span>.</span></span>
        <span className="brand-name">JURIQA <small>CONTRACT INTELLIGENCE</small></span>
      </button>
      <div className="header-right"><span className="header-dot" /> CONTRACT WORKSPACE <span className="header-divider" /> NO ACCOUNT REQUIRED</div>
    </header>

    {view === "library" ? <main className="library-page">
      <section className="hero">
        <div className="hero-copy">
          <div className="eyebrow">THE CONTRACT WORKSPACE</div>
          <h1>Contract research<br /><em>workspace</em></h1>
          <p>Explore contracts with AI answers that trace back to exact, verified language. Compare versions and ask questions across your library.</p>

        </div>
        <DocumentUpload onUpload={(doc) => {
          setDocuments((current) => [doc, ...current]);
          open(doc, "agentic");
        }} />
      </section>
      <section className="library-section">
        <div className="section-heading">
          <div><div className="eyebrow">YOUR MATERIALS</div><h2>Document library <span>{documents.length.toString().padStart(2, "0")}</span></h2></div>
          <div className="section-actions">
            <button className="outline-button" disabled={documents.length < 2} onClick={() => { setSelectedIds([]); setView("select-multi"); }}>Ask across documents <span>↗</span></button>
            <button className="outline-button" disabled={documents.length < 2} onClick={() => { setSelectedIds([]); setView("select-compare"); }}>Compare versions <span>↗</span></button>
          </div>
        </div>
        {error && <div className="error-banner" role="alert">{error}</div>}
        {loading ? <div className="library-empty" role="status">Loading your documents…</div> :
          documents.length === 0 ? <div className="library-empty"><span>§</span><h3>A clearer reading starts here.</h3><p>Upload a PDF or DOCX contract to begin. Scanned PDFs need OCR first.</p></div> :
          <div className="document-list">{documents.map((doc, index) => <article className="document-row" key={doc.id}>
            <div className="row-index">{String(index + 1).padStart(2, "0")}</div>
            <div className="file-glyph">{doc.fileType.toUpperCase()}</div>
            <div className="document-info"><h3 title={doc.filename}>{doc.filename}</h3><p>Added {new Date(doc.uploadedAt).toLocaleDateString()} · {formatSize(doc.fileSize)}</p></div>
            <div className="row-actions">
              <button className="text-button" onClick={() => open(doc)}>Open ↗</button>
              <button className="text-button" onClick={() => open(doc, "agentic")}>Research ↗</button>
              <button className="delete-button" onClick={() => void remove(doc)} aria-label={`Delete ${doc.filename}`}>Delete</button>
            </div>
          </article>)}</div>}
      </section>
    </main> : selecting ? <main className="selection-page">
      <button className="back-link" onClick={() => setView("library")}>← Library</button>
      <div className="eyebrow">SELECT CONTRACTS</div>
      <h1>{view === "select-compare" ? "Compare two versions." : "Ask across documents."}</h1>
      <p>{view === "select-compare" ? "Choose the original and revised documents in that order." : "Choose two to four contracts to analyse together."}</p>
      <div className="selection-list">{documents.map((doc) => <label className={`selection-row ${selectedIds.includes(doc.id) ? "selected" : ""}`} key={doc.id}>
        <input type="checkbox" checked={selectedIds.includes(doc.id)} disabled={!selectedIds.includes(doc.id) && selectedIds.length >= (view === "select-compare" ? 2 : 4)} onChange={() => toggle(doc.id)} />
        <span className="selection-order">{selectedIds.includes(doc.id) ? selectedIds.indexOf(doc.id) + 1 : "—"}</span>
        <span>{doc.filename}</span><small>{doc.fileType.toUpperCase()}</small>
      </label>)}</div>
      <button className="primary-button" disabled={!canContinue} onClick={() => { setActiveIds(selectedIds); setView(view === "select-compare" ? "compare" : "multi"); }}>
        {view === "select-compare" ? "Compare versions" : "Ask across documents"} <span>↗</span>
      </button>
    </main> : <main className="workspace-page">
      <div className="workspace-top">
        <button className="back-link" onClick={() => setView("library")}>← Document library</button>
        <div className="workspace-title">
          <div><div className="eyebrow">{view === "compare" ? "VERSION COMPARISON" : view === "multi" ? "CROSS-DOCUMENT QUESTIONS" : "CONTRACT ANALYSIS"}</div>
            <h1>{view === "multi" ? "Across your contracts" : view === "compare" ? "What changed?" : selectedDoc?.filename}</h1></div>
          {(view === "chat" || view === "agentic") && <div className="view-switch">
            <button className={view === "chat" ? "active" : ""} onClick={() => setView("chat")}>Ask</button>
            <button className={view === "agentic" ? "active" : ""} onClick={() => setView("agentic")}>Research</button>
          </div>}
        </div>
      </div>
      {view === "compare" && activeDocs.length === 2 ?
        <ComparisonView doc1={activeDocs[0]} doc2={activeDocs[1]} onBack={() => setView("library")} /> :
        view === "multi" ? <div className="multi-workspace"><ChatPanel key={activeIds.join(":")} documents={activeDocs} mode="multi" onQuoteClick={cited} /></div> :
        view === "agentic" && selectedDoc ? <div className="studio">
          <aside className="source-desk"><div className="desk-label">SOURCE LIBRARY</div><h2>Contracts</h2>
            <div className="source-list">{documents.map(doc => <button key={doc.id} aria-pressed={doc.id === selectedDoc.id} onClick={() => open(doc, "agentic")}>
              <small>{doc.fileType.toUpperCase()}</small><strong>{doc.filename}</strong><span>{formatSize(doc.fileSize)}</span></button>)}</div>
            <DocumentUpload onUpload={doc => { setDocuments(d => [doc, ...d]); open(doc, "agentic"); }} />
            <button className="outline-button" onClick={() => setReader(true)}>Open source reader</button>
          </aside>
          <ChatPanel key={selectedDoc.id} documents={[selectedDoc]} mode="agentic" onQuoteClick={cited} />
          {reader && <dialog ref={el => { if(el && !el.open) el.showModal(); }} className="source-overlay" aria-label="Source reader" onClose={() => setReader(false)}>
            <button autoFocus className="outline-button" onClick={() => setReader(false)}>Close reader</button>
            <DocumentViewer documentId={selectedDoc.id} fileType={selectedDoc.fileType} target={target} /></dialog>}
        </div> :
        selectedDoc && <div className="split-workspace">
          <DocumentViewer documentId={selectedDoc.id} fileType={selectedDoc.fileType} target={target} />
          <ChatPanel key={selectedDoc.id} documents={[selectedDoc]} mode="chat" onQuoteClick={cited} />
        </div>}
    </main>}
    <footer className="app-footer"><span>JURIQA / CONTRACT INTELLIGENCE</span><span>Evidence you can open. Answers you can check.</span></footer>
  </div>;
}

function formatSize(bytes: number) {
  if (!Number.isFinite(bytes)) return "";
  return bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
