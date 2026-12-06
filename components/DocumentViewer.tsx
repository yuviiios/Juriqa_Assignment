"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import PDFViewer, { CitationTarget } from "./PDFViewer";
import { findQuotePositions } from "@/lib/quoteVerification";

export default function DocumentViewer({ documentId, fileType, target }: {
  documentId: string;
  fileType: "pdf" | "docx";
  target?: CitationTarget | null;
}) {
  if (fileType === "pdf") return <PDFViewer documentId={documentId} target={target} />;
  return <DocxViewer documentId={documentId} target={target} />;
}

function DocxViewer({ documentId, target }: { documentId: string; target?: CitationTarget | null }) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState(0);
  const markRef = useRef<HTMLElement>(null);
  useEffect(() => {
    let cancelled = false;
    setText(""); setLoading(true); setError("");
    fetch(`/api/document/${documentId}`).then(async (response) => {
      if (!response.ok) throw new Error("Could not open this DOCX");
      return response.json();
    }).then((data) => { if (!cancelled) setText(data.text); })
      .catch((err) => { if (!cancelled) setError(err.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [documentId]);
  const matches = useMemo(() => target?.text ? findQuotePositions(target.text, text) : [], [target?.text, text]);
  useEffect(() => { setActive(Math.min(target?.occurrence || 0, Math.max(0, matches.length - 1))); }, [target?.nonce, target?.occurrence, matches.length]);
  const match = matches[active];
  useEffect(() => { markRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }); }, [match?.start]);
  return <section className="reader">
    <div className="reader-toolbar">
      <span>Extracted DOCX text</span>
      <div className="toolbar-group">
        {matches.length > 0 && <>
          <button className="icon-button" onClick={() => setActive((active - 1 + matches.length) % matches.length)} aria-label="Previous citation match">←</button>
          <span>{active + 1}/{matches.length} matches</span>
          <button className="icon-button" onClick={() => setActive((active + 1) % matches.length)} aria-label="Next citation match">→</button>
        </>}
        <a className="text-link" href={`/api/document/${documentId}?download`}>Download original ↗</a>
      </div>
    </div>
    {loading && <div className="reader-status" role="status">Opening document…</div>}
    {error && <div className="error-banner" role="alert">{error}</div>}
    <div className="reader-scroll">
      <article className="docx-page">
        {match ? <>
          {text.slice(0, match.start)}
          <mark ref={markRef}>{text.slice(match.start, match.end)}</mark>
          {text.slice(match.end)}
        </> : text}
      </article>
    </div>
  </section>;
}
