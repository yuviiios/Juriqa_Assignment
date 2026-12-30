export interface ResearchStep {
  heading: string;
  text: string;
}

export type WebSearchMode = "off" | "auto" | "on";

// Older API clients send useWebSearch as a boolean.
export function webMode(setting: WebSearchMode | boolean): WebSearchMode {
  return typeof setting === "boolean" ? (setting ? "on" : "off") : setting;
}

export interface WebResult {
  title: string;
  url: string;
  snippet: string;
  score: number;
}

// Match fixed formats first so a phone or card pattern cannot consume part of an SSN.
const patterns: [string, RegExp][] = [
  ["EMAIL", /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g],
  ["SSN", /\b\d{3}-\d{2}-\d{4}\b/g],
  ["CREDIT_CARD", /\b(?:\d{4}[- ]?){3}\d{4}\b/g],
  ["AADHAAR", /\b\d{4} \d{4} \d{4}\b/g],
  ["PAN", /\b[A-Z]{5}\d{4}[A-Z]\b/gi],
  ["IBAN", /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]){12,30}\b/g],
  ["COMPANY", /\b(?:[A-Z][\w&-]* ){1,4}(?:Ltd|LLC|Inc|Corp|GmbH|Limited|PLC)\b/g],
  ["PERSON", /\b(?:Mr|Mrs|Ms|Dr)\.? [A-Z][a-z]+(?: [A-Z][a-z]+){0,2}\b/g],
  ["PASSPORT", /\b[A-Z]\d{7,8}\b/g],
  ["ADDRESS", /\b\d{1,6} (?:[A-Za-z]+ ){1,4}(?:Road|Street|Lane|Avenue|Drive|Boulevard)\b/g],
  ["PHONE", /(?<!\w)(?:\+?\d{1,3}[-. ]?)?(?:\(\d{3}\)|\d{3})[-. ]?\d{3}[-. ]?\d{4}\b/g],
];

export function maskPII(question: string, replace = (label: string, _value: string) => `[REDACTED_${label}]`) {
  const detected: string[] = [];
  let query = question;
  for (const [label, pattern] of patterns) {
    const masked = query.replace(pattern, value => replace(label, value));
    if (masked !== query) detected.push(label);
    query = masked;
  }
  return { query, detected };
}

export function safeWebUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
  } catch {
    return false;
  }
}

export async function searchWeb(question: string, signal: AbortSignal, maxResults = 3): Promise<WebResult[]> {
  const key = process.env.TAVILY_API_KEY;
  if (!key) throw new Error("Web search is unavailable. Set TAVILY_API_KEY on the server.");
  const topics = { liability: "limitation of liability", termination: "contract termination",
    "non-compete": "employment non-compete", confidentiality: "confidentiality agreements",
    indemnity: "contract indemnification" };
  const countries = { uae: "United Arab Emirates", uk: "United Kingdom", india: "India" };
  const match = (values: Record<string, string>) =>
    Object.entries(values).find(([term]) => new RegExp(`\\b${term}\\b`, "i").test(question))?.[1];
  const topic = match(topics);
  const country = match(countries);
  if (!topic || !country) throw new Error("No public topic and jurisdiction found");
  const query = `${country} ${topic} legislation`;
  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query, search_depth: "basic", max_results: maxResults }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Web search failed");
  const { results } = await response.json();
  if (!Array.isArray(results)) throw new Error("Invalid web search response");
  const sources: WebResult[] = [];
  for (const item of results) {
    if (!safeWebUrl(item?.url) || typeof item.content !== "string" || !item.content.trim()) continue;
    const score = Number.isFinite(item.score) ? Math.max(0, Math.min(1, item.score)) : 0;
    sources.push({
      title: typeof item.title === "string" && item.title.trim() ? item.title.slice(0, 240) : new URL(item.url).hostname,
      url: item.url,
      snippet: item.content.trim().slice(0, 1200),
      score: Math.round(score * 1000) / 10,
    });
    if (sources.length === maxResults) break;
  }
  return sources;
}
