'use client';

import { useQuery } from '@tanstack/react-query';
import React, { useState } from 'react';
import { apiFetch, getSession } from '../lib/api';
import { Icon } from './Icon';

type AudienceKey = 'BRANCH_ADMIN' | 'TEACHER' | 'PARENT';

interface BroadcastComposerProps {
  roleScope: 'ADMIN' | 'SUPER_ADMIN';
  onSent?: (message: string) => void;
}

const AUDIENCE_META: Record<
  AudienceKey,
  { label: string; icon: string; sampleGreeting: string }
> = {
  BRANCH_ADMIN: {
    label: 'School Admins',
    icon: 'admin_panel_settings',
    sampleGreeting: 'Center Director',
  },
  TEACHER: {
    label: 'Teachers',
    icon: 'school',
    sampleGreeting: 'Anjali Verma',
  },
  PARENT: {
    label: 'Parents / Guardians',
    icon: 'family_restroom',
    sampleGreeting: 'Sonal Yadav',
  },
};

export function BroadcastComposer({ roleScope, onSent }: BroadcastComposerProps) {
  const availableAudiences: AudienceKey[] =
    roleScope === 'SUPER_ADMIN'
      ? ['BRANCH_ADMIN', 'TEACHER', 'PARENT']
      : ['TEACHER', 'PARENT'];

  const [mode, setMode] = useState<'GROUP' | 'DIRECT'>('GROUP');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [selectedAudiences, setSelectedAudiences] = useState<AudienceKey[]>([
    availableAudiences[0],
  ]);
  const [recipientEmail, setRecipientEmail] = useState('');
  const [webPush, setWebPush] = useState(true);
  const [scheduleLater, setScheduleLater] = useState(false);
  const [scheduledAt, setScheduledAt] = useState('');
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [rescheduleId, setRescheduleId] = useState<string | null>(null);
  const [rescheduleAt, setRescheduleAt] = useState('');
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  const roleHeader = roleScope === 'SUPER_ADMIN' ? 'HQ_SUPER_ADMIN' : 'BRANCH_ADMIN';

  const { data: historyData, refetch: refetchHistory } = useQuery({
    queryKey: ['broadcast-history', roleScope],
    queryFn: () =>
      apiFetch<{
        broadcasts: Array<{
          id: string;
          mode?: 'GROUP' | 'DIRECT';
          title?: string;
          body?: string;
          audiences?: string[];
          recipient_email?: string | null;
          scheduled_at?: string | null;
          cancelled?: boolean;
          created_at: string;
        }>;
      }>('/broadcasts', { roleOverride: roleHeader }),
  });

  const historyItems = (historyData?.broadcasts ?? []).slice(0, 3);

  const toggleAudience = (key: AudienceKey) => {
    setSelectedAudiences((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  };

  const sessionName = getSession().fullName || (roleScope === 'SUPER_ADMIN' ? 'Super Admin' : 'Admin');
  const primaryAudience = selectedAudiences[0] ?? availableAudiences[0];
  const sampleRecipient =
    mode === 'DIRECT' && recipientEmail
      ? recipientEmail
      : AUDIENCE_META[primaryAudience].sampleGreeting;

  const canSend =
    title.trim().length > 0 &&
    body.trim().length > 0 &&
    (mode === 'DIRECT' ? recipientEmail.trim().length > 0 : selectedAudiences.length > 0) &&
    (!scheduleLater || scheduledAt.trim().length > 0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSend) return;
    setSending(true);
    setFeedback(null);
    try {
      const channels: Array<'IN_APP' | 'WEB_PUSH'> = webPush ? ['IN_APP', 'WEB_PUSH'] : ['IN_APP'];
      await apiFetch('/broadcasts', {
        method: 'POST',
        roleOverride: roleScope === 'SUPER_ADMIN' ? 'HQ_SUPER_ADMIN' : 'BRANCH_ADMIN',
        body: JSON.stringify({
          mode,
          title: title.trim(),
          body: body.trim(),
          audiences: mode === 'GROUP' ? selectedAudiences : [],
          ...(mode === 'DIRECT' ? { recipient_email: recipientEmail.trim() } : {}),
          channels,
          ...(scheduleLater && scheduledAt ? { scheduled_at: scheduledAt } : {}),
        }),
      });
      const msg = scheduleLater ? 'Broadcast scheduled!' : 'Broadcast sent now!';
      setFeedback({ type: 'ok', text: msg });
      setTitle('');
      setBody('');
      setRecipientEmail('');
      setScheduledAt('');
      setScheduleLater(false);
      void refetchHistory();
      onSent?.(msg);
    } catch {
      setFeedback({ type: 'err', text: 'Could not send broadcast. Please try again.' });
    } finally {
      setSending(false);
    }
  };

  const handleReschedule = async (id: string) => {
    if (!rescheduleAt.trim()) return;
    setActionBusyId(id);
    try {
      await apiFetch(`/broadcasts/${id}`, {
        method: 'PATCH',
        roleOverride: roleHeader,
        body: JSON.stringify({ scheduled_at: rescheduleAt }),
      });
      setRescheduleId(null);
      setRescheduleAt('');
      setFeedback({ type: 'ok', text: 'Broadcast rescheduled.' });
      await refetchHistory();
    } catch {
      setFeedback({ type: 'err', text: 'Could not reschedule broadcast.' });
    } finally {
      setActionBusyId(null);
    }
  };

  const handleCancelBroadcast = async (id: string) => {
    setActionBusyId(id);
    try {
      await apiFetch(`/broadcasts/${id}`, {
        method: 'DELETE',
        roleOverride: roleHeader,
      });
      setFeedback({ type: 'ok', text: 'Broadcast cancelled.' });
      await refetchHistory();
    } catch {
      setFeedback({ type: 'err', text: 'Could not cancel broadcast.' });
    } finally {
      setActionBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
    <form onSubmit={handleSubmit} className="space-y-4">
      {/* Header + Compact Mode Toggle on Right */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-indigo-600 text-white">
            <Icon name="campaign" size={20} />
          </span>
          <div>
            <h1 className="google-sans-flex text-xl font-normal">Broadcast Message</h1>
            <p className="text-xs text-gemini-muted">
              Send targeted notifications globally or directly to individuals.
            </p>
          </div>
        </div>

        <div className="inline-flex items-center gap-1 rounded-full border border-gemini-border bg-gemini-surfaceAlt p-1">
          <button
            type="button"
            onClick={() => setMode('GROUP')}
            className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition ${
              mode === 'GROUP'
                ? 'bg-gemini-elevated text-gemini-primary shadow-sm'
                : 'text-gemini-muted hover:text-gemini-text'
            }`}
          >
            <Icon name="groups" size={15} />
            <span>Group Broadcast</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('DIRECT')}
            className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition ${
              mode === 'DIRECT'
                ? 'bg-gemini-elevated text-gemini-primary shadow-sm'
                : 'text-gemini-muted hover:text-gemini-text'
            }`}
          >
            <Icon name="person" size={15} />
            <span>Direct Message</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-2xl px-4 py-2.5 text-xs font-medium ${
            feedback.type === 'err'
              ? 'bg-allergy text-white'
              : 'bg-gemini-pill text-gemini-pillText'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Compact Single-Page 2-Column Layout */}
      <div className="grid items-stretch gap-4 lg:grid-cols-12">
        {/* Left: 1. Compose Message + Live Preview */}
        <section className="flex flex-col rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-4 lg:col-span-6">
          <div className="flex items-center gap-2">
            <span className="flex h-5 w-5 items-center justify-center rounded-md bg-gemini-primary text-[11px] font-semibold text-white dark:text-black">
              1
            </span>
            <h2 className="text-sm font-medium">Compose Message</h2>
          </div>

          <div className="mt-3 space-y-2.5">
            <div>
              <label className="text-[10px] font-medium uppercase tracking-wider text-gemini-muted">
                Title / Subject
              </label>
              <input
                required
                maxLength={120}
                placeholder="e.g. Important Notice — School Closed Tomorrow"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="mt-1 w-full rounded-xl border border-gemini-border bg-gemini-bg px-3 py-2 text-xs focus:border-gemini-primary focus:outline-none"
              />
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label className="text-[10px] font-medium uppercase tracking-wider text-gemini-muted">
                  Message Body
                </label>
                <span className="font-mono text-[10px] text-gemini-muted">{body.length}/500</span>
              </div>
              <textarea
                required
                rows={3}
                maxLength={500}
                placeholder="Write your message here. Be clear and concise..."
                value={body}
                onChange={(e) => setBody(e.target.value)}
                className="mt-1 w-full rounded-xl border border-gemini-border bg-gemini-bg px-3 py-2 text-xs focus:border-gemini-primary focus:outline-none"
              />
            </div>

            {/* Compact Notification Preview */}
            <div className="rounded-2xl border border-gemini-border bg-gemini-surface p-3">
              <div className="flex items-center justify-between text-[11px]">
                <span className="flex items-center gap-1 font-medium text-gemini-primary">
                  <Icon name="notifications" size={14} />
                  <span>Notification Preview</span>
                </span>
                <span className="text-gemini-muted">Sample rendering</span>
              </div>

              <div className="mt-2 rounded-xl border border-gemini-border bg-gemini-elevated p-3">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-gemini-primary">
                  {mode === 'DIRECT'
                    ? 'DIRECT MESSAGE'
                    : selectedAudiences.map((a) => AUDIENCE_META[a].label).join(' · ') || 'AUDIENCE'}
                </div>
                <div className="mt-0.5 text-xs font-medium">
                  {title.trim() || 'Your notification title'}
                </div>
                <div className="mt-1 whitespace-pre-line text-[11px] text-gemini-muted">
                  Hello {sampleRecipient},{'\n'}
                  {body.trim() || 'Your message will appear here.'}
                </div>
                <div className="mt-2 border-t border-gemini-border pt-1.5 text-[10px] text-gemini-muted">
                  Sent by {sessionName} · Kindernest
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Right: 2. Audience/Recipient, 3. Channels, 4. Scheduling, Summary & Submit */}
        <div className="flex h-full flex-col gap-3 lg:col-span-6">
          {/* 2. Select Audiences / Direct Recipient */}
          <section className="rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-5 w-5 items-center justify-center rounded-md bg-gemini-primary text-[11px] font-semibold text-white dark:text-black">
                  2
                </span>
                <h2 className="text-sm font-medium">
                  {mode === 'GROUP' ? 'Select Audiences' : 'Select Recipient'}
                </h2>
              </div>
              {mode === 'GROUP' && (
                <span className="text-[11px] text-gemini-muted">
                  {selectedAudiences.length} selected
                </span>
              )}
            </div>

            {mode === 'GROUP' ? (
              <div className="mt-2.5 grid grid-cols-2 gap-2">
                {availableAudiences.map((key) => {
                  const active = selectedAudiences.includes(key);
                  const meta = AUDIENCE_META[key];
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => toggleAudience(key)}
                      className={`flex items-center justify-between rounded-xl border px-3 py-2.5 text-left text-xs transition ${
                        active
                          ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30'
                          : 'border-gemini-border bg-gemini-bg hover:bg-gemini-hover'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <Icon
                          name={meta.icon}
                          size={15}
                          className={active ? 'shrink-0 text-emerald-600' : 'shrink-0 text-gemini-muted'}
                        />
                        <span className="font-medium leading-tight">{meta.label}</span>
                      </span>
                      <Icon
                        name={active ? 'check_circle' : 'check_box_outline_blank'}
                        size={16}
                        className={active ? 'shrink-0 text-emerald-600' : 'shrink-0 text-gemini-muted'}
                        filled={active}
                      />
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="mt-2.5 space-y-2">
                <input
                  type="email"
                  required
                  placeholder="Recipient Email (e.g. teacher@xorbay.com)"
                  value={recipientEmail}
                  onChange={(e) => setRecipientEmail(e.target.value)}
                  className="w-full rounded-xl border border-gemini-border bg-gemini-bg px-3 py-2 text-xs focus:border-gemini-primary focus:outline-none"
                />
                <p className="text-[11px] text-gemini-muted">
                  Sends a private notification directly to the matched user account.
                </p>
              </div>
            )}
          </section>

          {/* 3. Channels & 4. Scheduling */}
          <div className="grid grid-cols-2 gap-3">
            <section className="rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-3.5">
              <div className="flex items-center gap-2">
                <span className="flex h-5 w-5 items-center justify-center rounded-md bg-gemini-primary text-[11px] font-semibold text-white dark:text-black">
                  3
                </span>
                <h2 className="text-xs font-medium">Channels</h2>
              </div>

              <div className="mt-2.5 space-y-1.5">
                <div className="flex items-center justify-between rounded-xl border border-gemini-primary/40 bg-gemini-bg px-2.5 py-2 text-[11px]">
                  <span className="font-medium text-gemini-primary">In-App Bell</span>
                  <span className="rounded-full bg-emerald-100 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                    ON
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => setWebPush((v) => !v)}
                  className={`flex w-full items-center justify-between rounded-xl border px-2.5 py-1.5 text-[11px] transition ${
                    webPush
                      ? 'border-rose-400 bg-rose-50/60 dark:bg-rose-950/20'
                      : 'border-gemini-border bg-gemini-bg'
                  }`}
                >
                  <span className="font-medium">Web Push</span>
                  <Icon
                    name={webPush ? 'toggle_on' : 'toggle_off'}
                    size={22}
                    className={webPush ? 'text-rose-500' : 'text-gemini-muted'}
                    filled={webPush}
                  />
                </button>

                <div className="flex items-center justify-between rounded-xl border border-gemini-border bg-gemini-bg/50 px-2.5 py-1.5 text-[11px] opacity-65">
                  <span className="text-gemini-muted">Email / SMS / WA</span>
                  <span className="text-[9px] font-medium text-gemini-muted">SOON</span>
                </div>
              </div>
            </section>

            <section className="flex flex-col justify-between rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-3.5">
              <div>
                <div className="flex items-center gap-2">
                  <span className="flex h-5 w-5 items-center justify-center rounded-md bg-gemini-primary text-[11px] font-semibold text-white dark:text-black">
                    4
                  </span>
                  <h2 className="text-xs font-medium">Scheduling</h2>
                </div>

                <div className="mt-2.5 space-y-2">
                  <button
                    type="button"
                    onClick={() => setScheduleLater((v) => !v)}
                    className="flex w-full items-center justify-between rounded-xl border border-gemini-border bg-gemini-bg px-2.5 py-1.5 text-[11px]"
                  >
                    <span className="font-medium">Schedule later</span>
                    <Icon
                      name={scheduleLater ? 'toggle_on' : 'toggle_off'}
                      size={22}
                      className={scheduleLater ? 'text-gemini-primary' : 'text-gemini-muted'}
                      filled={scheduleLater}
                    />
                  </button>

                  {scheduleLater ? (
                    <input
                      type="datetime-local"
                      required
                      value={scheduledAt}
                      onChange={(e) => setScheduledAt(e.target.value)}
                      className="w-full rounded-xl border border-gemini-border bg-gemini-bg px-2 py-1.5 font-mono text-[11px] focus:outline-none"
                    />
                  ) : (
                    <div className="rounded-xl border border-gemini-border bg-gemini-bg/60 px-2.5 py-2 text-[11px] text-gemini-muted">
                      Delivers immediately upon send.
                    </div>
                  )}
                </div>
              </div>
            </section>
          </div>

          {/* Delivery Summary + Submit (fills remaining height cleanly) */}
          <div className="mt-auto flex flex-1 flex-col justify-between gap-3 rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-4">
            <div className="space-y-1.5 text-xs">
              <div className="font-medium text-gemini-text">Ready to Deliver</div>
              <div className="flex items-center justify-between text-[11px] text-gemini-muted">
                <span>Target</span>
                <span className="font-medium text-gemini-text">
                  {mode === 'DIRECT'
                    ? recipientEmail.trim() || 'Direct email'
                    : selectedAudiences.map((a) => AUDIENCE_META[a].label).join(', ') || 'None'}
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px] text-gemini-muted">
                <span>Channels</span>
                <span className="font-medium text-gemini-text">
                  {webPush ? 'In-App Bell + Web Push' : 'In-App Bell'}
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px] text-gemini-muted">
                <span>Timing</span>
                <span className="font-medium text-gemini-text">
                  {scheduleLater && scheduledAt ? new Date(scheduledAt).toLocaleString() : 'Immediate'}
                </span>
              </div>
            </div>

            <button
              type="submit"
              disabled={!canSend || sending}
              className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl bg-gemini-pill text-sm font-medium text-gemini-pillText transition hover:opacity-90 disabled:opacity-50"
            >
              <Icon name="send" size={16} />
              <span>
                {sending ? 'Sending...' : scheduleLater ? 'Schedule Message' : 'Send Message Now'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </form>

    {/* Broadcast History (Latest 3) with Reschedule & Cancel */}
    <section className="space-y-2.5 pt-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Icon name="history" size={18} className="text-gemini-primary" />
          <h2 className="text-sm font-medium">Recent Broadcast History</h2>
        </div>
        <span className="text-[11px] text-gemini-muted">
          Showing latest {historyItems.length}
        </span>
      </div>

      <div className="space-y-2">
        {historyItems.map((item) => {
          const isCancelled = Boolean(item.cancelled);
          const isScheduled =
            !isCancelled &&
            Boolean(item.scheduled_at) &&
            new Date(item.scheduled_at!).getTime() > Date.now();
          const targetText =
            item.mode === 'DIRECT'
              ? item.recipient_email || 'Direct user'
              : (item.audiences ?? [])
                  .map((a) => AUDIENCE_META[a as AudienceKey]?.label ?? a)
                  .join(', ') || 'All';

          return (
            <div
              key={item.id}
              className="flex flex-col gap-2 rounded-2xl border border-gemini-border bg-gemini-bg p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate text-xs font-semibold">
                    {item.title || 'Untitled Broadcast'}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      isCancelled
                        ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300'
                        : isScheduled
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                          : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                    }`}
                  >
                    {isCancelled ? 'Cancelled' : isScheduled ? 'Scheduled' : 'Sent'}
                  </span>
                  <span className="text-[11px] text-gemini-muted">· {targetText}</span>
                </div>
                <p className="mt-0.5 truncate text-[11px] text-gemini-muted">{item.body}</p>
                <div className="mt-0.5 font-mono text-[10px] text-gemini-muted">
                  {item.scheduled_at
                    ? `Scheduled: ${new Date(item.scheduled_at).toLocaleString()}`
                    : `Created: ${new Date(item.created_at).toLocaleString()}`}
                </div>
              </div>

              {!isCancelled && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {rescheduleId === item.id ? (
                    <>
                      <input
                        type="datetime-local"
                        value={rescheduleAt}
                        onChange={(e) => setRescheduleAt(e.target.value)}
                        className="rounded-xl border border-gemini-border bg-gemini-surfaceAlt px-2 py-1 font-mono text-[11px]"
                      />
                      <button
                        type="button"
                        disabled={!rescheduleAt || actionBusyId === item.id}
                        onClick={() => handleReschedule(item.id)}
                        className="rounded-full bg-gemini-primary px-3 py-1 text-[11px] font-medium text-white disabled:opacity-50 dark:text-black"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRescheduleId(null);
                          setRescheduleAt('');
                        }}
                        className="rounded-full border border-gemini-border px-2.5 py-1 text-[11px] text-gemini-muted"
                      >
                        Close
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={actionBusyId === item.id}
                        onClick={() => {
                          setRescheduleId(item.id);
                          setRescheduleAt(
                            item.scheduled_at
                              ? new Date(item.scheduled_at).toISOString().slice(0, 16)
                              : '',
                          );
                        }}
                        className="rounded-full border border-gemini-border bg-gemini-surface px-3 py-1 text-[11px] font-medium hover:bg-gemini-hover"
                      >
                        Reschedule
                      </button>
                      <button
                        type="button"
                        disabled={actionBusyId === item.id}
                        onClick={() => handleCancelBroadcast(item.id)}
                        className="rounded-full border border-rose-300 bg-rose-50 px-3 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-300"
                      >
                        Cancel
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })}

        {historyItems.length === 0 && (
          <div className="rounded-2xl border border-gemini-border bg-gemini-bg p-4 text-center text-xs text-gemini-muted">
            No broadcasts sent yet.
          </div>
        )}
      </div>
    </section>
    </div>
  );
}
