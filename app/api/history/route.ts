import { NextRequest, NextResponse } from "next/server";
import { getDocument, getHistory, saveHistory, SavedMessage } from "@/lib/storage";
import { verifyQuote } from "@/lib/quoteVerification";
import { sessionId } from "@/lib/session";

export async function GET(request: NextRequest) {
  const id = new URL(request.url).searchParams.get("documentId") || "";
  if (!(await getDocument(id, sessionId(request)))) {
    return NextResponse.json({ error: "Document not found" }, { status: 404 });
  }
  return NextResponse.json({ messages: await getHistory(id, sessionId(request)) });
}

export async function PUT(request: NextRequest) {
  try {
    const body = await request.json();
    const id = body.documentId;
    const messages: unknown = body.messages;
    const ownerId = sessionId(request);
    const document = typeof id === "string" ? await getDocument(id, ownerId) : null;
    if (!document) {
      return NextResponse.json({ error: "Document not found" }, { status: 404 });
    }
    if (!Array.isArray(messages) || messages.length > 200 ||
        !messages.every((m: SavedMessage) =>
          m && (m.role === "user" || m.role === "assistant") &&
          typeof m.content === "string" && m.content.length <= 20000 &&
          (m.quotes === undefined || (Array.isArray(m.quotes) && m.quotes.every((q) =>
            q && q.verified === true && q.documentId === id &&
            typeof q.text === "string" && verifyQuote(q.text, document.textContent)))))) {
      return NextResponse.json({ error: "Invalid chat history" }, { status: 400 });
    }
    await saveHistory(id, messages, ownerId);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("History save failed:", error);
    return NextResponse.json({ error: "Could not save chat history" }, { status: 500 });
  }
}
