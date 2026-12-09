import { getKnowledge } from '../lib/knowledge';

const k = await getKnowledge();
console.log('chunks:', k.count);
console.log('first:', k.chunks[0].id);