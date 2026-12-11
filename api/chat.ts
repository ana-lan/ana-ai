import OpenAI from 'openai';
import { getKnowledge, type Chunk } from '../lib/knowledge.js';
import { buildSystemPrompt } from '../lib/prompt.js';
import { extractCitations } from '../lib/citations.js';
import { checkRateLimit } from '../lib/ratelimit.js';
import { ground } from '../lib/ground.js';

const client = new OpenAI({
  baseURL: process.env.LLM_BASE_URL,
  apiKey: process.env.LLM_API_KEY,
});

const ALLOWED = (process.env.ALLOWED_ORIGINS ?? '')
  .split(',').map((s) => s.trim()).filter(Boolean);

const MAX_TURNS = 6;
const MAX_USER_CHARS = 500;
const MAX_ASSISTANT_CHARS = 2000;

type Msg = { role: 'user' | 'assistant'; content: string };
type ChatMsg = { role: 'system' | 'user' | 'assistant'; content: string };

const cors = (origin: string) => ({
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  Vary: 'Origin',
});

const json = (status: number, body: unknown, origin: string) =>
  Response.json(body, { status, headers: cors(origin) });

export function OPTIONS(request: Request): Response {
  const origin = request.headers.get('origin') ?? '';
  if (!ALLOWED.includes(origin)) return new Response(null, { status: 403 });
  return new Response(null, { status: 204, headers: cors(origin) });
}

function validate(body: any): Msg[] | null {
  if (!Array.isArray(body?.messages)) return null;
  const msgs = body.messages.slice(-MAX_TURNS);
  for (const m of msgs) {
    if (m?.role !== 'user' && m?.role !== 'assistant') return null;
    if (typeof m.content !== 'string' || !m.content.trim()) return null;
    const max = m.role === 'user' ? MAX_USER_CHARS : MAX_ASSISTANT_CHARS;
    if (m.content.length > max) return null;
  }
  if (msgs.length === 0 || msgs[msgs.length - 1].role !== 'user') return null;
  return msgs.map((m: Msg) => ({ role: m.role, content: m.content }));
}

// One non-streaming model call.
async function generate(messages: ChatMsg[]) {
  const res = await client.chat.completions.create({
    model: process.env.MODEL!,
    temperature: 0.2,
    max_tokens: 1500,
    reasoning_effort: 'low',
    messages,
  });
  const choice = res.choices[0];
  return { text: choice?.message?.content ?? '', finish: choice?.finish_reason ?? null };
}

// Draft → check → at most one rewrite → keep whichever has fewer failures.
async function answerWithGrounding(messages: Msg[], chunks: Chunk[]) {
  const system = buildSystemPrompt(chunks);

  let draft = await generate([{ role: 'system', content: system }, ...messages]);
  let check = ground(draft.text, chunks);
  let rewritten = false;

  if (check.failures.length > 0) {
    rewritten = true;
    // The fix request goes in the SYSTEM prompt. As a user message, rule 6
    // would make the model treat it as a question and refuse.
    const fixSystem = `${system}

Your previous draft for the visitor's last question was:
"""
${draft.text}
"""
It had these problems:
- ${check.failures.join('\n- ')}

Write a corrected answer. Fix each problem using only the sources, or drop the claim. All the rules above still apply.`;

    const fix = await generate([{ role: 'system', content: fixSystem }, ...messages]);
    const fixCheck = ground(fix.text, chunks);
    if (fix.text && fixCheck.failures.length < check.failures.length) {
      draft = fix;
      check = fixCheck;
    }
  }

  return { ...draft, check, rewritten };
}

export async function POST(request: Request): Promise<Response> {
  // 1. Origin
  const origin = request.headers.get('origin') ?? '';
  if (!ALLOWED.includes(origin)) return new Response('Forbidden', { status: 403 });

  // 2. Rate limit (eval runs with the secret token skip it)
  const evalToken = process.env.EVAL_TOKEN;
  const isEval = !!evalToken && request.headers.get('x-eval-token') === evalToken;
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
  if (!isEval && !(await checkRateLimit(ip))) {
    return json(429, { error: "You've asked a lot. Try again in a few minutes." }, origin);
  }

  // 3. Input
  const messages = validate(await request.json().catch(() => null));
  if (!messages) return json(400, { error: 'Invalid request.' }, origin);

  // 4. Generate and check (before anything is sent)
  let result;
  let knowledge;
  try {
    knowledge = await getKnowledge();
    result = await answerWithGrounding(messages, knowledge.chunks);
  } catch (err) {
    console.error(err);
    return json(502, { error: 'Model call failed.' }, origin);
  }

  // 5. Stream the checked answer in small pieces
  const { text, finish, check, rewritten } = result;
  const chunks = knowledge.chunks;
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (data: unknown) =>
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));

      const pieces = text.match(/\S+\s*/g) ?? [];
      for (let i = 0; i < pieces.length; i += 3) {
        send({ type: 'token', text: pieces.slice(i, i + 3).join('') });
        await new Promise((r) => setTimeout(r, 15)); // small pause so it reads as typing
      }

      const { citations } = extractCitations(text, chunks);
      const flags = check.unverified.map((s) => `unverified: ${s}`);
      if (finish === 'length') flags.push('truncated');
      send({ type: 'done', citations, flags, rewritten });
      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      ...cors(origin),
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    },
  });
}