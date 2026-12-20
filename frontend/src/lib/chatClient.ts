import type { QueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { apiFetch, PortalRole } from './api';

/** Minimal shape shared by staff + family message lists. */
export interface ChatMessageLike {
  id: string;
  body: string;
  is_mine: boolean;
  createdAt: string;
  sender_name: string;
  sender_role: string;
  client_msg_id?: string;
  _pending?: boolean;
  [k: string]: unknown;
}

export interface ChatListData<M extends ChatMessageLike> {
  messages: M[];
  peer_read_at?: string | null;
}

export function newClientMsgId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  // RFC4122-ish fallback for very old browsers
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** Shows the bubble instantly (WhatsApp style) before the server confirms. */
export function addPendingMessage<M extends ChatMessageLike>(
  qc: QueryClient,
  queryKey: readonly unknown[],
  clientMsgId: string,
  body: string,
  senderName: string,
) {
  qc.setQueryData<ChatListData<M>>(queryKey, (old) => {
    const pending = {
      id: `local-${clientMsgId}`,
      client_msg_id: clientMsgId,
      body,
      is_mine: true,
      createdAt: new Date().toISOString(),
      sender_name: senderName,
      sender_role: '',
      _pending: true,
    } as unknown as M;
    return { ...(old ?? { messages: [] }), messages: [...(old?.messages ?? []), pending] };
  });
}

export function removePendingMessage<M extends ChatMessageLike>(
  qc: QueryClient,
  queryKey: readonly unknown[],
  clientMsgId: string,
) {
  qc.setQueryData<ChatListData<M>>(queryKey, (old) =>
    old ? { ...old, messages: old.messages.filter((m) => m.client_msg_id !== clientMsgId) } : old,
  );
}

/** Swap the pending bubble for the confirmed server row, de-duplicating by id. */
export function confirmPendingMessage<M extends ChatMessageLike>(
  qc: QueryClient,
  queryKey: readonly unknown[],
  clientMsgId: string,
  serverMsg: { id: string; createdAt: string; body: string },
) {
  qc.setQueryData<ChatListData<M>>(queryKey, (old) => {
    if (!old) return old;
    // A realtime refetch may already have delivered the confirmed row; just drop the pending one.
    if (old.messages.some((m) => m.id === serverMsg.id)) {
      return { ...old, messages: old.messages.filter((m) => m.client_msg_id !== clientMsgId) };
    }
    const mine = old.messages.find((m) => m.client_msg_id === clientMsgId);
    const rest = old.messages.filter((m) => m.client_msg_id !== clientMsgId && m.id !== serverMsg.id);
    const confirmed = {
      ...(mine ?? {}),
      id: serverMsg.id,
      createdAt: serverMsg.createdAt,
      body: serverMsg.body,
      is_mine: true,
      _pending: false,
    } as unknown as M;
    return { ...old, messages: [...rest, confirmed] };
  });
}

export type TickState = 'pending' | 'sent' | 'read';

export function tickState(
  m: { _pending?: boolean; createdAt: string },
  peerReadAt?: string | null,
): TickState {
  if (m._pending) return 'pending';
  if (peerReadAt && new Date(m.createdAt).getTime() <= new Date(peerReadAt).getTime()) return 'read';
  return 'sent';
}

/**
 * Tells the server this user has read the thread (drives the other side's blue ticks and
 * unread counters). Fires when a thread is opened and whenever a newer message arrives
 * while it is on screen.
 */
export function useMarkThreadRead(opts: {
  readPath: string | null;
  lastMessageId: string | null;
  enabled: boolean;
  roleOverride?: PortalRole;
}) {
  const { readPath, lastMessageId, enabled, roleOverride } = opts;
  const lastSent = useRef<string | null>(null);
  useEffect(() => {
    if (!enabled || !readPath || !lastMessageId || lastMessageId.startsWith('local-')) return;
    const key = `${readPath}:${lastMessageId}`;
    if (lastSent.current === key) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    lastSent.current = key;
    void apiFetch(readPath, { method: 'POST', roleOverride, body: JSON.stringify({}) }).catch(() => {
      lastSent.current = null;
    });
  }, [enabled, readPath, lastMessageId, roleOverride]);
}
