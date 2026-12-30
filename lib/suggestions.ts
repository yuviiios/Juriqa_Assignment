import { heading } from "./clauseLinks";

// Only recognized topics and document numbers enter a question. Contract text,
// names and identifiers stay on the server.
const topics = [
  { match: /\b(?:late (?:fees?|payments?|charges?)|overdue (?:payments?|invoices?)|interest on overdue|payments? (?:is|are) late)\b/i,
    question: "What happens if payment is late?", compare: "How do late payment terms differ?" },
  { match: /\b(?:payments?|billing|(?:invoices?|fees?) (?:are|shall be|must be) (?:due|paid)|payable|net \d+)\b/i,
    question: "When is payment due?", compare: "How do the payment deadlines differ?" },
  { match: /\b(?:renew(?:al|s|ed|ing)?|auto[- ]?renewal|extend(?:ing)? the term)\b/i,
    question: "How does renewal work?", compare: "How do the renewal terms differ?" },
  { match: /\b(?:terminat(?:e|ed|ion|ing)|cancell?ation|cancel the agreement)\b/i,
    question: "How can the agreement be terminated?", compare: "How do the termination rights differ?" },
  { match: /\b(?:liabilit(?:y|ies)|liable|damages cap)\b/i,
    question: "What limits apply to liability?", compare: "How do the liability limits differ?" },
  { match: /\b(?:notices?|notify|notification)\b/i,
    question: "How must notices be delivered?", compare: "How do the notice requirements differ?" },
  { match: /\b(?:confidential(?:ity| information)|non[- ]?disclosure|trade secrets?)\b/i,
    question: "What information must remain confidential?", compare: "How do confidentiality duties differ?" },
  { match: /\b(?:indemnif(?:y|ies|ication)|indemnities|indemnity|hold harmless)\b/i,
    question: "Who must indemnify whom?", compare: "How do the indemnity obligations differ?" },
  { match: /\b(?:governing law|governed by the laws?|applicable law)\b/i,
    question: "Which law governs this agreement?", compare: "Which law governs each agreement?" },
  { match: /\b(?:arbitration|mediation|dispute resolution|resolve disputes?)\b/i,
    question: "How are disputes resolved?", compare: "How do dispute procedures differ?" },
  { match: /\b(?:intellectual property|copyrights?|patents?|ownership of (?:work|deliverables))\b/i,
    question: "Who owns the intellectual property?", compare: "How do ownership rights differ?" },
  { match: /\b(?:warrant(?:y|ies|s)|guarantees?)\b/i,
    question: "What warranties are provided?", compare: "How do the warranties differ?" },
  { match: /\b(?:delivery|deliverables?|shipping|shipment)\b/i,
    question: "What are the delivery requirements?", compare: "How do delivery requirements differ?" },
  { match: /\b(?:force majeure|acts? of god)\b/i,
    question: "Which events excuse performance?", compare: "How do force majeure clauses differ?" },
  { match: /\b(?:data protection|personal data|privacy|data processing)\b/i,
    question: "How must personal data be protected?", compare: "How do data protection duties differ?" },
  { match: /\b(?:non[- ]?compete|restrictive covenants?|competition restrictions?)\b/i,
    question: "What restrictions apply to competition?", compare: "How do the competition restrictions differ?" },
  { match: /\b(?:rent|rental payments?|lease payments?)\b/i,
    question: "What are the rent terms?", compare: "How do the rent terms differ?" },
  { match: /\b(?:security deposit|refundable deposit)\b/i,
    question: "When is the deposit refundable?", compare: "How do the deposit terms differ?" },
  { match: /\b(?:salary|compensation|remuneration|wages?)\b/i,
    question: "What compensation is specified?", compare: "How do the compensation terms differ?" },
  { match: /\b(?:paid leave|annual leave|vacation|sick leave|time off)\b/i,
    question: "What leave is available?", compare: "How do the leave entitlements differ?" },
];

export function suggestQuestions(texts: string[]): string[] {
  // DOCX preserves heading lines, while PDF extraction often flattens a page.
  // A short numbered heading is stronger evidence than a passing mention.
  const documents = texts.map(text => ({
    text,
    headings: Array.from(text.matchAll(heading), match => {
      const start = match.index! + match[0].length;
      return text.slice(start, start + 80).split(/[\r\n]/, 1)[0];
    }).join("\n"),
  }));
  const matches = topics.map(topic => {
    const sources = documents.flatMap(({ text }, index) => topic.match.test(text) ? [index + 1] : []);
    const headings = documents.filter(doc => topic.match.test(doc.headings)).length;
    return { topic, sources, headings };
  }).filter(({ sources }) => sources.length > 0);

  // A shared topic is more useful for comparison than one found in only one file.
  matches.sort((a, b) => b.sources.length - a.sources.length || b.headings - a.headings);
  return matches.slice(0, 3).map(({ topic, sources }) => {
    if (texts.length === 1) return topic.question;
    if (sources.length === texts.length) return topic.compare;
    const label = sources.length === 1 ? "Document" : "Documents";
    return label + " " + sources.join(", ") + " · " + (sources.length === 1 ? topic.question : topic.compare);
  });
}
