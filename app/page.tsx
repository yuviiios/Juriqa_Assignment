"use client";

import { useEffect, useState } from "react";
import { BookOpen, Columns2, FileText, LibraryBig, Trash2, X } from "lucide-react";
import DocumentUpload from "@/components/DocumentUpload";
import DocumentViewer from "@/components/DocumentViewer";
import ChatPanel, { DocumentSummary } from "@/components/ChatPanel";
import ComparisonView from "@/components/ComparisonView";
import type { VerifiedQuote } from "@/lib/quoteVerification";

export default function Home() {
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [workspace, setWorkspace] = useState(false);
  const [ids, setIds] = useState<string[]>([]);
  const [reader, setReader] = useState<{ doc: DocumentSummary; quote?: VerifiedQuote }>();
  const [compare, setCompare] = useState(false);
  const [choosing, setChoosing] = useState<"compare" | "multi">();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const sync = () => {
      setWorkspace(location.hash === "#workspace");
      if (location.hash !== "#workspace") {
        setReader(undefined);
        setCompare(false);
      }
    };
    sync();
    window.addEventListener("hashchange", sync);
    fetch("/api/documents").then(async response => {
      if (!response.ok) throw new Error("Could not load your contracts.");
      const docs: DocumentSummary[] = await response.json();
      setDocuments(docs);
      if (docs.length) setIds([docs[0].id]);
    }).catch(err => setError(err.message)).finally(() => setLoading(false));
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  function open(selection: string[]) {
    setIds(selection);
    setError("");
    location.hash = "workspace";
    setWorkspace(true);
    window.scrollTo(0, 0);
  }

  function upload(doc: DocumentSummary) {
    setDocuments(current => [doc, ...current]);
    open([doc.id]);
  }

  const selected = ids.map(id => documents.find(d => d.id === id)!);
  function select(id: string) {
    setIds(current => current.includes(id) ? current.filter(i => i !== id) : [...current, id]);
  }

  async function remove(doc: DocumentSummary) {
    if (!window.confirm(`Delete “${doc.filename}” and its saved conversations?`)) return;
    const response = await fetch("/api/documents?id=" + doc.id, { method: "DELETE" }).catch(() => null);
    if (!response?.ok) {
      setError("Could not delete this contract.");
      return;
    }
    setDocuments(current => current.filter(d => d.id !== doc.id));
    setIds(current => current.filter(id => id !== doc.id));
  }

  if (!workspace) return <div className="app-shell">
    <header className="app-header">
      <button type="button" className="brand" onClick={() => window.scrollTo(0, 0)} aria-label="Open document library">
        <span className="brand-symbol">J<span>.</span></span>
        <span className="brand-name">JURIQA <small>CONTRACT INTELLIGENCE</small></span>
      </button>
      <div className="header-right"><span className="header-dot" /> CONTRACT WORKSPACE <span className="header-divider" /> NO ACCOUNT REQUIRED</div>
    </header>

    <main className="library-page">
      <section className="hero">
        <div className="hero-copy">
          <div className="eyebrow">THE CONTRACT WORKSPACE</div>
          <h1>Read the fine print.<br /><em>Find the truth.</em></h1>
          <p>Explore contracts with AI answers that trace back to exact, verified language. Compare versions and ask questions across your library.</p>
          <div className="hero-proof"><span>01 / Upload</span><span>02 / Explore</span><span>03 / Verify</span></div>
        </div>
        <DocumentUpload disabled={loading} onUpload={upload} />
      </section>
      <section className="library-section">
        <div className="section-heading">
          <div><div className="eyebrow">YOUR MATERIALS</div><h2>Document library <span>{documents.length.toString().padStart(2, "0")}</span></h2></div>
          <div className="section-actions">
            <button className="outline-button" disabled={documents.length < 2} onClick={() => { setIds([]); setChoosing("multi"); }}>Explore multiple contracts <span>↗</span></button>
            <button className="outline-button" disabled={documents.length < 2} onClick={() => { setIds([]); setChoosing("compare"); }}>Compare versions <span>↗</span></button>
          </div>
        </div>
        {error && <div className="error-banner" role="alert">{error}</div>}
        {loading ? <div className="library-empty" role="status">Loading your documents…</div> :
          documents.length === 0 ? <div className="library-empty"><span>§</span><h3>A clearer reading starts here.</h3><p>Upload a PDF or DOCX contract to begin. Scanned PDFs need OCR first.</p></div> :
          <div className="document-list">{documents.map(doc => <article className="document-row" key={doc.id}>
            <div className="file-glyph">{doc.fileType.toUpperCase()}</div>
            <div className="document-info"><h3 title={doc.filename}>{doc.filename}</h3><p>Added {new Date(doc.uploadedAt).toLocaleDateString()} · {formatSize(doc.fileSize)}</p></div>
            <div className="row-actions">
              <button className="text-button" onClick={() => open([doc.id])}>Open ↗</button>
              <button className="delete-button" onClick={() => void remove(doc)} aria-label={`Delete ${doc.filename}`}>Delete</button>
            </div>
          </article>)}</div>}
      </section>
    </main>
    {choosing && <dialog className="chooser" ref={el => { if (el && !el.open) el.showModal(); }}
      onClose={() => setChoosing(undefined)}>
      <div className="dialog-title"><strong>{choosing === "compare" ? "Compare versions" : "Select contracts"}</strong>
        <button aria-label="Close selection" onClick={() => setChoosing(undefined)}><X size={18} /></button>
      </div>
      <p>{choosing === "compare" ? "Select the original, then the revised version." : "Select two to four contracts."}</p>
      <div className="selection-list">{documents.map(doc => <label key={doc.id} className="selection-row">
        <input type="checkbox" checked={ids.includes(doc.id)} disabled={!ids.includes(doc.id) && ids.length >= (choosing === "compare" ? 2 : 4)}
          onChange={() => select(doc.id)} />
        <span className="selection-order">{ids.includes(doc.id) ? ids.indexOf(doc.id) + 1 : ""}</span>
        <span>{doc.filename}</span>
      </label>)}</div>
      <button disabled={ids.length < 2} className="primary-button" onClick={() => {
        setCompare(choosing === "compare");
        setChoosing(undefined);
        open(ids);
      }}>Continue ↗</button>
    </dialog>}
  </div>;

  return <main className="console">
    <ChatPanel documents={selected} onQuoteClick={quote => {
      const doc = documents.find(d => d.id === quote.documentId);
      if (doc) setReader({ doc, quote });
    }}>
      <section className="library">
        <h2><LibraryBig size={17} /> Knowledge base <span>{documents.length}</span></h2>
        <DocumentUpload compact disabled={loading} onUpload={upload} />
        {error && <p role="alert">{error}</p>}
        {loading && <p>Loading contracts…</p>}
        <div className="files">
          {documents.map(doc => <div key={doc.id} className={ids.includes(doc.id) ? "file selected" : "file"}>
            <label title={doc.filename}>
              <input type="checkbox" checked={ids.includes(doc.id)} disabled={ids.length >= 4 && !ids.includes(doc.id)}
                onChange={() => select(doc.id)} />
              <strong>{doc.filename}</strong>
              <small><b>{doc.fileType.toUpperCase()}</b> {formatSize(doc.fileSize)}
                {ids.length > 1 && ids.includes(doc.id) && ` · Source ${ids.indexOf(doc.id) + 1}`}</small>
            </label>
            <button title="Read contract" aria-label={"Read " + doc.filename} onClick={() => setReader({ doc })}><BookOpen size={16} /></button>
            <button title="Delete contract" aria-label={"Delete " + doc.filename} onClick={() => void remove(doc)}><Trash2 size={15} /></button>
          </div>)}
        </div>
        {documents.length > 1 && <div className="selection-tools">
          <span>{ids.length} selected · Up to 4</span>
          <button disabled={ids.length !== 2} onClick={() => setCompare(true)}><Columns2 size={15} /> Compare versions</button>
        </div>}
      </section>
    </ChatPanel>
    {reader && <dialog className="source-overlay" aria-label="Source reader" ref={el => { if (el && !el.open) el.showModal(); }}
      onClose={() => setReader(undefined)}>
      <div className="dialog-title"><FileText size={18} /><strong>{reader.doc.filename}</strong>
        <button autoFocus onClick={() => setReader(undefined)} aria-label="Close reader"><X size={20} /></button>
      </div>
      <DocumentViewer documentId={reader.doc.id} fileType={reader.doc.fileType}
        target={reader.quote ? { ...reader.quote, nonce: 1 } : null} />
    </dialog>}
    {compare && selected.length === 2 && <dialog className="source-overlay comparison" aria-label="Compare versions"
      ref={el => { if (el && !el.open) el.showModal(); }} onClose={() => setCompare(false)}>
      <div className="dialog-title"><strong>Compare versions</strong>
        <button onClick={() => setCompare(false)} aria-label="Close comparison"><X size={20} /></button>
      </div>
      <ComparisonView doc1={selected[0]} doc2={selected[1]} onBack={() => setCompare(false)} />
    </dialog>}
  </main>;
}

function formatSize(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
