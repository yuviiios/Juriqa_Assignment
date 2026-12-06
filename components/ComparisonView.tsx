"use client";

import { useEffect, useState } from "react";
import type { DocumentSummary } from "./ChatPanel";
import type { Change } from "@/lib/comparison";

export default function ComparisonView({ doc1, doc2, onBack }: {
  doc1: DocumentSummary; doc2: DocumentSummary; onBack: () => void;
}) {
  const [changes, setChanges] = useState<Change[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [minimum, setMinimum] = useState(1);
  const [sort, setSort] = useState<"high" | "low">("high");
  const [visible, setVisible] = useState(30);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError("");
    fetch("/api/compare", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ doc1Id: doc1.id, doc2Id: doc2.id }), signal: controller.signal,
    }).then(async (response) => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Comparison failed");
      return data;
    }).then((data) => setChanges(data.changes))
      .catch((err) => { if (err.name !== "AbortError") setError(err.message); })
      .finally(() => setLoading(false));
    return () => controller.abort();
  }, [doc1.id, doc2.id]);
  const filtered = changes.filter((change) => change.significance >= minimum)
    .sort((a, b) => sort === "high" ? b.significance - a.significance : a.significance - b.significance);
  const count = (type: Change["type"]) => changes.filter((change) => change.type === type).length;
  return <section className="comparison-panel">
    <div className="comparison-intro">
      <div>
        <div className="eyebrow">FULL TEXT / PARAGRAPH COMPARISON</div>
        <h2>Changes across both versions</h2>
        <p>Every extracted paragraph is compared. Significance is a rule-based review priority; inspect the original and revised language before relying on it.</p>
      </div>
      <button className="text-button" onClick={onBack}>Back to library ↗</button>
    </div>
    <div className="comparison-docs">
      <div><small>01 / ORIGINAL</small><strong>{doc1.filename}</strong></div>
      <span>→</span>
      <div><small>02 / REVISED</small><strong>{doc2.filename}</strong></div>
    </div>
    {loading ? <div className="comparison-state" role="status">Comparing all extracted paragraphs…</div> :
      error ? <div className="error-banner" role="alert">{error}</div> : <>
        <div className="comparison-summary">
          <div><strong>{changes.length}</strong><span>paragraph changes</span></div>
          <div><strong>{count("modified")}</strong><span>revised</span></div>
          <div><strong>{count("added")}</strong><span>added</span></div>
          <div><strong>{count("removed")}</strong><span>removed</span></div>
        </div>
        <div className="comparison-controls">
          <label>Priority {minimum}+ <input type="range" min="1" max="10" value={minimum} onChange={(event) => { setMinimum(Number(event.target.value)); setVisible(30); }} /></label>
          <label>Sort <select value={sort} onChange={(event) => setSort(event.target.value as "high" | "low")}><option value="high">Highest priority</option><option value="low">Lowest priority</option></select></label>
          <span>{filtered.length} shown</span>
        </div>
        {changes.length === 0 ? <div className="comparison-state">No paragraph-level changes found in the extracted text.</div> :
          filtered.length === 0 ? <div className="comparison-state">No changes meet this priority filter.</div> :
          <div className="change-list">{filtered.slice(0, visible).map((change, index) => <article className="change-card" key={index}>
            <div className="change-top"><span className={`change-type ${change.type}`}>{change.type}</span><h3>{change.section}</h3><span className="priority">PRIORITY {change.significance}/10</span></div>
            <p>{change.description}</p>
            <div className="change-passages">
              {change.original && <div><small>ORIGINAL</small><blockquote>{change.original}</blockquote></div>}
              {change.revised && <div><small>REVISED</small><blockquote>{change.revised}</blockquote></div>}
            </div>
          </article>)}</div>}
        {visible < filtered.length && <button className="outline-button load-more" onClick={() => setVisible(visible + 30)}>Show more changes ↓</button>}
      </>}
  </section>;
}
