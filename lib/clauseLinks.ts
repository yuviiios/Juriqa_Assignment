export const heading = /^[ \t]*(?:section |article |clause )?(\d+(?:\.\d+)*(?:\([a-z0-9]+\))*)[.)]?[ \t]+(?=\S)/gim;
const reference = /\b(?:section|clause|article)[ \t]+(\d+(?:\.\d+)*(?:\([a-z0-9]+\))*)(?![\w(]|\.\d)/gi;
const qualifier = /^\s+(?:of|in|under)\b/i;
const internal = /^\s+(?:of|in|under)\s+this\s+(?:agreement|contract)\b/i;

interface Section {
  number: string;
  text: string;
}

function indexSections(text: string) {
  const index = new Map<string, Section | null>();
  const headings = Array.from(text.matchAll(heading));
  for (const [i, match] of headings.entries()) {
    const start = match.index!;
    const end = Math.min(headings[i + 1]?.index ?? text.length, start + 1600);
    const key = match[1].toLowerCase();
    index.set(key, index.has(key) ? null : { number: match[1], text: text.slice(start, end).trim() });
  }
  return index;
}

// One resolver per Research request. Never infer a target from another file.
export function clauseLinks(documentText: string) {
  let sections: ReturnType<typeof indexSections> | undefined;
  const added = new Set<string>();
  return (seeds: Section[]) => {
    const linked: { from: string; section: Section }[] = [];
    const queue = seeds.map(source => ({ source, depth: 0 }));
    for (let i = 0; i < queue.length && added.size < 3; i++) {
      const { source, depth } = queue[i];
      const body = source.text.replace(heading, "");
      for (const match of body.matchAll(reference)) {
        const suffix = body.slice(match.index! + match[0].length);
        if (qualifier.test(suffix) && !internal.test(suffix)) continue;
        const key = match[1].toLowerCase();
        sections ??= indexSections(documentText);
        const target = sections.get(key);
        if (!target || added.has(key) || seeds.some(seed => seed.text.includes(target.text))) continue;
        added.add(key);
        linked.push({ from: source.number, section: target });
        if (added.size === 3) break;
        if (depth === 0) queue.push({ source: { number: "Section " + target.number, text: target.text }, depth: 1 });
      }
    }
    return linked;
  };
}
