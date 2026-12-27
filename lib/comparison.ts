import { normalizeWhitespace } from "./quoteVerification";

export interface Change {
  type: "added" | "removed" | "modified";
  section: string;
  original?: string;
  revised?: string;
  significance: number;
  description: string;
}

interface Unit { text: string; key: string; label: string; fingerprint: string; words: Set<string> }

function units(text: string): Unit[] {
  const pieces = text.replace(/\r\n?/g, "\n")
    .split(/\n\s*\n+|\n(?=\s*\d+(?:\.\d+)*[.)]\s+)/)
    .flatMap((piece) => {
      if (piece.length <= 1800) return [piece];
      const lines = piece.split(/(?<=[.;])\s+|\n/);
      const result: string[] = [];
      let current = "";
      for (const line of lines) {
        if (current.length + line.length > 1500 && current) {
          result.push(current);
          current = "";
        }
        current += (current ? " " : "") + line;
      }
      if (current) result.push(current);
      return result;
    });
  let currentSection = "";
  return pieces.map((piece, index) => {
    const value = piece.trim();
    const heading = value.match(/^(\d+(?:\.\d+)*[.)]?)\s+([^\n.]{2,80})/);
    if (heading) currentSection = heading[2].trim();
    return {
      text: value,
      key: heading?.[1]?.replace(/[.)]$/, "") || "",
      label: currentSection || "Paragraph " + (index + 1),
      fingerprint: normalizeWhitespace(value).toLowerCase(),
      words: new Set(value.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []),
    };
  }).filter((unit) => unit.text.length > 0);
}

function similarity(a: Unit, b: Unit): number {
  if (a.key && a.key === b.key) return 0.85;
  const intersection = [...a.words].filter((word) => b.words.has(word)).length;
  return intersection / Math.max(1, a.words.size + b.words.size - intersection);
}

function significance(section: string, original = "", revised = "") {
  const title = section.toLowerCase();
  let score = /liability|indemn|termination|governing law|jurisdiction/.test(title) ? 8
    : /payment|fee|warranty|confidential|intellectual property|assignment/.test(title) ? 6 : 4;
  const amounts = (text: string) => (text.match(/(?:AED|USD|EUR|GBP|INR|[$₹€£])\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/gi) || []).join("|");
  if (amounts(original) !== amounts(revised)) score += 2;
  else if ((original.match(/\b\d+[\d,.]*\b/g) || []).join("|") !==
           (revised.match(/\b\d+[\d,.]*\b/g) || []).join("|")) score += 1;
  return Math.min(10, score);
}

function description(type: Change["type"], section: string, original = "", revised = "") {
  if (type === "added") return `Adds the ${section} provision.`;
  if (type === "removed") return `Removes the ${section} provision.`;
  const amounts = (text: string) => text.match(/(?:AED|USD|EUR|GBP|INR|[$₹€£])\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/gi) || [];
  const before = amounts(original), after = amounts(revised);
  if (before.join("|") !== after.join("|") && before.length && after.length) {
    const amount = (value: string) => Number(value.replace(/[^\d.]/g, ""));
    const direction = before.length === 1 && after.length === 1
      ? amount(after[0]) > amount(before[0]) ? "increases" : amount(after[0]) < amount(before[0]) ? "decreases" : "changes"
      : "changes";
    const subject = /liability/i.test(section) ? "The liability cap" : `A stated amount in ${section}`;
    return `${subject} ${direction} from ${before.join(", ")} to ${after.join(", ")}.`;
  }
  return `Revises the wording of ${section}. Review both passages for its legal effect.`;
}

export function compareDocuments(originalText: string, revisedText: string): Change[] {
  const original = units(originalText), revised = units(revisedText);
  const n = original.length, m = revised.length;
  // LCS anchors unchanged paragraphs. A fixed work limit keeps very large
  // documents responsive; the fallback still compares every paragraph.
  const canLcs = n * m <= 4_000_000;
  const pairs: Array<[number, number]> = [];
  if (canLcs) {
    const table = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        table[i][j] = original[i].fingerprint === revised[j].fingerprint
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1]);
      }
    }
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (original[i].fingerprint === revised[j].fingerprint) {
        pairs.push([i++, j++]);
      } else if (table[i + 1][j] >= table[i][j + 1]) i++;
      else j++;
    }
  } else {
    // Anchor equal paragraphs in order, including duplicates, without an n × m table.
    const positions = new Map<string, number[]>();
    revised.forEach(({ fingerprint }, index) => {
      const list = positions.get(fingerprint) ?? [];
      list.push(index);
      positions.set(fingerprint, list);
    });
    let next = 0;
    original.forEach(({ fingerprint }, index) => {
      const list = positions.get(fingerprint);
      if (!list) return;
      let lo = 0, hi = list.length;
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        if (list[mid] < next) lo = mid + 1;
        else hi = mid;
      }
      if (lo < list.length) {
        pairs.push([index, list[lo]]);
        next = list[lo] + 1;
      }
    });
  }
  pairs.push([n, m]);
  const changes: Change[] = [];
  let previousI = -1, previousJ = -1;
  for (const [anchorI, anchorJ] of pairs) {
    const left = original.slice(previousI + 1, anchorI);
    const right = revised.slice(previousJ + 1, anchorJ);
    const used = new Set<number>();
    for (let leftIndex = 0; leftIndex < left.length; leftIndex++) {
      const unit = left[leftIndex];
      let best = -1, bestScore = 0.28;
      const firstCandidate = right.length > 100 ? Math.max(0, leftIndex - 25) : 0;
      const lastCandidate = right.length > 100 ? Math.min(right.length, leftIndex + 26) : right.length;
      for (let j = firstCandidate; j < lastCandidate; j++) {
        if (used.has(j)) continue;
        const score = similarity(unit, right[j]);
        if (score > bestScore) { best = j; bestScore = score; }
      }
      const match = best >= 0 ? right[best] : undefined;
      if (match) used.add(best);
      if (match?.fingerprint === unit.fingerprint) continue;
      const type = match ? "modified" : "removed";
      const section = unit.label;
      changes.push({
        type, section, original: unit.text, revised: match?.text,
        significance: significance(section, unit.text, match?.text),
        description: description(type, section, unit.text, match?.text),
      });
    }
    right.forEach((unit, j) => {
      if (used.has(j)) return;
      const section = unit.label;
      changes.push({
        type: "added", section, revised: unit.text,
        significance: significance(section, "", unit.text),
        description: description("added", section, "", unit.text),
      });
    });
    previousI = anchorI;
    previousJ = anchorJ;
  }
  return changes.sort((a, b) => b.significance - a.significance);
}
