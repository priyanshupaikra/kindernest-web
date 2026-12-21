'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { API_BASE, getSession } from './api';

export interface RealtimeWireEvent {
  type:
    | 'connected'
    | 'ratio.updated'
    | 'feed.new'
    | 'status.changed'
    | 'allergy.updated'
    | 'chat.message'
    | 'chat.read'
    | 'invoice.updated';
  branch_id?: string | null;
  payload?: Record<string, unknown>;
  timestamp?: string;
}

function getWebSocketUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const session = getSession();
  const wsBase = API_BASE.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
  if (session.token) {
    return `${wsBase}/ws?token=${encodeURIComponent(session.token)}`;
  }
  if (session.orgId) {
    const params = new URLSearchParams({ org_id: session.orgId });
    if (session.branchId) params.set('branch_id', session.branchId);
    return `${wsBase}/ws?${params.toString()}`;
  }
  return null;
}

export function useRealtimeSync(enabled = true) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || typeof WebSocket === 'undefined') return;

    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let closedByUnmount = false;
    let attempt = 0;

    const connect = () => {
      const url = getWebSocketUrl();
      if (!url || closedByUnmount) return;

      try {
        ws = new WebSocket(url);
      } catch {
        return;
      }

      ws.onopen = () => {
        attempt = 0;
      };

      ws.onmessage = (msg) => {
        try {
          const evt = JSON.parse(String(msg.data)) as RealtimeWireEvent;
          if (!evt?.type || evt.type === 'connected') return;

          if (evt.type === 'chat.message' || evt.type === 'chat.read') {
            void queryClient.invalidateQueries({ queryKey: ['staff-chat-threads'] });
            void queryClient.invalidateQueries({ queryKey: ['staff-chat-messages'] });
            void queryClient.invalidateQueries({ queryKey: ['family-threads'] });
            void queryClient.invalidateQueries({ queryKey: ['family-thread-messages'] });
          } else if (evt.type === 'status.changed' || evt.type === 'ratio.updated') {
            void queryClient.invalidateQueries({ queryKey: ['family-status'] });
            void queryClient.invalidateQueries({ queryKey: ['family-feed'] });
            void queryClient.invalidateQueries({ queryKey: ['admin-overview'] });
          } else if (evt.type === 'feed.new') {
            void queryClient.invalidateQueries({ queryKey: ['family-feed'] });
            void queryClient.invalidateQueries({ queryKey: ['admin-overview'] });
          } else if (evt.type === 'invoice.updated') {
            void queryClient.invalidateQueries({ queryKey: ['billing-invoices'] });
            void queryClient.invalidateQueries({ queryKey: ['family-billing-invoices'] });
            void queryClient.invalidateQueries({ queryKey: ['admin-overview'] });
          } else if (evt.type === 'allergy.updated') {
            void queryClient.invalidateQueries({ queryKey: ['family-status'] });
            void queryClient.invalidateQueries({ queryKey: ['admin-students'] });
          }

          window.dispatchEvent(new CustomEvent('xorbay:realtime', { detail: evt }));
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = () => {
        ws = null;
        if (closedByUnmount) return;
        const baseDelay = Math.min(15000, 500 * Math.pow(2, attempt));
        const jitter = Math.floor(Math.random() * 400);
        attempt += 1;
        reconnectTimer = setTimeout(connect, baseDelay + jitter);
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    return () => {
      closedByUnmount = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [enabled, queryClient]);
}
