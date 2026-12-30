import { createHash, randomUUID } from "node:crypto";
import type { DocumentMetadata } from "./storage";
import { getDocument } from "./storage";
import { consumeSSE } from "./clientSSE";
import { eventStream } from "./answerStream";
import { finalizeAnswer } from "./quoteVerification";
import { webMode, type WebSearchMode } from "./researchSources";

export function pythonEnabled() {
  return process.env.AI_BACKEND === "python";
}

export function serviceHeaders(ownerId: string) {
  const key = process.env.SERVICE_KEY;
  if (!key || key.length < 32) throw new Error("Missing service key");
  return {
    "Content-Type": "application/json",
    "X-Juriqa-Key": key,
    "X-Request-ID": randomUUID(),
    "X-Juriqa-Owner": createHash("sha256").update(ownerId).digest("hex"),
  };
}

export async function backendRequest(ownerId: string, path: string, init: RequestInit = {}) {
  const base = process.env.AI_BACKEND_URL || "http://127.0.0.1:8000";
  const response = await fetch(new URL(path, base), {
    ...init, headers: serviceHeaders(ownerId), cache: "no-store", redirect: "error",
    signal: init.signal ?? AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error("Intelligence service unavailable");
  return response;
}

export async function registerDocument(doc: Pick<DocumentMetadata, "id" | "originalName" | "textContent" | "ownerId">) {
  const response = await backendRequest(doc.ownerId, "/v1/documents/index", {
    method: "POST", body: JSON.stringify({ id: doc.id, name: doc.originalName, text: doc.textContent }),
  });
  return response.json();
}

export async function pythonStream(request: Request, docs: DocumentMetadata[], question: string,
  mode: "ask" | "multi" | "research", topK = 4, webSetting: WebSearchMode | boolean = false,
  threadId?: string, maxWebResults = 3) {
  const owner = docs[0].ownerId;
  await Promise.all(docs.map(registerDocument));
  const upstream = await backendRequest(owner, "/v1/research/stream", {
    method: "POST", signal: request.signal,
    body: JSON.stringify({ documents: docs.map(doc => doc.id), question, mode, topK, threadId, maxWebResults, webSearchMode: webMode(webSetting) }),
  });
  return eventStream(request, async (send, signal) => {
    let final: {raw: string; workflow: unknown; webResults: unknown; confidence: unknown; coverage: unknown} | undefined;
    let failed = false;
    await consumeSSE(upstream, event => {
      if (event.done) final = event;
      else if (!final) {
        if (event.error) failed = true;
        send(event);
      }
    });
    if (signal.aborted || failed) return;
    if (!final) throw new Error("Incomplete response");
    const current = await Promise.all(docs.map(doc => getDocument(doc.id, owner)));
    if (current.some((doc, i) => !doc || doc.textContent !== docs[i].textContent)) {
      send({ error: "A selected contract is no longer available." });
      return;
    }
    const { raw, workflow, webResults, confidence, coverage } = final;
    const checked = finalizeAnswer(raw, docs);
    send({ done: true, ...checked, workflow, webResults, ...(checked.quotes.length && { confidence, coverage }) });
  });
}
