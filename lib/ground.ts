import type { Chunk } from './knowledge.js';

export interface GroundResult {
  failures: string[];   // plain-language problems, used in the rewrite prompt
  unverified: string[]; // sentences that still have a problem
}

const CITE_RE = /\[([a-z0-9-]+(?:\s*,\s*[a-z0-9-]+)*)\]/g;
const NUM_RE = /\d+(?:,\d{3})*(?:\.\d+)?/g;
const LEADING_CITES = /^(?:\s*\[[a-z0-9-]+(?:\s*,\s*[a-z0-9-]+)*\])+/;

const isYear = (n: number) => Number.isInteger(n) && n >= 1900 && n <= 2100;

// Numbers as whole tokens, normalized: "1,999" -> "1999", "0.750" -> "0.75". Years skipped.
export function extractNumbers(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(NUM_RE)) {
    const n = Number(m[0].replace(/,/g, ''));
    if (!isYear(n)) out.add(String(n));
  }
  return out;
}

const stripCites = (s: string) =>
  s.replace(/\s*\[[a-z0-9-]+(?:\s*,\s*[a-z0-9-]+)*\]/g, '').replace(/\s+/g, ' ').trim();

const citedIds = (s: string) =>
  [...s.matchAll(CITE_RE)].flatMap((m) => m[1].split(',')).map((id) => id.trim());

// Splits on ". " before a capital letter or "[". A citation placed after the
// period ("...tasks/hr. [thinkabr-stats] Next") is moved back to its sentence.
export function splitSentences(answer: string): string[] {
  const parts = answer.split(/(?<=[.!?])\s+(?=[A-Z\[])/);
  const out: string[] = [];
  for (const p of parts) {
    const lead = p.match(LEADING_CITES);
    if (lead && out.length) {
      out[out.length - 1] += ' ' + lead[0].trim();
      const rest = p.slice(lead[0].length).trim();
      if (rest) out.push(rest);
    } else if (p.trim()) {
      out.push(p.trim());
    }
  }
  return out;
}

export function ground(answer: string, chunks: Chunk[]): GroundResult {
  const byId = new Map(chunks.map((c) => [c.id, c]));
  // Project and experience names, e.g. "MarginKV", "DRDO"
  const names = [...new Set(
    chunks
      .filter((c) => c.type === 'project' || c.type === 'experience')
      .map((c) => c.title.split(' · ')[0]),
  )];

  const failures: string[] = [];
  const unverified: string[] = [];

  for (const sentence of splitSentences(answer)) {
    const text = stripCites(sentence);
    const ids = citedIds(sentence);
    const known = ids.filter((id) => byId.has(id));
    const problems: string[] = [];

    // 1. Citation check
    for (const id of ids) {
      if (!byId.has(id)) problems.push(`[${id}] is not a real source`);
    }

    const nums = extractNumbers(text);
    const mentions = names.filter((n) => text.includes(n));

    if (known.length === 0) {
      // 3. Uncited facts
      if (nums.size) problems.push(`"${text}" has numbers but no citation`);
      else if (mentions.length) problems.push(`"${text}" names ${mentions[0]} but has no citation`);
    } else {
      // 2. Number check: every number must appear in a chunk this sentence cites
      const allowed = new Set(known.flatMap((id) => [...extractNumbers(byId.get(id)!.text)]));
      for (const n of nums) {
        if (!allowed.has(n)) {
          problems.push(`"${n}" is not in ${known.map((id) => `[${id}]`).join(' ')}`);
        }
      }
    }

    if (problems.length) {
      failures.push(...problems);
      unverified.push(text);
    }
  }
  return { failures, unverified };
}