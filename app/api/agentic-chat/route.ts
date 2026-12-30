import { NextRequest, NextResponse } from "next/server";
import { eventStream } from "@/lib/answerStream";
import { researchModels } from "@/lib/llm";
import { runResearch } from "@/lib/research";
import { webMode } from "@/lib/researchSources";
import { sessionId } from "@/lib/session";
import { getDocument } from "@/lib/storage";
import { pythonEnabled, pythonStream } from "@/lib/aiClient";

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const { documentId, question, topK = 4, useWebSearch = false, webSearchMode } = body ?? {};
  if (webSearchMode !== undefined && !["off", "auto", "on"].includes(webSearchMode)) {
    return NextResponse.json({ error: "Choose Off, Auto or On for web background." }, { status: 400 });
  }
  if (typeof documentId !== "string" || typeof question !== "string" || !question.trim() ||
      question.length > 4000 || !Number.isInteger(topK) || topK < 1 || topK > 10 ||
      typeof useWebSearch !== "boolean") {
    return NextResponse.json({ error: "Select a document, enter a question up to 4,000 characters and choose 1 to 10 passages." }, { status: 400 });
  }

  const doc = await getDocument(documentId, sessionId(request));
  if (!doc) return NextResponse.json({ error: "Document not found" }, { status: 404 });

  try {
    const mode = webSearchMode ?? webMode(useWebSearch);
    if (pythonEnabled()) return await pythonStream(request, [doc], question.trim(), "research", topK, mode);
    const providers = researchModels();
    return eventStream(request, (send, signal) =>
      runResearch(doc, question.trim(), topK, mode, providers, send, signal));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error && error.message.includes("LLM_API_KEY")
      ? "AI is not configured. Set LLM_API_KEY on the server."
      : "Check the research model settings and try again." }, { status: 503 });
  }
}
