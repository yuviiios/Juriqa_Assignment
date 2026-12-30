import { useEffect, useRef, useState } from "react";
import { BookOpenCheck, Check, CircleAlert, ExternalLink, GitBranch, LoaderCircle, Workflow, X } from "lucide-react";
import { safeWebUrl, type ResearchStep } from "@/lib/researchSources";
import type { SavedMessage } from "@/lib/storage";
import type { VerifiedQuote } from "@/lib/quoteVerification";

const stages = [
  ["PII guardrail", "Screen the question for personal identifiers."],
  ["Contract retrieval", "Rank relevant passages in the selected files."],
  ["Clause references", "Follow linked provisions and exceptions."],
  ["Answer synthesis", "Draft an answer with supporting quotations."],
  ["Citation verification", "Check quotes against the contract text."],
  ["Web background", "Use the selected web setting for public context."],
];

export default function EvidencePanel({ tab, onTab, trace, loading, latest, onQuoteClick, previous, onLatest, onClose }: {
  previous: boolean;
  onLatest: () => void;
  onClose: () => void;
  tab: string;
  onTab: (tab: string) => void;
  trace: ResearchStep[];
  loading: boolean;
  latest?: SavedMessage;
  onQuoteClick: (quote: VerifiedQuote) => void;
}) {
  const [filter, setFilter] = useState("All");
  const panel = useRef<HTMLDivElement>(null);
  const quotes = loading ? [] : latest?.quotes || [];
  const web = loading ? [] : latest?.webResults?.filter(r => safeWebUrl(r.url)) || [];
  const count = quotes.length + web.length;
  useEffect(() => {
    if (panel.current) panel.current.scrollTop = loading && tab === "Workflow" ? panel.current.scrollHeight : 0;
  }, [trace.length, loading, tab]);
  useEffect(() => { setFilter("All"); }, [latest]);

  return <aside className="evidence-desk">
    <button className="dismiss" onClick={onClose}><X size={16} /> Close evidence</button>
    <div className="segments">
      <button aria-pressed={tab === "Workflow"} onClick={() => onTab("Workflow")}><GitBranch size={16} /> Workflow</button>
      <button aria-pressed={tab === "Citations"} onClick={() => onTab("Citations")}><BookOpenCheck size={16} /> Citations ({count})</button>
    </div>
    <div ref={panel} className="evidence-scroll">
      {previous && <button className="return-latest" onClick={onLatest}>Return to latest answer</button>}
      {tab === "Workflow" ? <>
        <h2>{loading ? "Running" : latest?.incomplete ? "Stopped" : trace.length ? previous ? "Earlier execution" : "Latest execution" : "Ready for a question"}</h2>
        <ol className="timeline">
          {(trace.length ? trace : stages.map(([heading, text]) => ({ heading, text }))).map((step, i) => {
            const active = loading && i === trace.length - 1;
            const warning = step.heading === "Web search unavailable" || step.text.startsWith("No citations passed") ||
              (latest?.incomplete && i === trace.length - 1 && !loading);
            return <li key={i} className={active ? "active" : warning ? "warning" : trace.length ? "done" : ""}>
              <span>{active ? <LoaderCircle size={15} /> : warning ? <CircleAlert size={15} /> : trace.length ? <Check size={15} /> : null}</span>
              <strong>{step.heading}</strong><p>{step.text}</p>
            </li>;
          })}
        </ol>
        {!loading && latest?.coverage && <p>{latest.coverage.passages} passages reviewed · {latest.coverage.sections} numbered sections</p>}
      </> : <>
        <div className="filters">{["All", "Contracts", "Web"].map(name =>
          <button key={name} aria-pressed={filter === name} onClick={() => setFilter(name)}>{name}</button>)}
        </div>
        {filter !== "Web" && quotes.map((quote, i) => <button className="source-card" key={i} onClick={() => onQuoteClick(quote)}>
          <span className="chip">Contract [{i + 1}] · Verified</span>
          <strong>{quote.documentName}</strong><p>“{quote.text}”</p>
        </button>)}
        {filter !== "Contracts" && web.map((result, i) => <a className="source-card" key={i} href={result.url}
          target="_blank" rel="noopener noreferrer">
          <span className="chip web">Tavily · {result.score}% match</span>
          <progress value={result.score} max={100} aria-label="Web relevance" />
          <strong>{result.title} <ExternalLink size={14} /></strong>
          <small>{new URL(result.url).hostname}</small><p>{result.snippet}</p>
        </a>)}
        {(!count || (filter === "Web" && !web.length) || (filter === "Contracts" && !quotes.length)) &&
          <p>{loading ? "Sources appear after verification." : "No sources to display."}</p>}
      </>}
    </div>
    <details className="architecture">
      <summary><Workflow size={17} /> Workflow diagram</summary>
      <div className="diagram">
        <span>PII guardrail</span>↓<span>Retrieve contract passages</span>↓<span>Follow references ↺</span>↓
        <span>Generate answer</span>↓<span>Verify citations</span>↓<span>Answer or abstain</span>
        <p>Auto requests web background after an abstention. On requests it before retrieval.</p>
      </div>
    </details>
  </aside>;
}
