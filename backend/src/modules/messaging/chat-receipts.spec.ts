import { RedisService } from '../../common/redis/redis.service';
import {
  abortSend,
  beginSend,
  finishSend,
  markThreadReadBy,
  peerReadAt,
} from './chat-receipts';

describe('chat receipts + idempotent send', () => {
  const redis = new RedisService(); // NODE_ENV=test => in-memory fallback

  it('returns the original message id when the same client_msg_id is retried', async () => {
    expect(await beginSend(redis, 'u1', 'c1')).toBeNull(); // first attempt proceeds
    await finishSend(redis, 'u1', 'c1', 'msg-1');
    expect(await beginSend(redis, 'u1', 'c1')).toBe('msg-1'); // retry => same message
    expect(await beginSend(redis, 'u2', 'c1')).toBeNull(); // scoped per user
  });

  it('allows a retry after a failed first attempt', async () => {
    expect(await beginSend(redis, 'u1', 'c2')).toBeNull();
    await abortSend(redis, 'u1', 'c2');
    expect(await beginSend(redis, 'u1', 'c2')).toBeNull();
  });

  it('peer read time ignores the reader themself', async () => {
    expect(await peerReadAt(redis, 't1', 'sender')).toBeNull();
    const at = await markThreadReadBy(redis, 't1', 'reader');
    expect(await peerReadAt(redis, 't1', 'sender')).toBe(at);
    expect(await peerReadAt(redis, 't1', 'reader')).toBeNull();
  });
});
