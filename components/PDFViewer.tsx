"use client";

import { useEffect, useRef, useState } from "react";
import * as pdfjs from "pdfjs-dist";

pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

export interface CitationTarget {
  text: string;
  occurrence: number;
  nonce: number;
}
type TextItem = { str: string; width: number; height: number; transform: number[]; hasEOL?: boolean };
type Hit = { page: number; item: number; from: number; to: number };

export default function PDFViewer({ documentId, target }: { documentId: string; target?: CitationTarget | null }) {
  const [pdf, setPdf] = useState<any>(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [pageCount, setPageCount] = useState(0);
  const [scale, setScale] = useState(1.2);
  const [hits, setHits] = useState<Hit[][]>([]);
  const [activeHit, setActiveHit] = useState(0);
  const [status, setStatus] = useState("Loading document…");
  const [error, setError] = useState("");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const renderTask = useRef<any>(null);
  const pageItems = useRef<Map<number, TextItem[]>>(new Map());

  useEffect(() => {
    let cancelled = false;
    let loaded: any;
    setPdf(null); setHits([]); setError(""); setStatus("Loading document…");
    pageItems.current.clear();
    (async () => {
      const response = await fetch(`/api/pdf/${documentId}`);
      if (!response.ok) throw new Error("Could not open this PDF");
      loaded = await pdfjs.getDocument({ data: await response.arrayBuffer() }).promise;
      if (cancelled) { await loaded.destroy(); return; }
      setPdf(loaded); setPageCount(loaded.numPages); setPageNumber(1); setStatus("");
    })().catch((err) => { if (!cancelled) setError(err instanceof Error ? err.message : "Could not open PDF"); });
    return () => { cancelled = true; renderTask.current?.cancel(); loaded?.destroy(); };
  }, [documentId]);

  useEffect(() => {
    if (!pdf || !target?.text) return;
    let cancelled = false;
    setHits([]);
    setStatus("Finding cited passage…");
    (async () => {
      let allText = "";
      const spans: Array<{ page: number; item: number; start: number; end: number }> = [];
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
        if (cancelled) return;
        const page = await pdf.getPage(pageNumber);
        const content = await page.getTextContent();
        const items = content.items.filter((item: any) => typeof item.str === "string") as TextItem[];
        pageItems.current.set(pageNumber, items);
        if (pageNumber > 1 && !allText.endsWith(" ")) allText += " ";
        items.forEach((item, index) => {
          const start = allText.length;
          allText += item.str.normalize("NFKC");
          spans.push({ page: pageNumber, item: index, start, end: allText.length });
          if (item.hasEOL) allText += " ";
        });
        if (pageNumber % 10 === 0) setStatus(`Searching page ${pageNumber} of ${pdf.numPages}…`);
      }
      const normalized = (text: string) => text.normalize("NFKC").replace(/\s+/g, " ").trim();
      const needle = normalized(target.text);
      // A whitespace normalisation map is needed because text items and page
      // breaks differ from pdf-parse's extracted layout.
      let flat = "";
      const offsets: number[] = [];
      let pendingSpace = false;
      for (let i = 0; i < allText.length; i++) {
        if (/\s/.test(allText[i])) { pendingSpace = flat.length > 0; continue; }
        if (pendingSpace) { flat += " "; offsets.push(i - 1); pendingSpace = false; }
        flat += allText[i]; offsets.push(i);
      }
      function locate(haystack: string, search: string, indexMap: number[]) {
        const found: Hit[][] = [];
        let from = 0;
        while (search) {
          const at = haystack.indexOf(search, from);
          if (at < 0) break;
          const start = indexMap[at], end = indexMap[at + search.length - 1] + 1;
          found.push(spans.filter((span) => span.start < end && span.end > start).map((span) => ({
            page: span.page, item: span.item,
            from: Math.max(0, start - span.start) / Math.max(1, span.end - span.start),
            to: Math.min(1, (Math.min(span.end, end) - span.start) / Math.max(1, span.end - span.start)),
          })));
          from = at + 1;
        }
        return found;
      }
      let found = locate(flat, needle, offsets);
      if (!found.length) {
        // Some PDFs split a word across text items without a space. The quote
        // was already verified against extraction, so retry without layout spaces.
        const compact = flat.replace(/\s/g, "");
        const compactOffsets = offsets.filter((_, index) => !/\s/.test(flat[index]));
        found = locate(compact, needle.replace(/\s/g, ""), compactOffsets);
      }
      if (cancelled) return;
      setHits(found);
      const first = Math.min(target.occurrence || 0, Math.max(0, found.length - 1));
      setActiveHit(first);
      if (found[first]?.[0]) setPageNumber(found[first][0].page);
      setStatus(found.length ? "" : "The citation is verified in extracted text, but its location could not be mapped to the PDF page.");
    })().catch((err) => { if (!cancelled) setError(err instanceof Error ? err.message : "Could not locate citation"); });
    return () => { cancelled = true; };
  }, [pdf, target?.nonce, target?.text, target?.occurrence]);

  useEffect(() => {
    if (!pdf) return;
    let cancelled = false;
    (async () => {
      const page = await pdf.getPage(pageNumber);
      if (cancelled) return;
      const viewport = page.getViewport({ scale });
      const canvas = canvasRef.current, overlay = overlayRef.current;
      if (!canvas || !overlay) return;
      renderTask.current?.cancel();
      canvas.width = overlay.width = Math.ceil(viewport.width);
      canvas.height = overlay.height = Math.ceil(viewport.height);
      const context = canvas.getContext("2d");
      if (!context) return;
      const task = page.render({ canvasContext: context, viewport });
      renderTask.current = task;
      try { await task.promise; }
      catch (err: any) { if (err?.name !== "RenderingCancelledException") throw err; return; }
      if (cancelled) return;
      const ctx = overlay.getContext("2d");
      if (!ctx) return;
      ctx.clearRect(0, 0, overlay.width, overlay.height);
      ctx.fillStyle = "rgba(224, 174, 39, .42)";
      const items = pageItems.current.get(pageNumber) ||
        (await page.getTextContent()).items.filter((item: any) => typeof item.str === "string") as TextItem[];
      const boxes = (hits[activeHit] || []).filter((hit) => hit.page === pageNumber).map((hit) => {
        const item = items[hit.item];
        if (!item) return null;
        const [x, baseline] = pdfjs.Util.applyTransform([item.transform[4], item.transform[5]], viewport.transform);
        const width = item.width * scale;
        const height = Math.max(8, item.height * scale);
        const box = { x: x + width * hit.from, y: baseline - height, width: Math.max(2, width * (hit.to - hit.from)), height };
        ctx.fillRect(box.x, box.y, box.width, box.height);
        return box;
      }).filter(Boolean) as Array<{ x: number; y: number; width: number; height: number }>;
      if (boxes[0] && scrollerRef.current) {
        scrollerRef.current.scrollTo({ top: Math.max(0, boxes[0].y - 110), behavior: "smooth" });
      }
    })().catch((err) => { if (!cancelled) setError(err instanceof Error ? err.message : "Could not render PDF"); });
    return () => { cancelled = true; renderTask.current?.cancel(); };
  }, [pdf, pageNumber, scale, hits, activeHit]);

  function moveHit(step: number) {
    if (!hits.length) return;
    const next = (activeHit + step + hits.length) % hits.length;
    setActiveHit(next);
    if (hits[next]?.[0]) setPageNumber(hits[next][0].page);
  }

  return <section className="reader">
    <div className="reader-toolbar">
      <div className="toolbar-group">
        <button className="icon-button" onClick={() => setPageNumber(Math.max(1, pageNumber - 1))} disabled={pageNumber <= 1} aria-label="Previous page">‹</button>
        <span>Page {pageNumber} / {pageCount || "—"}</span>
        <button className="icon-button" onClick={() => setPageNumber(Math.min(pageCount, pageNumber + 1))} disabled={pageNumber >= pageCount} aria-label="Next page">›</button>
      </div>
      <div className="toolbar-group">
        {hits.length > 0 && <><button className="icon-button" onClick={() => moveHit(-1)} aria-label="Previous citation match">←</button><span>{activeHit + 1}/{hits.length} matches</span><button className="icon-button" onClick={() => moveHit(1)} aria-label="Next citation match">→</button></>}
        <button className="icon-button" onClick={() => setScale(Math.max(.6, scale - .2))} aria-label="Zoom out">−</button>
        <span>{Math.round(scale * 100)}%</span>
        <button className="icon-button" onClick={() => setScale(Math.min(2.4, scale + .2))} aria-label="Zoom in">+</button>
      </div>
    </div>
    {status && <div className="reader-status" role="status">{status}</div>}
    {error && <div className="error-banner" role="alert">{error}</div>}
    <div className="reader-scroll" ref={scrollerRef}>
      <div className="pdf-page">
        <canvas ref={canvasRef} />
        <canvas ref={overlayRef} className="pdf-highlight" />
      </div>
    </div>
  </section>;
}
