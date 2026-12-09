import type { Chunk } from './knowledge.js';

export interface Citation {
  id: string;
  title: string;
  url: string;
}

// Finds [id] and [id1, id2] markers in the answer.
const CITE_RE = /\[([a-z0-9-]+(?:\s*,\s*[a-z0-9-]+)*)\]/g;

export function extractCitations(answer: string, chunks: Chunk[]) {
  const byId = new Map(chunks.map((c) => [c.id, c]));

  const ids = [...answer.matchAll(CITE_RE)]
    .flatMap((m) => m[1].split(','))
    .map((id) => id.trim());
  const unique = [...new Set(ids)];

  const citations: Citation[] = unique
    .filter((id) => byId.has(id))
    .map((id) => {
      const c = byId.get(id)!;
      return { id, title: c.title, url: c.url };
    });

  const unknown = unique.filter((id) => !byId.has(id));
  return { citations, unknown };
}