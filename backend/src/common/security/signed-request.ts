import { createHash, createHmac, randomUUID, timingSafeEqual } from 'crypto';

/**
 * XB1 signed server-to-server requests (Notification Service <-> main backend).
 *
 * KEEP IN SYNC with the main backend copy:
 *   backend/backend/src/common/security/signed-request.ts
 *
 * Each direction has its OWN secret (publish, resolve, callback), so a leaked
 * secret for one direction cannot be used for another. Every secret supports a
 * CURRENT and a PREVIOUS value so it can be rotated without downtime: sign with
 * CURRENT, verify against both.
 *
 * Canonical string (newline-joined):
 *   XB1, METHOD, path-with-query, timestamp-ms, nonce, sha256-hex(raw body)
 *
 * The timestamp bounds the replay window; the nonce (stored for the window by
 * the caller-supplied NonceStore) blocks replays inside it.
 */

export const XB_HEADERS = {
  timestamp: 'x-xb-timestamp',
  nonce: 'x-xb-nonce',
  signature: 'x-xb-signature',
} as const;

export type SignedChannel = 'publish' | 'resolve' | 'callback';

/** Env names per channel. The same names are used on both sides. */
export const CHANNEL_SECRET_ENV: Record<SignedChannel, { current: string; previous: string }> = {
  publish: { current: 'XB_PUBLISH_SIGNING_SECRET', previous: 'XB_PUBLISH_SIGNING_SECRET_PREVIOUS' },
  resolve: { current: 'XB_RESOLVE_SIGNING_SECRET', previous: 'XB_RESOLVE_SIGNING_SECRET_PREVIOUS' },
  callback: { current: 'XB_CALLBACK_SIGNING_SECRET', previous: 'XB_CALLBACK_SIGNING_SECRET_PREVIOUS' },
};

export const DEFAULT_SKEW_MS = 300_000;
const MIN_SECRET_LENGTH = 32;

export interface ChannelSecrets {
  current: string | null;
  previous: string | null;
}

export function channelSecrets(channel: SignedChannel, env: NodeJS.ProcessEnv = process.env): ChannelSecrets {
  const names = CHANNEL_SECRET_ENV[channel];
  const read = (k: string) => {
    const v = env[k]?.trim();
    return v ? v : null;
  };
  return { current: read(names.current), previous: read(names.previous) };
}

/** A secret shorter than 32 characters is treated as a misconfiguration. */
export function isUsableSecret(secret: string | null | undefined): secret is string {
  return typeof secret === 'string' && secret.length >= MIN_SECRET_LENGTH;
}

function sha256Hex(body: Buffer | string | undefined | null): string {
  return createHash('sha256').update(body ?? '').digest('hex');
}

export function canonicalString(input: {
  method: string;
  path: string;
  timestamp: string;
  nonce: string;
  body?: Buffer | string | null;
}): string {
  return ['XB1', input.method.toUpperCase(), input.path, input.timestamp, input.nonce, sha256Hex(input.body)].join('\n');
}

export function computeSignature(secret: string, canonical: string): string {
  return 'v1=' + createHmac('sha256', secret).update(canonical).digest('hex');
}

/** Headers for an outgoing request. `body` must be the exact bytes sent. */
export function signRequest(input: {
  secret: string;
  method: string;
  path: string;
  body?: Buffer | string | null;
  nonce: string;
  now?: number;
}): Record<string, string> {
  const timestamp = String(input.now ?? Date.now());
  const signature = computeSignature(
    input.secret,
    canonicalString({ method: input.method, path: input.path, timestamp, nonce: input.nonce, body: input.body }),
  );
  return {
    [XB_HEADERS.timestamp]: timestamp,
    [XB_HEADERS.nonce]: input.nonce,
    [XB_HEADERS.signature]: signature,
  };
}

/**
 * Signature headers for an outgoing request on `channel`, or {} when this side
 * has no usable signing secret (the receiver then decides whether unsigned
 * legacy auth is still acceptable). `url` may be absolute; only its path and
 * query are signed, which is exactly what the receiver sees.
 */
export function signedHeadersFor(
  channel: SignedChannel,
  method: string,
  url: string,
  body: string | Buffer | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const { current } = channelSecrets(channel, env);
  if (!isUsableSecret(current)) return {};
  const parsed = new URL(url, 'http://placeholder.invalid');
  return signRequest({
    secret: current,
    method,
    path: parsed.pathname + parsed.search,
    body,
    nonce: randomUUID(),
  });
}

/** Stores a nonce for `ttlMs`; resolves false when it was already seen (a replay) or cannot be stored. */
export interface NonceStore {
  remember(key: string, ttlMs: number): Promise<boolean>;
}

export type VerifyFailure =
  | 'MISSING_HEADERS'
  | 'NOT_CONFIGURED'
  | 'STALE_TIMESTAMP'
  | 'BAD_SIGNATURE'
  | 'REPLAYED_NONCE';

export type VerifyResult = { ok: true } | { ok: false; reason: VerifyFailure };

function header(headers: Record<string, unknown> | undefined, name: string): string | null {
  const raw = headers?.[name];
  const v = Array.isArray(raw) ? raw[0] : raw;
  return typeof v === 'string' && v.length > 0 ? v : null;
}

function equalSignature(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Verify an incoming request. Order matters: the nonce is only consumed AFTER
 * the signature is valid, so an attacker cannot burn legitimate nonces.
 */
export async function verifyRequest(input: {
  channel: SignedChannel;
  secrets: ChannelSecrets;
  method: string;
  path: string;
  body?: Buffer | string | null;
  headers: Record<string, unknown> | undefined;
  nonces: NonceStore;
  now?: number;
  skewMs?: number;
}): Promise<VerifyResult> {
  const candidates = [input.secrets.current, input.secrets.previous].filter(isUsableSecret);
  if (candidates.length === 0) return { ok: false, reason: 'NOT_CONFIGURED' };

  const timestamp = header(input.headers, XB_HEADERS.timestamp);
  const nonce = header(input.headers, XB_HEADERS.nonce);
  const signature = header(input.headers, XB_HEADERS.signature);
  if (!timestamp || !nonce || !signature || nonce.length > 128) return { ok: false, reason: 'MISSING_HEADERS' };

  const ts = Number(timestamp);
  const skew = input.skewMs ?? DEFAULT_SKEW_MS;
  const now = input.now ?? Date.now();
  if (!Number.isFinite(ts) || Math.abs(now - ts) > skew) return { ok: false, reason: 'STALE_TIMESTAMP' };

  const canonical = canonicalString({ method: input.method, path: input.path, timestamp, nonce, body: input.body });
  const valid = candidates.some((secret) => equalSignature(computeSignature(secret, canonical), signature));
  if (!valid) return { ok: false, reason: 'BAD_SIGNATURE' };

  // Keep the nonce for twice the skew so a replay at the edge of the window is still caught.
  const fresh = await input.nonces.remember(`xb:nonce:${input.channel}:${nonce}`, skew * 2);
  if (!fresh) return { ok: false, reason: 'REPLAYED_NONCE' };
  return { ok: true };
}

/**
 * Whether the legacy static-secret headers are still accepted on unsigned
 * requests. Outside production they are (local dev keeps working). In
 * production only when XB_SIGNATURE_LEGACY_ACCEPT=true is set explicitly —
 * a temporary, logged rollout setting while the other side is upgraded.
 */
export function legacyAuthAccepted(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NODE_ENV !== 'production') return true;
  return env.XB_SIGNATURE_LEGACY_ACCEPT?.trim().toLowerCase() === 'true';
}

/** In-process nonce store: for tests and local development ONLY (not shared across replicas). */
export class MemoryNonceStore implements NonceStore {
  private readonly seen = new Map<string, number>();

  async remember(key: string, ttlMs: number): Promise<boolean> {
    const now = Date.now();
    if (this.seen.size > 10_000) {
      for (const [k, exp] of this.seen) if (exp <= now) this.seen.delete(k);
    }
    const exp = this.seen.get(key);
    if (exp && exp > now) return false;
    this.seen.set(key, now + ttlMs);
    return true;
  }
}
