import OpenAI from 'openai';
import { getKnowledge } from '../lib/knowledge';
import { buildSystemPrompt } from '../lib/prompt';

const client = new OpenAI({
  baseURL: process.env.LLM_BASE_URL,
  apiKey: process.env.LLM_API_KEY,
});

const k = await getKnowledge();
const t0 = Date.now();

const res = await client.chat.completions.create({
  model: process.env.MODEL!,
  temperature: 0.2,
  max_tokens: 1000,
  reasoning_effort: 'low',
  messages: [
    { role: 'system', content: buildSystemPrompt(k.chunks) },
    { role: 'user', content: 'Which projects used vLLM?' },
  ],
});

console.log(res.choices[0].message.content);
console.log('usage:', res.usage);
console.log('ms:', Date.now() - t0);