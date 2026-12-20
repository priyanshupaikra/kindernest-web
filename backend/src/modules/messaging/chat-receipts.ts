import { RedisService } from '../../common/redis/redis.service';

const READ_TTL_SEC = 90 * 86400;
const SEND_KEY_TTL_SEC = 24 * 3600;

type ReadMap = Record<string, string>;

async function loadMap(redis: RedisService, threadId: string): Promise<ReadMap> {
  try {
    const raw = await redis.get(`thread_reads:${threadId}`);
    return raw ? (JSON.parse(raw) as ReadMap) : {};
  } catch {
    return {};
  }
}

/** Records that `userId` has read `threadId` up to now. Returns the timestamp. */
export async function markThreadReadBy(
  redis: RedisService,
  threadId: string,
  userId: string,
): Promise<string> {
  const now = new Date().toISOString();
  const map = await loadMap(redis, threadId);
  map[userId] = now;
  await redis.set(`thread_reads:${threadId}`, JSON.stringify(map), READ_TTL_SEC);
  // Keep the legacy per-user key (used by older clients / unread counters).
  await redis.set(`read:${userId}:${threadId}`, now, 30 * 86400);
  return now;
}

/** Latest read time by anyone other than `userId` (drives the blue double-tick). */
export async function peerReadAt(
  redis: RedisService,
  threadId: string,
  userId: string,
): Promise<string | null> {
  const map = await loadMap(redis, threadId);
  let best: string | null = null;
  for (const [uid, ts] of Object.entries(map)) {
    if (uid === userId) continue;
    if (!best || ts > best) best = ts;
  }
  return best;
}

export async function myReadAt(
  redis: RedisService,
  threadId: string,
  userId: string,
): Promise<string | null> {
  const map = await loadMap(redis, threadId);
  return map[userId] ?? null;
}

/**
 * Makes "send" idempotent per (user, client_msg_id): a retried request (flaky network,
 * double tap, offline replay) returns the original message instead of creating a duplicate.
 * Returns the existing message id when this id was already used, else null (caller proceeds
 * and must call `finishSend` / `abortSend`).
 */
export async function beginSend(
  redis: RedisService,
  userId: string,
  clientMsgId: string,
): Promise<string | null> {
  const key = `cmid:${userId}:${clientMsgId}`;
  if (await redis.setIfAbsent(key, 'pending', SEND_KEY_TTL_SEC)) return null;
  for (let i = 0; i < 20; i += 1) {
    const v = await redis.get(key);
    if (v && v !== 'pending') return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  return null;
}

export async function finishSend(
  redis: RedisService,
  userId: string,
  clientMsgId: string,
  messageId: string,
) {
  await redis.set(`cmid:${userId}:${clientMsgId}`, messageId, SEND_KEY_TTL_SEC);
}

export async function abortSend(redis: RedisService, userId: string, clientMsgId: string) {
  await redis.del(`cmid:${userId}:${clientMsgId}`);
}
