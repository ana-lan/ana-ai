export interface Chunk {
    id: string;
    title: string;
    type: string;
    url: string;
    text: string;
  }
  
  export interface Knowledge {
    version: string;
    count: number;
    chunks: Chunk[];
  }
  
  const TTL_MS = 10 * 60 * 1000; // 10 minutes
  
  // Lives outside the function, so it survives between requests while warm.
  let cache: { data: Knowledge; fetchedAt: number } | null = null;
  
  export async function getKnowledge(): Promise<Knowledge> {
    // 1. Fresh cache? Use it.
    if (cache && Date.now() - cache.fetchedAt < TTL_MS) return cache.data;
  
    const url = process.env.KNOWLEDGE_URL;
    if (!url) throw new Error('KNOWLEDGE_URL is not set');
  
    try {
      // 2. Fetch, giving up after 5s.
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as Knowledge;
      if (!Array.isArray(data.chunks) || data.chunks.length === 0) {
        throw new Error('knowledge.json has no chunks');
      }
      cache = { data, fetchedAt: Date.now() };
      return data;
    } catch (err) {
      // 3. Fetch failed: use the old copy if we have one.
      if (cache) {
        console.warn('Knowledge fetch failed, using last good copy:', err);
        return cache.data;
      }
      throw err;
    }
  }