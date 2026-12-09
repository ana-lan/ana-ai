import { getKnowledge } from '../lib/knowledge';
import { buildSystemPrompt } from '../lib/prompt';

const k = await getKnowledge();
const prompt = buildSystemPrompt(k.chunks);
console.log('characters:', prompt.length);
console.log('approx tokens:', Math.round(prompt.length / 4));