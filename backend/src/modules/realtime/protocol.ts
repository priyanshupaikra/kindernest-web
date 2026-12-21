/**
 * Binary wire framing for both WebSocket binary frames and persistent TCP sockets.
 *
 * Frame layout (FunXMPP-inspired, 6-byte header + payload):
 *   +-------------------+---------------+---------------+---------------------------+
 *   | Length (4B uint32BE) | Type (1B)   | Flags (1B)    | Payload (Length - 2 bytes) |
 *   +-------------------+---------------+---------------+---------------------------+
 */

export const MAX_FRAME_BYTES = 1024 * 1024; // 1 MiB

export enum FrameType {
  AUTH = 0x01,
  AUTH_OK = 0x02,
  AUTH_ERR = 0x03,
  PING = 0x04,
  PONG = 0x05,
  SEND_MSG = 0x10,
  MSG_ACK = 0x11,
  MSG_DELIVER = 0x12,
  DELIVERY_ACK = 0x13,
  READ_RECEIPT = 0x14,
  RECEIPT = 0x15,
  PRESENCE = 0x20,
  EVENT = 0x30,
  ERROR = 0xff,
}

export enum FrameFlags {
  JSON = 0x01,
  OPAQUE_BINARY = 0x02,
}

export type DeliveryStatus = 'SENT' | 'DELIVERED' | 'READ';

export interface WireFrame<T = Record<string, unknown>> {
  type: FrameType;
  flags: number;
  payload: T;
}

export function encodeFrame(
  type: FrameType,
  payload: Record<string, unknown> | Buffer = {},
  flags = FrameFlags.JSON,
): Buffer {
  const body = Buffer.isBuffer(payload)
    ? payload
    : Buffer.from(JSON.stringify(payload), 'utf8');
  const frameLen = 2 + body.byteLength;
  if (frameLen > MAX_FRAME_BYTES) {
    throw new Error(`Frame exceeds max size (${frameLen} > ${MAX_FRAME_BYTES})`);
  }
  const out = Buffer.allocUnsafe(4 + frameLen);
  out.writeUInt32BE(frameLen, 0);
  out.writeUInt8(type, 4);
  out.writeUInt8(flags, 5);
  body.copy(out, 6);
  return out;
}

export function decodeSingleFrame(buf: Buffer): WireFrame {
  if (buf.byteLength < 6) {
    throw new Error('Frame too short');
  }
  const frameLen = buf.readUInt32BE(0);
  if (frameLen < 2 || frameLen > MAX_FRAME_BYTES) {
    throw new Error(`Invalid frame length: ${frameLen}`);
  }
  if (buf.byteLength < 4 + frameLen) {
    throw new Error('Incomplete frame');
  }
  const type = buf.readUInt8(4) as FrameType;
  const flags = buf.readUInt8(5);
  const body = buf.subarray(6, 4 + frameLen);
  let payload: Record<string, unknown> = {};
  if (body.byteLength > 0) {
    if ((flags & FrameFlags.OPAQUE_BINARY) !== 0 && (flags & FrameFlags.JSON) === 0) {
      payload = { raw: body.toString('base64') };
    } else {
      payload = JSON.parse(body.toString('utf8')) as Record<string, unknown>;
    }
  }
  return { type, flags, payload };
}

/**
 * Incremental streaming decoder for persistent TCP sockets where frames may arrive
 * fragmented across `data` chunks or coalesced into a single chunk.
 */
export class FrameStreamDecoder {
  private buffer: Buffer = Buffer.alloc(0);

  push(chunk: Buffer): WireFrame[] {
    this.buffer = this.buffer.byteLength === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
    const frames: WireFrame[] = [];

    while (this.buffer.byteLength >= 4) {
      const frameLen = this.buffer.readUInt32BE(0);
      if (frameLen < 2 || frameLen > MAX_FRAME_BYTES) {
        this.buffer = Buffer.alloc(0);
        throw new Error(`Invalid TCP frame length: ${frameLen}`);
      }
      const totalLen = 4 + frameLen;
      if (this.buffer.byteLength < totalLen) {
        break; // wait for more bytes
      }
      const slice = this.buffer.subarray(0, totalLen);
      frames.push(decodeSingleFrame(slice));
      this.buffer = this.buffer.subarray(totalLen);
    }

    return frames;
  }
}
