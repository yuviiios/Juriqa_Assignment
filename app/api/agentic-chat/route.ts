import { NextRequest, NextResponse } from "next/server";
import { eventStream } from "@/lib/answerStream";
import { researchModels } from "@/lib/llm";
import { runResearch } from "@/lib/research";
import { webMode } from "@/lib/researchSources";
import { sessionId } from "@/lib/session";
import { getDocument, validId } from "@/lib/storage";
import { pythonEnabled, pythonStream } from "@/lib/aiClient";

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const { documentId, question, topK = 4, useWebSearch = false, webSearchMode, threadId, maxWebResults = 3 } = body ?? {};
  if (webSearchMode !== undefined && !["off", "auto", "on"].includes(webSearchMode)) {
    return NextResponse.json({ error: "Choose Off, Auto or On for web background." }, { status: 400 });
  }
  const ids = body?.documentIds ?? [documentId];
  if (!Array.isArray(ids) || !ids.length || ids.length > 4 || new Set(ids).size !== ids.length ||
      !ids.every(id => typeof id === "string" && validId(id)) || typeof question !== "string" || !question.trim() ||
      question.length > 4000 || !Number.isInteger(topK) || topK < 1 || topK > 10 ||
      (threadId !== undefined && !validId(threadId)) || !Number.isInteger(maxWebResults) ||
      maxWebResults < 1 || maxWebResults > 3 || typeof useWebSearch !== "boolean") {
    return NextResponse.json({ error: "Select a document, enter a question up to 4,000 characters and choose 1 to 10 passages." }, { status: 400 });
  }

  const docs = await Promise.all(ids.map(id => getDocument(id, sessionId(request))));
  if (!docs.every(Boolean)) return NextResponse.json({ error: "Document not found" }, { status: 404 });

  try {
    const mode = webSearchMode ?? webMode(useWebSearch);
    const sources = docs.map(doc => doc!);
    if (pythonEnabled()) {
      return await pythonStream(request, sources, question.trim(), sources.length > 1 ? "multi" : "research",
        topK, mode, threadId, maxWebResults);
    }
    const providers = researchModels();
    return eventStream(request, (send, signal) =>
      runResearch(sources, question.trim(), topK, mode, providers, send, signal, maxWebResults));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error && error.message.includes("LLM_API_KEY")
      ? "AI is not configured. Set LLM_API_KEY on the server."
      : "Check the research model settings and try again." }, { status: 503 });
  }
}
