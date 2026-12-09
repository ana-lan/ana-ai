import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';
import { createHash } from 'node:crypto';

const redis = Redis.fromEnv(); // reads UPSTASH_REDIS_REST_URL and _TOKEN

const burst = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(20, '10 m'),
  prefix: 'ana-ai:burst',
});

const daily = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(100, '1 d'),
  prefix: 'ana-ai:daily',
});

// Hash the IP so raw addresses are never stored in Redis.
const hashIp = (ip: string) => createHash('sha256').update(ip).digest('hex').slice(0, 16);

export async function checkRateLimit(ip: string): Promise<boolean> {
  const key = hashIp(ip);
  const [b, d] = await Promise.all([burst.limit(key), daily.limit(key)]);
  return b.success && d.success;
}