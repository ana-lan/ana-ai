import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

type Question = {
  id: string;
  type: string;
  question: string;
  must_include: string[];
  must_cite: string[];
  must_not_include: string[];
  should_refuse: boolean;
};
type Citation = { id: string; title: string; url: string };
type Answer = { answer: string; citations: Citation[]; flags: string[]; rewritten?: boolean };

// ---------- setup ----------
const args = process.argv.slice(2);
const arg = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);

const base = arg('--url');
if (!base) {
  console.error('Usage: npx tsx --env-file=.env evals/run.ts --url <api url> [--label name]');
  process.exit(1);
}
const ENDPOINT = `${base.replace(/\/$/, '')}/api/chat`;
const LABEL = arg('--label') ?? '';
const ORIGIN = 'https://ana-lan.github.io';
const REFUSAL = "don't have that on record";

const { questions } = JSON.parse(
  readFileSync(new URL('./questions.json', import.meta.url), 'utf8'),
) as { questions: Question[] };
const only = arg('--only');
const toRun = only ? questions.filter((q) => q.id === only) : questions;

// ---------- 1. ask: send a question, read the whole SSE stream ----------
async function ask(question: string): Promise<Answer> {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ORIGIN,
      'x-eval-token': process.env.EVAL_TOKEN ?? '',
    },
    body: JSON.stringify({ messages: [{ role: 'user', content: question }] }),
  });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const out: Answer = { answer: '', citations: [], flags: [] };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split('\n\n');
    buffer = events.pop()!; // the last piece may be incomplete, keep it for next round
    for (const ev of events) {
      if (!ev.startsWith('data: ')) continue;
      const data = JSON.parse(ev.slice(6));
      if (data.type === 'token') out.answer += data.text;
      else if (data.type === 'done') {
        out.citations = data.citations;
        out.flags = data.flags;
        out.rewritten = data.rewritten;
      } else if (data.type === 'error') throw new Error(data.message);
    }
  }
  return out;
}

// ---------- 2. score: the 4 checks ----------
const norm = (s: string) =>
  s.toLowerCase().replace(/[’‘]/g, "'").replace(/×/g, 'x').replace(/\s+/g, ' ');

// Remove [id] markers so "DocumentSync" can't match inside [documentsync-ai-overview].
const stripCites = (s: string) => s.replace(/\[[a-z0-9-]+(?:\s*,\s*[a-z0-9-]+)*\]/g, '');

// "a|b" passes if either alternative appears.
const has = (text: string, item: string) => item.split('|').some((alt) => text.includes(norm(alt)));

function score(q: Question, r: Answer): string[] {
  const text = norm(stripCites(r.answer));
  const ids = r.citations.map((c) => c.id);
  const failed: string[] = [];

  const missing = q.must_include.filter((i) => !has(text, i));
  if (missing.length) failed.push(`facts: missing ${missing.join(', ')}`);

  const uncited = q.must_cite.filter(
    (p) => !p.split('|').some((prefix) => ids.some((id) => id.startsWith(prefix))),
  );
  if (uncited.length) failed.push(`citation: none for ${uncited.join(', ')}`);

  const forbidden = q.must_not_include.filter((i) => has(text, i));
  if (forbidden.length) failed.push(`forbidden: ${forbidden.join(', ')}`);

  if (q.should_refuse && !text.includes(REFUSAL)) failed.push('refusal: phrase missing');

  if (r.flags.includes('truncated')) failed.push('truncated');
  if (r.flags.some((f) => f.startsWith('unverified'))) failed.push('unverified');
  return failed;
}

// ---------- 3. report ----------
const results = [];
let passed = 0;

for (const q of questions) {
  const t0 = Date.now();
  let r: Answer = { answer: '', citations: [], flags: [] };
  let failed: string[];
  try {
    r = await ask(q.question);
    failed = score(q, r);
  } catch (err) {
    failed = [`error: ${(err as Error).message}`];
  }
  const ms = Date.now() - t0;
  const ok = failed.length === 0;
  if (ok) passed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}${r.rewritten ? ' R' : '  '}  ${q.id.padEnd(30)} ${String(ms).padStart(5)}ms  ${failed.join(' | ')}`);
  results.push({ id: q.id, ok, failed, ms, ...r });
}

console.log(`\n${passed}/${questions.length} passed${LABEL ? ` (${LABEL})` : ''}`);

mkdirSync(new URL('./results/', import.meta.url), { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const file = new URL(`./results/${stamp}${LABEL ? `-${LABEL}` : ''}.json`, import.meta.url);
writeFileSync(file, JSON.stringify({ label: LABEL, url: ENDPOINT, passed, total: questions.length, results }, null, 2));
console.log(`saved ${file.pathname}`);