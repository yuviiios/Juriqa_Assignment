import { NextRequest, NextResponse } from "next/server";
import { sessionId } from "@/lib/session";
import { getDocument, validId } from "@/lib/storage";
import { suggestQuestions } from "@/lib/suggestions";

export async function GET(request: NextRequest) {
  const ids = request.nextUrl.searchParams.get("documentIds")?.split(",") ?? [];
  if (!ids.length || ids.length > 4 || new Set(ids).size !== ids.length || !ids.every(validId)) {
    return NextResponse.json({ error: "Select one to four different contracts." }, { status: 400 });
  }
  const owner = sessionId(request);
  const docs = await Promise.all(ids.map(id => getDocument(id, owner)));
  if (!docs.every(Boolean)) {
    return NextResponse.json({ error: "Document not found" }, { status: 404 });
  }
  return NextResponse.json({ questions: suggestQuestions(docs.map(doc => doc!.textContent)) }, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
