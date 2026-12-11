import { readFileSync } from 'node:fs';
import { ground } from '../lib/ground.js';

const file = process.argv[2];
if (!file) {
  console.error('Usage: npx tsx scripts/ground-results.ts evals/results/<file>.json');
  process.exit(1);
}

const k = await (await fetch('https://ana-lan.github.io/knowledge.json')).json();
const run = JSON.parse(readFileSync(file, 'utf8'));

let clean = 0;
for (const r of run.results) {
  const g = ground(r.answer, k.chunks);
  if (g.failures.length === 0) clean++;
  else console.log(`${r.id}\n  ${g.failures.join('\n  ')}`);
}
console.log(`\n${clean}/${run.results.length} answers fully grounded`);