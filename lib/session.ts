import { randomBytes } from "crypto";
import { NextRequest, NextResponse } from "next/server";

const COOKIE = "juriqa_session";

export function sessionId(request: NextRequest): string | null {
  const value = request.cookies.get(COOKIE)?.value;
  return value && /^[0-9a-f]{64}$/.test(value) ? value : null;
}

export function newSession(): string {
  return randomBytes(32).toString("hex");
}

export function setSession(response: NextResponse, id: string): NextResponse {
  response.cookies.set(COOKIE, id, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  return response;
}
