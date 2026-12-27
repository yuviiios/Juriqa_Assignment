export interface QuoteMatch {
  start: number;
  end: number;
  occurrence: number;
}

// Extraction often changes runs of spaces and line breaks. Keep original offsets.
function normalizeWithOffsets(text: string) {
  let value = "";
  const starts: number[] = [];
  const ends: number[] = [];
  let pendingSpace = -1;
  for (let i = 0; i < text.length; i++) {
    if (/\s/u.test(text[i])) {
      if (value && pendingSpace < 0) pendingSpace = i;
      continue;
    }
    if (pendingSpace >= 0) {
      value += " ";
      starts.push(pendingSpace);
      ends.push(i);
      pendingSpace = -1;
    }
    value += text[i];
    starts.push(i);
    ends.push(i + 1);
  }
  return { value, starts, ends };
}

export function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

export function findQuotePositions(quote: string, documentText: string): QuoteMatch[] {
  const needle = normalizeWhitespace(quote);
  if (!needle) return [];
  const haystack = normalizeWithOffsets(documentText);
  const matches: QuoteMatch[] = [];
  let from = 0;
  while (true) {
    const index = haystack.value.indexOf(needle, from);
    if (index < 0) break;
    matches.push({
      start: haystack.starts[index],
      end: haystack.ends[index + needle.length - 1],
      occurrence: matches.length,
    });
    from = index + 1;
  }
  return matches;
}

export function findQuotePosition(quote: string, documentText: string, occurrence = 0): QuoteMatch | null {
  return findQuotePositions(quote, documentText)[occurrence] ?? null;
}

export function verifyQuote(quote: string, documentText: string): boolean {
  const needle = normalizeWhitespace(quote);
  return !!needle && normalizeWhitespace(documentText).includes(needle);
}

export interface VerifiedQuote {
  text: string;
  verified: true;
  occurrence: number;
  documentId: string;
  documentName: string;
}

export function finalizeAnswer(
  raw: string,
  documents: Array<{ id: string; originalName: string; textContent: string }>,
  fullyRead = false
): { answer: string; quotes: VerifiedQuote[]; unsupportedQuotes: number } {
  const quotes: VerifiedQuote[] = [];
  let unsupportedQuotes = 0;
  const tag = /\[(QUOTE(?:_DOC_(\d+))?)\]([\s\S]*?)\[\/\1\]/g;
  const answer = raw.replace(tag, (_whole, _tag, number: string | undefined, body: string) => {
    const doc = documents[number ? Number(number) - 1 : 0];
    const quote = body.trim();
    if (!doc || (!number && documents.length > 1) || !quote || !verifyQuote(quote, doc.textContent)) {
      unsupportedQuotes++;
      return "";
    }
    quotes.push({ text: quote, verified: true, occurrence: 0, documentId: doc.id, documentName: doc.originalName });
    return ` [${quotes.length}]`;
  }).trim();
  if (/\[\/?QUOTE/i.test(answer)) unsupportedQuotes++;
  const numbers = (text: string) => text.match(/\d+(?:[.,]\d+)*/g)?.map((n) => n.replace(/,/g, "")) ?? [];
  const evidence = new Set(quotes.flatMap((q) => numbers(q.text)));
  const prose = raw.replace(tag, "");
  if (numbers(prose).some((value) => !evidence.has(value))) unsupportedQuotes++;

  // A fabricated citation invalidates its surrounding claim.
  if (unsupportedQuotes > 0 || quotes.length === 0) {
    return {
      answer: fullyRead
        ? "I could not verify an answer from this document."
        : "I could not verify an answer from the passages reviewed. I have not checked every part of the document.",
      quotes: [],
      unsupportedQuotes,
    };
  }
  return { answer, quotes, unsupportedQuotes: 0 };
}
