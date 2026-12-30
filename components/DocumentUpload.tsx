"use client";

import { useRef, useState } from "react";
import { CloudUpload, LoaderCircle } from "lucide-react";
import type { DocumentSummary } from "./ChatPanel";

export default function DocumentUpload({ onUpload, disabled, compact }: { compact?: boolean; disabled: boolean; onUpload: (document: DocumentSummary) => void }) {
  const [busy, setBusy] = useState(false);
  const [dragged, setDragged] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  async function upload(file?: File) {
    if (!file || busy || disabled) return;
    if (!/\.(pdf|docx)$/i.test(file.name)) { setError("Choose a PDF or DOCX file."); return; }
    if (file.size > 50 * 1024 * 1024) { setError("File exceeds the 50 MB limit."); return; }
    setError(""); setBusy(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await fetch("/api/upload", { method: "POST", body: form });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Upload failed");
      onUpload(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  return <div className="upload-card">
    {!compact && <div className="upload-card-top"><span>NEW ANALYSIS</span><span>01 / 03</span></div>}
    <div className={`drop-zone ${dragged ? "dragged" : ""} ${busy ? "busy" : ""}`}
      onDragOver={(event) => { event.preventDefault(); setDragged(true); }}
      onDragLeave={() => setDragged(false)}
      onDrop={(event) => { event.preventDefault(); setDragged(false); void upload(event.dataTransfer.files[0]); }}>
      <input ref={inputRef} id="document-file" type="file" accept=".pdf,.docx" disabled={busy || disabled}
        onChange={(event) => void upload(event.target.files?.[0])} />
      <label htmlFor="document-file">
        <span className="upload-icon">{busy ? <LoaderCircle /> : compact ? <CloudUpload /> : "↥"}</span>
        <strong>{busy ? "Uploading and extracting text…" : dragged ? "Release to upload" : compact ? <>Drop a file or <u>browse</u></> : "Drop a contract here"}</strong>
        <span>{busy ? "Large files can take a moment. Please keep this page open." : compact ? "PDF or DOCX · Up to 50 MB" : "or click to browse your files"}</span>
      </label>
    </div>
    {!compact && <div className="upload-card-bottom"><span>PDF + DOCX</span><span>MAX 50 MB</span><span>TEXT-BASED FILES</span></div>}
    <p className="upload-disclosure">Documents are private to this browser session and stored on the server. Clearing browser cookies loses access. Use sample contracts for this public demo.</p>
    {error && <div className="error-banner" role="alert">{error}</div>}
  </div>;
}
