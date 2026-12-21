import { RedisService } from '../../common/redis/redis.service';
import { E2eeService } from '../messaging/e2ee.service';
import { OfflineQueueService } from './offline-queue.service';
import {
  FrameFlags,
  FrameStreamDecoder,
  FrameType,
  decodeSingleFrame,
  encodeFrame,
} from './protocol';
import { SessionRegistryService } from './session-registry.service';

describe('WhatsApp Hub-and-Spoke Messaging Core', () => {
  it('encodes, fragments, and decodes binary TCP/WS frames', () => {
    const f1 = encodeFrame(FrameType.AUTH, { token: 'jwt-1', device_id: 'dev-a' }, FrameFlags.JSON);
    const f2 = encodeFrame(
      FrameType.SEND_MSG,
      { client_msg_id: 'cmid-1', thread_id: 'th-1', body: 'hello' },
      FrameFlags.JSON,
    );

    // Single frame decode
    const single = decodeSingleFrame(f1);
    expect(single.type).toBe(FrameType.AUTH);
    expect(single.payload.device_id).toBe('dev-a');

    // Coalesced + fragmented TCP stream decode
    const combined = Buffer.concat([f1, f2]);
    const decoder = new FrameStreamDecoder();
    const part1 = decoder.push(combined.subarray(0, 7));
    expect(part1).toHaveLength(0);
    const part2 = decoder.push(combined.subarray(7));
    expect(part2).toHaveLength(2);
    expect(part2[0].type).toBe(FrameType.AUTH);
    expect(part2[1].type).toBe(FrameType.SEND_MSG);
    expect(part2[1].payload.client_msg_id).toBe('cmid-1');
  });

  it('tracks active multi-device sessions in SessionRegistryService', async () => {
    const redis = new RedisService();
    const registry = new SessionRegistryService(redis);

    await registry.register({
      userId: 'u1',
      orgId: 'org1',
      branchId: 'br1',
      role: 'TEACHER',
      deviceId: 'ios-1',
      socketId: 'sock-1',
      transport: 'tcp',
    });
    await registry.register({
      userId: 'u1',
      orgId: 'org1',
      branchId: 'br1',
      role: 'TEACHER',
      deviceId: 'web-1',
      socketId: 'sock-2',
      transport: 'ws',
    });

    const sessions = await registry.getUserSessions('u1');
    expect(sessions).toHaveLength(2);
    expect(await registry.isOnline('u1')).toBe(true);

    await registry.unregister('u1', 'sock-1');
    expect(await registry.getUserSessions('u1')).toHaveLength(1);
    await registry.unregister('u1', 'sock-2');
    expect(await registry.isOnline('u1')).toBe(false);
  });

  it('persists offline queue, tracks SENT -> DELIVERED -> READ, and purges on ACK', async () => {
    const redis = new RedisService();
    const queue = new OfflineQueueService(redis);

    await queue.setStatus('m1', 'SENT');
    expect(await queue.getStatus('m1')).toBe('SENT');

    await queue.enqueueForOfflineUser('u2', {
      message_id: 'm1',
      thread_id: 't1',
      sender_id: 'u1',
      organization_id: 'org1',
      branch_id: 'br1',
      ciphertext: 'opaque-b64',
      created_at: new Date().toISOString(),
    });

    expect(await queue.listQueued('u2')).toHaveLength(1);
    await queue.purgeMessage('u2', 'm1');
    await queue.setStatus('m1', 'DELIVERED');
    expect(await queue.listQueued('u2')).toHaveLength(0);
    expect(await queue.getStatus('m1')).toBe('DELIVERED');

    await queue.setStatus('m1', 'READ');
    expect(await queue.getStatus('m1')).toBe('READ');
  });

  it('uploads and atomically consumes Signal-style E2EE pre-key bundles', async () => {
    const redis = new RedisService();
    const e2ee = new E2eeService(redis);

    await e2ee.uploadKeys('org1', 'u2', {
      identity_key: 'ik_base64_public_key_value',
      signed_pre_key: 'spk_base64_public_key_value',
      signed_pre_key_sig: 'sig_base64_signature_value',
      one_time_pre_keys: [
        { key_id: 1, public_key: 'opk_1_public_key_value' },
        { key_id: 2, public_key: 'opk_2_public_key_value' },
      ],
    });

    const b1 = await e2ee.fetchBundle('org1', 'u2');
    expect(b1.one_time_pre_key?.key_id).toBe(1);
    const b2 = await e2ee.fetchBundle('org1', 'u2');
    expect(b2.one_time_pre_key?.key_id).toBe(2);
    const b3 = await e2ee.fetchBundle('org1', 'u2');
    expect(b3.one_time_pre_key).toBeNull();
  });
});
