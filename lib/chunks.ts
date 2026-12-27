const CHUNK_SIZE = 8000;
const OVERLAP = 500;

export function chunkDocument(text: string, size = CHUNK_SIZE, overlap = OVERLAP): string[] {
  if (overlap < 0 || overlap >= size / 2) throw new RangeError("Invalid chunk overlap");
  if (text.length <= size) {
    return [text];
  }

  const chunks: string[] = [];
  let start = 0;

  while (start < text.length) {
    let end = Math.min(start + size, text.length);

    if (end < text.length) {
      const lastNewline = text.lastIndexOf("\n", end);
      if (lastNewline > start + size / 2) {
        end = lastNewline;
      }
    }

    chunks.push(text.substring(start, end));

    // Last chunk reaches the end of the document. Stepping back by the overlap
    // here would leave start < text.length and re-emit the same tail forever.
    if (end >= text.length) break;

    start = end - overlap;
  }

  return chunks;
}

const STOP_WORDS = new Set([
  "what", "which", "when", "where", "why", "how", "does", "this", "that",
  "with", "from", "about", "there", "their", "contract", "document",
  "have", "has", "are", "was", "were", "and", "the", "for", "its",
]);

export function selectRelevantChunks(
  chunks: string[],
  query: string,
  maxChunks: number = 3
): string[] {
  if (chunks.length <= maxChunks) return chunks;
  const queryTerms = [...new Set((query.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
    .filter((term) => term.length > 2 && !STOP_WORDS.has(term)))];
  if (queryTerms.length === 0) {
    return Array.from({ length: maxChunks }, (_, index) =>
      chunks[Math.round(index * (chunks.length - 1) / Math.max(1, maxChunks - 1))]);
  }
  return rankPassages(chunks, queryTerms)
    .slice(0, maxChunks)
    .sort((a, b) => a.index - b.index)
    .map((s) => s.chunk);
}

// Count only matching terms. A short search in a long contract should return
// just the relevant passages, even when the document is smaller than top K.
export function rankPassages(chunks: string[], terms: string[]) {
  const wanted = new Set(terms);
  const frequencies = new Map<string, number>();
  const counts = chunks.map((chunk) => {
    const matches = new Map<string, number>();
    for (const word of chunk.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []) {
      if (wanted.has(word)) matches.set(word, (matches.get(word) || 0) + 1);
    }
    for (const term of matches.keys()) frequencies.set(term, (frequencies.get(term) || 0) + 1);
    return matches;
  });

  return counts.map((matches, index) => {
    let score = 0;
    for (const [term, count] of matches) {
      score += Math.min(4, count) * Math.log(1 + chunks.length / (1 + frequencies.get(term)!));
    }
    return { chunk: chunks[index], index, score };
  }).filter((item) => item.score > 0).sort((a, b) => b.score - a.score || a.index - b.index);
}
