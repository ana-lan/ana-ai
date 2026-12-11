import { ground } from '../lib/ground.js';
import type { Chunk } from '../lib/knowledge.js';

// Small fake knowledge base, so the tests never depend on the network.
const chunks: Chunk[] = [
  { id: 'marginkv-stats', title: 'MarginKV · Key numbers', type: 'project', url: '',
    text: 'MarginKV key numbers:\n4.2×: smaller stored KV per document (6.27 MiB vs 26.4 MiB)\n0.750: nDCG@10\n$8.18: total GPU spend' },
  { id: 'thinkabr-stats', title: 'ThinkABR · Key numbers', type: 'project', url: '',
    text: 'ThinkABR key numbers:\n333: tasks/hr on one L4 with 16 concurrent agents\n51%: GPU utilization' },
  { id: 'about', title: 'About Anagha', type: 'about', url: '',
    text: 'Email: anagha12.langhe@gmail.com' },
];

// [name, answer, should it pass?]
const cases: [string, string, boolean][] = [
  ['good', 'MarginKV shrinks the stored KV cache 4.2× [marginkv-stats].', true],
  ['wrong number', 'MarginKV shrinks the stored KV cache 4.5× [marginkv-stats].', false],
  ['wrong source', 'ThinkABR reached 333 tasks/hr [marginkv-stats].', false],
  ['uncited number', 'ThinkABR reached 333 tasks/hr.', false],
  ['fake id', 'MarginKV is great [marginkv-made-up].', false],
  ['uncited name', 'MarginKV is her best project.', false],
  ['refusal', "I don't have that on record. You can email her at anagha12.langhe@gmail.com [about].", true],
  ['cite after period', 'ThinkABR reached 333 tasks/hr on one L4. [thinkabr-stats] It hit 51% [thinkabr-stats].', true],
  ['trailing zero', 'nDCG@10 reached 0.75 [marginkv-stats].', true],
  ['dollar amount', 'It cost $8.18 [marginkv-stats].', true],
];

let ok = 0;
for (const [name, answer, shouldPass] of cases) {
  const r = ground(answer, chunks);
  const right = (r.failures.length === 0) === shouldPass;
  if (right) ok++;
  console.log(`${right ? 'OK ' : 'BAD'}  ${name.padEnd(18)} ${r.failures.join(' | ') || '(no failures)'}`);
}
console.log(`\n${ok}/${cases.length} behave as expected`);