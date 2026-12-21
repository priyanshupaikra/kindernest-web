'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useEffect, useRef, useState } from 'react';
import { apiFetch, getSession, PortalRole, uploadMediaFile } from '../lib/api';
import {
  addPendingMessage,
  confirmPendingMessage,
  newClientMsgId,
  removePendingMessage,
  tickState,
  useMarkThreadRead,
} from '../lib/chatClient';
import { Icon } from './Icon';

interface StaffChatInboxProps {
  mode: 'ADMIN' | 'TEACHER';
  channel?:
    | 'ALL'
    | 'PARENT'
    | 'PARENT_TEACHER'
    | 'STAFF'
    | 'CLASS'
    | 'TEACHER_PARENT'
    | 'TEACHER_ADMIN'
    | 'TEACHER_PEER';
  searchQuery?: string;
}

function parseChatBody(body: string): { photoUrl: string | null; text: string } {
  if (body.startsWith('[PHOTO:')) {
    const endIdx = body.indexOf(']');
    if (endIdx > 7) {
      return {
        photoUrl: body.slice(7, endIdx),
        text: body.slice(endIdx + 1).trim(),
      };
    }
  }
  return { photoUrl: null, text: body };
}

/**
 * Which admin tab a thread belongs to:
 *  PARENT          - admin <-> parent, one to one
 *  PARENT_TEACHER  - parent <-> teacher chat (admin can read and reply)
 *  STAFF           - admin <-> teacher, one to one
 *  CLASS           - class group: admin + teachers + parents of that class
 */
function threadChannel(t: {
  kind: 'ADMIN' | 'TEACHER' | 'STAFF' | 'CLASS';
  recipient_type?: 'PARENT' | 'STAFF' | 'ADMIN' | 'CLASS' | 'PEER';
}): 'PARENT' | 'PARENT_TEACHER' | 'STAFF' | 'CLASS' {
  if (t.recipient_type === 'CLASS' || t.kind === 'CLASS') return 'CLASS';
  if (t.recipient_type === 'STAFF' || t.recipient_type === 'ADMIN') return 'STAFF';
  return t.kind === 'ADMIN' ? 'PARENT' : 'PARENT_TEACHER';
}

function threadIcon(recipientType?: 'PARENT' | 'STAFF' | 'ADMIN' | 'CLASS' | 'PEER') {
  return recipientType === 'STAFF' || recipientType === 'PEER'
    ? 'badge'
    : recipientType === 'ADMIN'
      ? 'admin_panel_settings'
      : recipientType === 'CLASS'
        ? 'groups'
        : 'family_restroom';
}

export function StaffChatInbox({ mode, channel = 'ALL', searchQuery = '' }: StaffChatInboxProps) {
  const roleOverride: PortalRole = mode === 'ADMIN' ? 'BRANCH_ADMIN' : 'TEACHER';
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [photoDraft, setPhotoDraft] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();

  const threadsQuery = useQuery({
    queryKey: ['staff-chat-threads', mode],
    queryFn: () =>
      apiFetch<{
        threads: Array<{
          id: string;
          kind: 'ADMIN' | 'TEACHER' | 'STAFF' | 'CLASS';
          recipient_type?: 'PARENT' | 'STAFF' | 'ADMIN' | 'CLASS' | 'PEER';
          student_name?: string | null;
          room_name?: string | null;
          guardian_names?: string | null;
          last_message_at?: string;
          unread_count?: number;
          messages?: Array<{ body: string; createdAt: string }>;
        }>;
      }>('/messages/threads', { roleOverride }),
    // Live updates arrive over the WebSocket (no polling).
    retry: false,
  });

  const rawThreads = threadsQuery.data?.threads ?? [];
  const channelThreads =
    channel === 'ALL'
      ? rawThreads
      : rawThreads.filter((t) =>
          channel === 'TEACHER_ADMIN'
            ? t.recipient_type === 'ADMIN'
            : channel === 'TEACHER_PEER'
              ? t.recipient_type === 'PEER'
              : channel === 'TEACHER_PARENT'
                ? t.recipient_type !== 'ADMIN' &&
                  t.recipient_type !== 'PEER' &&
                  t.recipient_type !== 'CLASS' &&
                  t.kind !== 'CLASS'
                : threadChannel(t) === channel,
        );
  const allThreads = [...channelThreads].sort((a, b) => {
    const aTime = new Date(a.last_message_at || a.messages?.[0]?.createdAt || 0).getTime();
    const bTime = new Date(b.last_message_at || b.messages?.[0]?.createdAt || 0).getTime();
    return bTime - aTime;
  });
  const q = searchQuery.trim().toLowerCase();
  const threads = q
    ? allThreads.filter(
        (t) =>
          (t.student_name ?? '').toLowerCase().includes(q) ||
          (t.room_name ?? '').toLowerCase().includes(q) ||
          (t.guardian_names ?? '').toLowerCase().includes(q) ||
          (t.messages?.[0]?.body ?? '').toLowerCase().includes(q),
      )
    : allThreads;

  useEffect(() => {
    setSelectedThreadId(null);
  }, [channel]);

  useEffect(() => {
    if (!selectedThreadId && threads.length > 0) {
      setSelectedThreadId(threads[0].id);
    }
  }, [threads, selectedThreadId]);

  const activeThread = threads.find((t) => t.id === selectedThreadId) ?? threads[0] ?? null;

  const messagesQuery = useQuery({
    queryKey: ['staff-chat-messages', mode, activeThread?.id],
    queryFn: () =>
      apiFetch<{
        peer_read_at?: string | null;
        messages: Array<{
          id: string;
          client_msg_id?: string;
          _pending?: boolean;
          sender_name: string;
          sender_role: string;
          body: string;
          is_mine: boolean;
          reactions?: Array<{
            emoji: string;
            parent_name: string;
            relation: string | null;
            user_id: string;
          }>;
          createdAt: string;
        }>;
      }>(`/messages/threads/${activeThread!.id}/messages`, { roleOverride }),
    enabled: Boolean(activeThread?.id),
    retry: false,
  });

  const messages = messagesQuery.data?.messages ?? [];
  const peerReadAt = messagesQuery.data?.peer_read_at ?? null;
  const lastMessageId = messages[messages.length - 1]?.id ?? null;

  useMarkThreadRead({
    readPath: activeThread?.id ? `/messages/threads/${activeThread.id}/read` : null,
    lastMessageId,
    enabled: Boolean(activeThread?.id),
    roleOverride,
  });

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView?.({ behavior: 'auto', block: 'end' });
  }, [activeThread?.id, messages.length, lastMessageId]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if ((!text && !photoDraft) || !activeThread?.id) return;
    const photo = photoDraft;
    const body = photo ? `[PHOTO:${photo}]${text ? `\n${text}` : ''}` : text;
    const threadId = activeThread.id;
    const queryKey = ['staff-chat-messages', mode, threadId] as const;
    const clientMsgId = newClientMsgId();
    // WhatsApp-style: bubble appears and the box clears immediately; the request runs behind it.
    setDraft('');
    setPhotoDraft(null);
    addPendingMessage(queryClient, queryKey, clientMsgId, body, getSession().fullName ?? 'You');
    try {
      const sent = await apiFetch<{ id: string; createdAt: string; body: string }>(
        `/messages/threads/${threadId}/messages`,
        {
          method: 'POST',
          roleOverride,
          body: JSON.stringify({
            topic: mode === 'ADMIN' ? 'Admin' : 'Teacher',
            body,
            client_msg_id: clientMsgId,
          }),
        },
      );
      confirmPendingMessage(queryClient, queryKey, clientMsgId, sent);
      void queryClient.invalidateQueries({ queryKey: ['staff-chat-threads'] });
    } catch {
      removePendingMessage(queryClient, queryKey, clientMsgId);
      setDraft(text);
      setPhotoDraft(photo);
    }
  };

  const formatTime = (iso?: string) => {
    if (!iso) return '';
    const d = new Date(iso);
    return Number.isNaN(d.getTime())
      ? ''
      : d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
  };

  const hideThreadList = mode === 'TEACHER' && channel === 'TEACHER_ADMIN';

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-transparent sm:flex-row">
      {/* Left Family Thread List (hidden for single 1:1 Teacher <-> Admin chat) */}
      {!hideThreadList && (
      <div className="flex w-full shrink-0 flex-col border-b border-gemini-border bg-transparent sm:w-72 sm:border-b-0 sm:border-r">
        {mode === 'ADMIN' && (
          <div className="flex h-16 shrink-0 items-center border-b border-gemini-border px-4">
            <h2 className="google-sans-flex text-lg font-bold text-gemini-text">
              {channel === 'STAFF'
                ? 'Teachers'
                : channel === 'CLASS'
                  ? 'Class Groups'
                  : channel === 'PARENT_TEACHER'
                    ? 'Parent + Teacher'
                    : 'Parents'}
            </h2>
          </div>
        )}

        <div className="flex-1 space-y-1 overflow-y-auto p-2">
          {threads.length === 0 ? (
            <div className="p-4 text-center text-xs text-gemini-muted">
              {q
                ? `No chats matching "${searchQuery}".`
                : mode === 'ADMIN'
                  ? channel === 'STAFF'
                    ? 'No teachers found.'
                    : channel === 'CLASS'
                      ? 'No class groups yet.'
                      : channel === 'PARENT_TEACHER'
                        ? 'No parent + teacher chats yet.'
                        : 'No parent chats yet.'
                  : channel === 'TEACHER_ADMIN'
                    ? 'No admin chat yet.'
                    : channel === 'TEACHER_PEER'
                      ? 'No other teachers found.'
                      : channel === 'TEACHER_PARENT'
                        ? 'No parent chats yet.'
                        : 'No chats yet.'}
            </div>
          ) : (
            threads.map((t) => {
              const isSelected = activeThread?.id === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSelectedThreadId(t.id)}
                  className={`flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left transition ${
                    isSelected
                      ? 'bg-gemini-pill text-gemini-pillText shadow-sm'
                      : 'text-gemini-text hover:bg-gemini-hover'
                  }`}
                >
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
                      isSelected
                        ? 'bg-white/20 text-white'
                        : 'bg-purple-500/15 text-purple-600 dark:text-purple-300'
                    }`}
                  >
                    <Icon
                      name={threadIcon(t.recipient_type)}
                      size={20}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="truncate text-sm font-semibold">
                        {t.student_name || 'Family Chat'}
                      </span>
                      <div className="flex shrink-0 items-center gap-1">
                        {t.room_name && (
                          <span className={`text-[10px] ${isSelected ? 'text-white/80' : 'text-gemini-muted'}`}>
                            {t.room_name}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-1">
                      <p className={`truncate text-xs ${isSelected ? 'text-white/80' : 'text-gemini-muted'}`}>
                        {t.messages?.[0]?.body
                          ? t.messages[0].body.startsWith('[PHOTO:')
                            ? '📷 Photo'
                            : t.messages[0].body
                          : t.guardian_names || 'No messages yet'}
                      </p>
                      {(t.unread_count ?? 0) > 0 && (
                        <span
                          className={`ml-1.5 flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full px-1.5 font-mono text-[10px] font-bold ${
                            isSelected
                              ? 'bg-white text-gemini-primary'
                              : 'bg-emerald-500 text-white'
                          }`}
                        >
                          {t.unread_count}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
      )}

      {/* Right Chat Pane */}
      <div className="flex min-h-0 flex-1 flex-col bg-gemini-bg">
        {activeThread ? (
          <>
            <div className="flex h-16 shrink-0 items-center justify-between border-b border-gemini-border bg-gemini-elevated px-5">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-gemini-surface text-gemini-primary">
                  <Icon
                    name={threadIcon(activeThread.recipient_type)}
                    size={20}
                  />
                </div>
                <div>
                  <div className="text-sm font-bold text-gemini-text">
                    {activeThread.student_name || 'Family Chat'}
                    {activeThread.room_name ? ` · ${activeThread.room_name}` : ''}
                  </div>
                  {activeThread.guardian_names && (
                    <div className="text-xs text-gemini-muted">
                      {activeThread.guardian_names}
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="flex-1 space-y-2.5 overflow-y-auto bg-gemini-surface/40 p-4">
              {messages.length === 0 ? (
                <div className="flex h-full items-center justify-center">
                  <div className="rounded-2xl border border-gemini-border bg-gemini-elevated px-4 py-2 text-xs text-gemini-muted">
                    No messages yet.
                  </div>
                </div>
              ) : (
                messages.map((m) => (
                  <div key={m.id} className={`flex flex-col ${m.is_mine ? 'items-end' : 'items-start'}`}>
                    <div
                      className={`max-w-[75%] rounded-2xl px-3.5 py-2 text-sm shadow-sm ${
                        m.is_mine
                          ? 'rounded-br-sm bg-gemini-pill text-white'
                          : 'rounded-bl-sm border border-gemini-border bg-gemini-elevated text-gemini-text'
                      }`}
                    >
                      <div
                        className={`mb-0.5 flex items-center gap-1.5 text-[11px] font-semibold ${
                          m.is_mine ? 'text-white/95' : 'text-gemini-primary'
                        }`}
                      >
                        <span>{m.sender_name}</span>
                        <span
                          className={`rounded-full px-1.5 py-0.2 text-[9px] font-medium ${
                            m.is_mine
                              ? 'bg-white/20 text-white'
                              : 'bg-gemini-surface text-gemini-muted'
                          }`}
                        >
                          {m.sender_role}
                        </span>
                      </div>
                      {(() => {
                        const parsed = parseChatBody(m.body);
                        return (
                          <>
                            {parsed.photoUrl && (
                              <img
                                loading="lazy"
                                src={parsed.photoUrl}
                                alt="Shared photo"
                                className="mb-1.5 max-h-56 w-full rounded-xl object-cover"
                              />
                            )}
                            <div className="flex flex-wrap items-end gap-x-2.5 gap-y-0.5">
                              {parsed.text && <span className="leading-snug">{parsed.text}</span>}
                              <span
                                className={`ml-auto flex shrink-0 items-center gap-1 self-end pb-[1px] text-[10px] leading-none ${
                                  m.is_mine ? 'text-white/75' : 'text-gemini-muted'
                                }`}
                              >
                                <span>{formatTime(m.createdAt)}</span>
                                {m.is_mine &&
                                  (() => {
                                    const t = tickState(m, peerReadAt);
                                    return t === 'pending' ? (
                                      <Icon name="schedule" size={13} />
                                    ) : t === 'read' ? (
                                      <Icon name="done_all" size={13} className="!text-sky-300" />
                                    ) : (
                                      <Icon name="done" size={13} />
                                    );
                                  })()}
                              </span>
                            </div>
                          </>
                        );
                      })()}
                    </div>
                    {m.reactions && m.reactions.length > 0 && (
                      <div
                        className={`mt-1 flex flex-wrap gap-1 ${
                          m.is_mine ? 'justify-end' : 'justify-start'
                        }`}
                      >
                        {m.reactions.map((r) => (
                          <span
                            key={`${m.id}-${r.user_id}`}
                            className="inline-flex items-center gap-1 rounded-full border border-gemini-border bg-gemini-surface px-2 py-0.5 text-[11px] text-gemini-text"
                          >
                            <span>{r.emoji}</span>
                            <span className="font-medium">
                              {r.parent_name}
                              {r.relation ? ` (${r.relation})` : ''}
                            </span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
              <div ref={messagesEndRef} />
            </div>
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center bg-gemini-surface/40 text-xs text-gemini-muted">
            Select a conversation to view messages.
          </div>
        )}

        {photoDraft && (
          <div className="flex items-center gap-3 border-t border-gemini-border bg-gemini-surfaceAlt px-4 py-2">
            <img src={photoDraft} alt="Preview" className="h-12 w-12 rounded-xl object-cover" />
            <span className="flex-1 text-xs text-gemini-muted">Photo ready to send</span>
            <button
              type="button"
              onClick={() => setPhotoDraft(null)}
              className="text-gemini-muted hover:text-allergy"
              aria-label="Remove photo"
            >
              <Icon name="close" size={16} />
            </button>
          </div>
        )}

        <form
          onSubmit={handleSend}
          className="flex items-center gap-2 border-t border-gemini-border bg-gemini-elevated px-4 py-3"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              e.target.value = '';
              try {
                const uploaded = await uploadMediaFile(file, 'PHOTO', roleOverride);
                setPhotoDraft(uploaded.signed_url);
              } catch {
                // Ignore if upload fails
              }
            }}
          />
          <button
            type="button"
            disabled={!activeThread}
            onClick={() => fileInputRef.current?.click()}
            aria-label="Attach photo"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gemini-surface text-gemini-primary transition hover:bg-gemini-hover disabled:opacity-50"
          >
            <Icon name="photo_camera" size={19} />
          </button>
          <input
            type="text"
            value={draft}
            disabled={!activeThread}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={`Reply as ${mode === 'ADMIN' ? 'Admin' : 'Teacher'}...`}
            className="min-w-0 flex-1 rounded-full border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm text-gemini-text placeholder:text-gemini-muted focus:border-gemini-primary focus:outline-none disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={!activeThread || (!draft.trim() && !photoDraft)}
            aria-label="Send reply"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gemini-pill text-white transition hover:opacity-90 disabled:opacity-50"
          >
            <Icon name="send" size={18} />
          </button>
        </form>
      </div>
    </div>
  );
}
