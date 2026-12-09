import OpenAI from 'openai';
import { getKnowledge } from '../lib/knowledge.js';
import { buildSystemPrompt } from '../lib/prompt.js';
import { extractCitations } from '../lib/citations.js';
import { checkRateLimit } from '../lib/ratelimit.js';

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

const cors = (origin: string) => ({
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  Vary: 'Origin',
});

const json = (status: number, body: unknown, origin: string) =>
  Response.json(body, { status, headers: cors(origin) });

// Browsers send OPTIONS first ("preflight") to ask if a POST is allowed.
export function OPTIONS(request: Request): Response {
  const origin = request.headers.get('origin') ?? '';
  if (!ALLOWED.includes(origin)) return new Response(null, { status: 403 });
  return new Response(null, { status: 204, headers: cors(origin) });
}

// Returns clean messages, or null if anything is off.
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

  // 4. Model
  const knowledge = await getKnowledge();
  const completion = await client.chat.completions.create({
    model: process.env.MODEL!,
    temperature: 0.2,
    max_tokens: 1500, // reasoning setting goes here once we find it
    reasoning_effort: 'low',
    stream: true,
    messages: [
      { role: 'system', content: buildSystemPrompt(knowledge.chunks) },
      ...messages,
    ],
  });

  // 5. Stream
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (data: unknown) =>
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
      let full = '';
      let finish: string | null = null;
      try {
        for await (const chunk of completion) {
          const text = chunk.choices[0]?.delta?.content;
          if (text) {
            full += text;
            send({ type: 'token', text });
          }
          finish = chunk.choices[0]?.finish_reason ?? finish;
        }
        const { citations, unknown } = extractCitations(full, knowledge.chunks);
        const flags = unknown.map((id) => `unknown citation: ${id}`);
        if (finish === 'length') flags.push('truncated');
        send({ type: 'done', citations, flags });
      } catch (err) {
        console.error(err);
        send({ type: 'error', message: 'Something went wrong. Try again.' });
      } finally {
        controller.close();
      }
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