import { NextRequest, NextResponse } from "next/server";
import { getDocument, getHistory, saveHistory, validId, SavedMessage } from "@/lib/storage";
import { verifyQuote } from "@/lib/quoteVerification";
import { sessionId } from "@/lib/session";
import { safeWebUrl } from "@/lib/researchSources";
import { pythonEnabled, backendRequest, registerDocument } from "@/lib/aiClient";

function validResearch(message: SavedMessage) {
  const { workflow, webResults } = message;
  if (workflow !== undefined && (!Array.isArray(workflow) || workflow.length > 100 ||
    !workflow.every((step) => step && typeof step.heading === "string" && step.heading.length <= 100 &&
      typeof step.text === "string" && step.text.length <= 500))) return false;
  return webResults === undefined || (Array.isArray(webResults) && webResults.length <= 3 &&
    webResults.every((source) => source && safeWebUrl(source.url) &&
      typeof source.title === "string" && source.title.length <= 240 &&
      typeof source.snippet === "string" && source.snippet.length <= 1200 &&
      Number.isFinite(source.score) && source.score >= 0 && source.score <= 100));
}

export async function GET(request: NextRequest) {
  const params = new URL(request.url).searchParams;
  const threadId = params.get("threadId") ?? undefined;
  if (threadId !== undefined && !validId(threadId)) return NextResponse.json({ error: "Invalid thread" }, { status: 400 });
  const ids = (params.get("documentIds") || params.get("documentId") || "").split(",");
  const owner = sessionId(request);
  const docs = await Promise.all(ids.map(id => getDocument(id, owner)));
  if (!owner || ids.length > 4 || !docs.every(Boolean)) {
    return NextResponse.json({ error: "Document not found" }, { status: 404 });
  }
  const messages = await getHistory(ids.join("."), owner, threadId);
  if (pythonEnabled()) {
    try {
      await Promise.all(docs.map(doc => registerDocument(doc!)));
      const response = await backendRequest(owner, `/v1/conversations/${ids.join(",")}${threadId ? "?threadId=" + threadId : ""}`);
      const history = await response.json();
      messages.push(...history.messages);
    } catch {
      return NextResponse.json({ error: "Could not load chat history" }, { status: 503 });
    }
  }
  return NextResponse.json({ messages, serverManaged: pythonEnabled() }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function PUT(request: NextRequest) {
  try {
    const body = await request.json();
    const ids = body.documentIds ?? [body.documentId];
    const { threadId } = body;
    if (threadId !== undefined && !validId(threadId)) return NextResponse.json({ error: "Invalid thread" }, { status: 400 });
    const messages: unknown = body.messages;
    const ownerId = sessionId(request);
    if (pythonEnabled()) {
      if (!Array.isArray(body.documentIds)) return NextResponse.json({ error: "Invalid draft" }, { status: 400 });
      if (!ownerId || !Array.isArray(ids) || !ids.length || ids.length > 4 ||
          !ids.every(id => typeof id === "string") ||
          !(await Promise.all(ids.map(id => getDocument(id, ownerId)))).every(Boolean) ||
          typeof body.draft !== "string" || typeof body.question !== "string") {
        return NextResponse.json({ error: "Invalid draft" }, { status: 400 });
      }
      await backendRequest(ownerId, "/v1/conversations/draft", {
        method: "POST", body: JSON.stringify({ documents: ids, threadId, question: body.question, draft: body.draft }),
      });
      return NextResponse.json({ success: true });
    }
    if (!Array.isArray(ids) || !ids.length || ids.length > 4 || !ids.every(id => typeof id === "string")) {
      return NextResponse.json({ error: "Invalid documents" }, { status: 400 });
    }
    const docs = await Promise.all(ids.map(id => getDocument(id, ownerId)));
    if (!docs.every(Boolean)) {
      return NextResponse.json({ error: "Document not found" }, { status: 404 });
    }
    if (!Array.isArray(messages) || messages.length > 200 ||
        !messages.every((m: SavedMessage) =>
          m && (m.role === "user" || m.role === "assistant") &&
          typeof m.content === "string" && m.content.length <= 20000 &&
          validResearch(m) &&
          (m.quotes === undefined || (Array.isArray(m.quotes) && m.quotes.every((q) =>
            q && q.verified === true && typeof q.text === "string" &&
            docs.some(doc => doc?.id === q.documentId && verifyQuote(q.text, doc.textContent))))))) {
      return NextResponse.json({ error: "Invalid chat history" }, { status: 400 });
    }
    await saveHistory(ids.join("."), messages, ownerId, threadId);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("History save failed:", error);
    return NextResponse.json({ error: "Could not save chat history" }, { status: 500 });
  }
}
