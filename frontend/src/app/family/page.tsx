'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useEffect, useRef, useState } from 'react';
import { AllergyBadge } from '../../components/AllergyBadge';
import { Icon } from '../../components/Icon';
import { ReceiptPreview } from '../../components/ReceiptPreview';
import type { ReceiptData } from '../../lib/receipt';
import { MediaGalleryItem, MediaMasonryGallery } from '../../components/MediaMasonryGallery';
import { NotebookShell } from '../../components/NotebookShell';
import { apiFetch, getSession, uploadMediaFile } from '../../lib/api';
import { openCashfreeCheckout } from '../../lib/cashfree';
import { payuReturnUrl, submitPayuForm } from '../../lib/payu';
import { openRazorpayCheckout } from '../../lib/razorpay';
import {
  addPendingMessage,
  confirmPendingMessage,
  newClientMsgId,
  removePendingMessage,
  tickState,
  useMarkThreadRead,
} from '../../lib/chatClient';

type FamilyTab = 'feed' | 'media' | 'billing' | 'chat' | 'safety' | 'pickups' | 'learning';
type FamilyModal = null | 'pickup' | 'pay' | 'allergy';

export default function FamilyPortalPage() {
  const [tab, setTab] = useState<FamilyTab>('feed');
  const [modal, setModal] = useState<FamilyModal>(null);
  const [search, setSearch] = useState('');
  const [lightboxPhoto, setLightboxPhoto] = useState<string | null>(null);
  const [allergens, setAllergens] = useState<string[]>([]);
  const [checkinPin, setCheckinPin] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [activeChannel, setActiveChannel] = useState<'ADMIN' | 'TEACHER_STAFF' | 'CLASS'>('TEACHER_STAFF');
  const [feedFilter, setFeedFilter] = useState<'ALL' | 'PHOTOS' | 'VIDEOS'>('ALL');
  const [chatInput, setChatInput] = useState('');
  const [chatPhotoDraft, setChatPhotoDraft] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const chatFileInputRef = useRef<HTMLInputElement>(null);
  const chatMessagesEndRef = useRef<HTMLDivElement>(null);
  const feedEndRef = useRef<HTMLDivElement>(null);
  const [chatMessages, setChatMessages] = useState<
    Array<{ id: string; sender_name: string; sender_role: string; body: string; is_mine?: boolean; createdAt?: string }>
  >([]);

  const statusQuery = useQuery({
    queryKey: ['family-status'],
    queryFn: () =>
      apiFetch<{
        children: Array<{
          student_id: string;
          first_name: string;
          last_name: string;
          room: string | null;
          class_code?: string | null;
          relation?: string;
          allergens?: string[];
          status: string;
          since: string | null;
        }>;
      }>('/family/status', { roleOverride: 'PARENT' }),
    refetchInterval: 10000,
    retry: 2,
  });

  const primaryChild = statusQuery.data?.children?.[0] ?? null;
  const childFullName = primaryChild
    ? `${primaryChild.first_name} ${primaryChild.last_name}`.trim()
    : statusQuery.isLoading
      ? 'Loading child...'
      : 'No linked child';
  const childRoomLabel = primaryChild?.room
    ? `${primaryChild.room}${primaryChild.class_code ? ` (${primaryChild.class_code})` : ''}`
    : statusQuery.isLoading
      ? 'Loading class...'
      : 'Unassigned';
  const childStatusLabel =
    primaryChild?.status === 'CHECK_IN' || primaryChild?.status === 'TRANSFER_IN'
      ? 'In Class'
      : primaryChild?.status === 'CHECK_OUT'
        ? 'Checked Out'
        : primaryChild?.status === 'ABSENT'
          ? 'Absent'
          : primaryChild
            ? 'Not Checked In'
            : statusQuery.isLoading
              ? '...'
              : '—';
  const childAllergens = primaryChild ? (primaryChild.allergens ?? []) : allergens;

  const feedQuery = useQuery({
    queryKey: ['family-feed'],
    queryFn: () =>
      apiFetch<{
        items: Array<{
          id: string;
          type: string;
          createdAt: string;
          author_name?: string;
          student_name?: string | null;
          room_name?: string | null;
          audience_label?: string;
          photo_url?: string | null;
          video_url?: string | null;
          my_reaction?: string | null;
          payload?: Record<string, unknown>;
        }>;
        attendance_events?: Array<{
          id: string;
          student_id: string;
          student_name: string;
          event_type: 'CHECK_IN' | 'CHECK_OUT';
          occurred_at: string;
          room_name?: string | null;
          staff_name?: string | null;
        }>;
        onboarding_events?: Array<{
          id: string;
          kind: 'STUDENT_ONBOARD' | 'PARENT_JOINED';
          student_id: string;
          student_name: string;
          title: string;
          detail: string;
          occurred_at: string;
        }>;
      }>('/family/feed', { roleOverride: 'PARENT' }),
    refetchInterval: tab === 'feed' ? 10000 : false,
    retry: false,
  });

  const threadsQuery = useQuery({
    queryKey: ['family-threads'],
    queryFn: () =>
      apiFetch<{
        threads: Array<{
          id: string;
          kind: 'ADMIN' | 'TEACHER' | 'STAFF' | 'CLASS';
          studentId?: string | null;
          student_name?: string | null;
          room_name?: string | null;
          messages?: Array<{ body: string; createdAt: string }>;
        }>;
      }>('/family/threads', { roleOverride: 'PARENT' }),
    refetchInterval: tab === 'chat' ? 20000 : false,
    retry: 2,
  });

  const schoolMenuQuery = useQuery({
    queryKey: ['family-school-menu'],
    queryFn: () =>
      apiFetch<{
        menus: Array<{
          id: string;
          day?: 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat';
          meal: string;
          items: string;
          allergen?: string;
        }>;
      }>('/family/menu', { roleOverride: 'PARENT' }),
    retry: 1,
  });

  const [schoolMenuDay, setSchoolMenuDay] = useState<'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat'>(() => {
    const wd = new Date().getDay(); // 0=Sun..6=Sat
    const keys: Array<'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat'> = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    return wd >= 1 && wd <= 6 ? keys[wd - 1] : 'Mon';
  });

  const classScheduleQuery = useQuery({
    queryKey: ['family-class-schedule'],
    queryFn: () =>
      apiFetch<{
        room_id: string | null;
        room_name: string | null;
        class_code?: string | null;
        schedules: Array<{
          id: string;
          day?: 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat';
          time: string;
          end_time?: string;
          block: string;
          room_id?: string | null;
          room: string;
        }>;
      }>('/family/schedule', { roleOverride: 'PARENT' }),
    retry: 1,
  });

  const [classScheduleDay, setClassScheduleDay] = useState<'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat'>(() => {
    const wd = new Date().getDay();
    const keys: Array<'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat'> = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    return wd >= 1 && wd <= 6 ? keys[wd - 1] : 'Mon';
  });

  const threadsList = threadsQuery.data?.threads ?? [];
  const threadMatchesChannel = (t: (typeof threadsList)[number]) =>
    activeChannel === 'ADMIN'
      ? t.kind === 'ADMIN'
      : activeChannel === 'CLASS'
        ? t.kind === 'CLASS'
        : t.kind === 'TEACHER' || t.kind === 'STAFF';
  const findChannelThread = (list: typeof threadsList) =>
    list.find(
      (t) =>
        (!primaryChild?.student_id || !t.studentId || t.studentId === primaryChild.student_id) &&
        threadMatchesChannel(t),
    ) ??
    list.find(threadMatchesChannel) ??
    null;

  const activeThread = findChannelThread(threadsList);

  const messagesQuery = useQuery({
    queryKey: ['family-thread-messages', activeThread?.id],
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
          my_reaction?: string | null;
          createdAt: string;
        }>;
      }>(`/family/threads/${activeThread!.id}/messages`, { roleOverride: 'PARENT' }),
    enabled: Boolean(activeThread?.id) && tab === 'chat',
    // Live updates arrive over the WebSocket; polling is only a safety net.
    refetchInterval: tab === 'chat' ? 15000 : false,
    retry: 2,
  });

  const [openReactionMsgId, setOpenReactionMsgId] = useState<string | null>(null);

  const [openFeedReactionId, setOpenFeedReactionId] = useState<string | null>(null);

  const WEEK_DAYS = [
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Friday',
    'Saturday',
    'Sunday',
  ] as const;
  type WeekDay = (typeof WEEK_DAYS)[number];
  type TiffinItem = { id: string; name: string; note?: string };
  const [tiffinPlan, setTiffinPlan] = useState<Record<WeekDay, TiffinItem[]>>({
    Monday: [],
    Tuesday: [],
    Wednesday: [],
    Thursday: [],
    Friday: [],
    Saturday: [],
    Sunday: [],
  });
  const [tiffinInputs, setTiffinInputs] = useState<Record<WeekDay, string>>({
    Monday: '',
    Tuesday: '',
    Wednesday: '',
    Thursday: '',
    Friday: '',
    Saturday: '',
    Sunday: '',
  });
  const [editingTiffin, setEditingTiffin] = useState<{
    day: WeekDay;
    id: string;
    name: string;
  } | null>(null);

  useEffect(() => {
    const key = `kindernest_tiffin_plan_${primaryChild?.student_id || 'default'}`;
    try {
      const raw = window.localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<Record<WeekDay, TiffinItem[]>>;
        setTiffinPlan({
          Monday: Array.isArray(parsed.Monday) ? parsed.Monday : [],
          Tuesday: Array.isArray(parsed.Tuesday) ? parsed.Tuesday : [],
          Wednesday: Array.isArray(parsed.Wednesday) ? parsed.Wednesday : [],
          Thursday: Array.isArray(parsed.Thursday) ? parsed.Thursday : [],
          Friday: Array.isArray(parsed.Friday) ? parsed.Friday : [],
          Saturday: Array.isArray(parsed.Saturday) ? parsed.Saturday : [],
          Sunday: Array.isArray(parsed.Sunday) ? parsed.Sunday : [],
        });
      }
    } catch {
      // Ignore malformed stored plan
    }
  }, [primaryChild?.student_id]);

  const toggleParentFeedReaction = async (
    feedItemId: string,
    emoji: string,
    currentReaction?: string | null,
  ) => {
    setOpenFeedReactionId(null);
    try {
      if (currentReaction === emoji) {
        await apiFetch(`/family/feed/${feedItemId}/reaction`, {
          method: 'DELETE',
          roleOverride: 'PARENT',
        });
      } else {
        await apiFetch(`/family/feed/${feedItemId}/reaction`, {
          method: 'PUT',
          roleOverride: 'PARENT',
          body: JSON.stringify({ emoji }),
        });
      }
      await feedQuery.refetch();
    } catch {
      // Ignore if offline or deleted
    }
  };

  const toggleParentReaction = async (
    messageId: string,
    emoji: string,
    currentReaction?: string | null,
  ) => {
    setOpenReactionMsgId(null);
    try {
      if (currentReaction === emoji) {
        await apiFetch(`/family/messages/${messageId}/reaction`, {
          method: 'DELETE',
          roleOverride: 'PARENT',
        });
      } else {
        await apiFetch(`/family/messages/${messageId}/reaction`, {
          method: 'PUT',
          roleOverride: 'PARENT',
          body: JSON.stringify({ emoji }),
        });
      }
      await messagesQuery.refetch();
    } catch {
      // Ignore if offline or message deleted
    }
  };

  const liveChatMessages = messagesQuery.data?.messages;
  const chatPeerReadAt = messagesQuery.data?.peer_read_at ?? null;
  const lastLiveChatMessageId = liveChatMessages?.[liveChatMessages.length - 1]?.id ?? null;

  const liveFeedCount = feedQuery.data?.items?.length ?? 0;
  const liveAttCount = feedQuery.data?.attendance_events?.length ?? 0;

  useEffect(() => {
    if (tab === 'feed' && feedFilter === 'ALL') {
      feedEndRef.current?.scrollIntoView?.({ behavior: 'auto', block: 'end' });
    }
  }, [tab, feedFilter, liveFeedCount, liveAttCount]);

  useEffect(() => {
    if (tab === 'chat') {
      chatMessagesEndRef.current?.scrollIntoView?.({ behavior: 'auto', block: 'end' });
    }
  }, [tab, activeChannel, activeThread?.id, liveChatMessages?.length, lastLiveChatMessageId]);

  const sendChatMessage = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed && !chatPhotoDraft) return;
    const body = chatPhotoDraft ? `[PHOTO:${chatPhotoDraft}]${trimmed ? `\n${trimmed}` : ''}` : trimmed;
    let targetThread = activeThread;
    if (!targetThread?.id) {
      const refetched = await threadsQuery.refetch();
      targetThread = findChannelThread(refetched.data?.threads ?? []);
    }
    if (!targetThread?.id) {
      notify('Chat thread is not ready yet. Please refresh and try again.');
      return;
    }
    const threadId = targetThread.id;
    const queryKey = ['family-thread-messages', threadId] as const;
    const clientMsgId = newClientMsgId();
    const photoDraft = chatPhotoDraft;
    // WhatsApp-style: bubble appears and the box clears immediately; the request runs behind it.
    setChatInput('');
    setChatPhotoDraft(null);
    addPendingMessage(queryClient, queryKey, clientMsgId, body, getSession().fullName ?? 'You');
    try {
      const sent = await apiFetch<{ id: string; createdAt: string; body: string }>(
        `/family/threads/${threadId}/messages`,
        {
          method: 'POST',
          roleOverride: 'PARENT',
          body: JSON.stringify({
            topic: activeChannel === 'ADMIN' ? 'Admin' : activeChannel === 'CLASS' ? 'Class' : 'Teacher',
            body,
            client_msg_id: clientMsgId,
          }),
        },
      );
      confirmPendingMessage(queryClient, queryKey, clientMsgId, sent);
      void queryClient.invalidateQueries({ queryKey: ['family-threads'] });
    } catch (err) {
      removePendingMessage(queryClient, queryKey, clientMsgId);
      setChatInput(trimmed);
      setChatPhotoDraft(photoDraft);
      notify(err instanceof Error ? err.message : 'Unable to send message.');
    }
  };

  useMarkThreadRead({
    readPath: activeThread?.id ? `/family/threads/${activeThread.id}/read` : null,
    lastMessageId: liveChatMessages?.[liveChatMessages.length - 1]?.id ?? null,
    enabled: tab === 'chat' && Boolean(activeThread?.id),
    roleOverride: 'PARENT',
  });

  const [pickupForm, setPickupForm] = useState({ full_name: '', relation: '', phone: '', is_one_time: false });
  const [newAllergen, setNewAllergen] = useState('');
  const [payProvider, setPayProvider] = useState<'razorpay' | 'stripe'>('razorpay');
  const [weaknessNote, setWeaknessNote] = useState('Needs gentle reassurance during nap transition and loud noises.');
  const [carePrefsNote, setCarePrefsNote] = useState('Loves building blocks, fruit bowls, and outdoor sand play.');
  const [editingFixedSection, setEditingFixedSection] = useState<null | 'weakness' | 'prefs'>(null);
  const [newParentNote, setNewParentNote] = useState('');
  const [parentNotes, setParentNotes] = useState<Array<{ id: string; text: string; author: string; time: string }>>([]);
  const [showFeeDistribution, setShowFeeDistribution] = useState(false);
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  const meQuery = useQuery({
    queryKey: ['family', 'me-school'],
    queryFn: () => apiFetch<{ organization_name?: string | null }>('/me'),
    staleTime: 600000,
  });
  const sess0 = { schoolName: meQuery.data?.organization_name ?? '', fullName: getSession().fullName };
  const [payMode, setPayMode] = useState<'FULL' | 'PARTIAL'>('FULL');
  const [partialAmount, setPartialAmount] = useState('0');
  const [payingRzp, setPayingRzp] = useState(false);

  const gatewayQuery = useQuery({
    queryKey: ['family-billing-gateway'],
    queryFn: () =>
      apiFetch<{ gateway: 'cashfree' | 'razorpay' | 'payu' | null }>('/family/billing/gateway', {
        roleOverride: 'PARENT',
      }),
    retry: false,
  });
  const activeGateway = gatewayQuery.data?.gateway ?? null;
  const gatewayLabel =
    activeGateway === 'cashfree'
      ? 'Cashfree'
      : activeGateway === 'razorpay'
        ? 'Razorpay'
        : activeGateway === 'payu'
          ? 'PayU'
          : 'school gateway';

  const invoicesQuery = useQuery({
    queryKey: ['family-billing-invoices'],
    queryFn: () =>
      apiFetch<{
        invoices: Array<{
          id: string;
          student_id: string;
          status: string;
          total_minor: number;
          paid_minor?: number;
          balance_minor?: number;
          currency: string;
          due_date: string;
          lines?: Array<{ id: string; description: string; amount_minor: number }>;
          payments?: Array<{ id: string; amount_minor: number; status: string; created_at: string; mode?: 'ONLINE' | 'OFFLINE'; method?: string }>;
        }>;
        fee_distribution?: Array<{
          id: string;
          title: string;
          category: string;
          frequency: string;
          amount: number;
        }>;
        room_name?: string | null;
      }>('/family/billing/invoices', { roleOverride: 'PARENT' }),
    refetchInterval: tab === 'billing' ? 10000 : false,
    retry: 2,
  });
  const [relationLabel, setRelationLabel] = useState<'Father' | 'Mother' | 'Guardian'>('Parent' as never);

  useEffect(() => {
    const rel = getSession().parentRelation;
    if (rel === 'FATHER') {
      setRelationLabel('Father');
    } else if (rel === 'MOTHER') {
      setRelationLabel('Mother');
    } else {
      setRelationLabel('Guardian');
    }
  }, []);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  // Back from PayU's hosted checkout: confirm the payment with the API (which asks PayU directly).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const txnid = params.get('payu_txn');
    if (!txnid) return;
    const status = params.get('payu_status');
    const invoiceId = params.get('payu_invoice');
    window.history.replaceState(null, '', window.location.pathname);
    setTab('billing');
    if (status !== 'success' || !invoiceId) {
      notify('Payment was not completed.');
      return;
    }
    void (async () => {
      try {
        await apiFetch(`/family/billing/invoices/${invoiceId}/payment/verify`, {
          method: 'POST',
          roleOverride: 'PARENT',
          body: JSON.stringify({ gateway: 'payu', txnid }),
        });
        await invoicesQuery.refetch();
        notify('Payment successful!');
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Could not confirm the payment.');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pickupsQuery = useQuery({
    queryKey: ['family-pickups', primaryChild?.student_id],
    queryFn: () =>
      apiFetch<{
        pickups: Array<{
          id: string;
          fullName: string;
          relation: string;
          phone?: string | null;
          email?: string | null;
          isOneTime: boolean;
          isPermanent?: boolean;
        }>;
      }>(`/family/students/${primaryChild!.student_id}/pickups`, { roleOverride: 'PARENT' }),
    enabled: Boolean(primaryChild?.student_id),
    retry: false,
  });

  const pickups = pickupsQuery.data?.pickups ?? [];

  const handleAddPickup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!primaryChild?.student_id) return;
    const payloadBase = {
      full_name: pickupForm.full_name.trim(),
      relation: pickupForm.relation.trim(),
      ...(pickupForm.phone.trim() ? { phone: pickupForm.phone.trim() } : {}),
    };
    try {
      if (pickupForm.is_one_time) {
        await apiFetch(`/family/students/${primaryChild.student_id}/pickups/one-time`, {
          method: 'POST',
          roleOverride: 'PARENT',
          body: JSON.stringify({
            ...payloadBase,
            valid_date: new Date().toISOString().slice(0, 10),
          }),
        });
      } else {
        await apiFetch(`/family/students/${primaryChild.student_id}/pickups`, {
          method: 'POST',
          roleOverride: 'PARENT',
          body: JSON.stringify(payloadBase),
        });
      }
      await pickupsQuery.refetch();
      setPickupForm({ full_name: '', relation: '', phone: '', is_one_time: false });
      setModal(null);
      setTab('pickups');
      notify('Pickup person added.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to add pickup person.');
    }
  };

  const handleRemovePickup = async (pickupId: string) => {
    if (!primaryChild?.student_id) return;
    try {
      await apiFetch(`/family/students/${primaryChild.student_id}/pickups/${pickupId}`, {
        method: 'DELETE',
        roleOverride: 'PARENT',
      });
      await pickupsQuery.refetch();
      notify('Pickup person removed.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to remove pickup person.');
    }
  };

  const handleSaveAllergy = (e: React.FormEvent) => {
    e.preventDefault();
    if (newAllergen.trim() && !allergens.includes(newAllergen.trim())) {
      setAllergens((prev) => [...prev, newAllergen.trim()]);
    }
    setNewAllergen('');
    setModal(null);
    notify('Allergies updated.');
  };

  const handlePayInvoice = (e: React.FormEvent) => {
    e.preventDefault();
    setModal(null);
    notify('Payment complete. Thank you!');
  };

  const navItems: Array<{ id: FamilyTab; label: string; icon: string }> = [
    { id: 'feed', label: 'Daily Feed', icon: 'dynamic_feed' },
    { id: 'media', label: 'Photos & Videos', icon: 'photo_library' },
    { id: 'billing', label: 'Fees & Payments', icon: 'account_balance_wallet' },
    { id: 'chat', label: 'Messages', icon: 'forum' },
    { id: 'safety', label: 'Parent Notes', icon: 'note_alt' },
    { id: 'pickups', label: 'Pickups', icon: 'shield_person' },
    { id: 'learning', label: 'Menu & Plan', icon: 'menu_book' },
  ];

  return (
    <NotebookShell
      portalName="Family Portal"
      roleBadge="Parent"
      playfulFont
      searchPlaceholder="Search updates..."
      searchValue={search}
      onSearchChange={setSearch}
      leftTitle="My Children"
      leftCollapsedItems={[
        ...navItems.map((item) => ({
          id: item.id,
          label: item.label,
          icon: item.icon,
          active: tab === item.id,
          onClick: () => setTab(item.id),
        })),
      ]}
      flush={tab === 'chat' || tab === 'feed'}
      leftRail={
        <div className="space-y-4">
          <div className="rounded-2xl bg-gemini-elevated p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-medium">{childFullName}</span>
              <span className="shrink-0 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                {childStatusLabel}
              </span>
            </div>
            <div className="mt-1 text-xs text-gemini-muted">
              {childRoomLabel} · {relationLabel}
            </div>
            <div className="mt-2">
              <AllergyBadge allergens={childAllergens} />
            </div>
          </div>

          <div className="space-y-1">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex min-h-[44px] w-full items-center gap-2.5 rounded-2xl px-3.5 text-left text-sm transition ${
                  tab === item.id
                    ? 'bg-gemini-pill text-gemini-pillText font-medium'
                    : 'hover:bg-gemini-hover'
                }`}
              >
                <Icon name={item.icon} size={18} />
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        </div>
      }
    >
      {toast && (
        <div
          role="status"
          className="fixed left-1/2 top-4 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center justify-between gap-3 rounded-2xl bg-emerald-600 px-4 py-3 text-sm font-medium text-white shadow-xl"
        >
          <span className="flex items-center gap-2">
            <Icon name="check_circle" size={18} filled />
            <span>{toast}</span>
          </span>
          <button type="button" onClick={() => setToast(null)} aria-label="Dismiss notification">
            <Icon name="close" size={16} />
          </button>
        </div>
      )}

      {tab === 'feed' && (() => {
        const liveItems = feedQuery.data?.items ?? [];
        const liveAttendance = feedQuery.data?.attendance_events ?? [];
        const liveOnboarding = feedQuery.data?.onboarding_events ?? [];

        type TimelineEntry = {
          id: string;
          category: 'IN_OUT' | 'PHOTOS' | 'ACTIVITIES';
          icon: string;
          iconBg: string;
          title: string;
          detail: string;
          teacher: string;
          audience: string;
          isAllClass: boolean;
          timeLabel: string;
          dateLabel: string;
          sortMs: number;
          photoUrl?: string | null;
          videoUrl?: string | null;
          pinnedUntil?: string | null;
          deletedByName?: string | null;
          editedAt?: string | null;
          eventType?: 'CHECK_IN' | 'CHECK_OUT';
          roomName?: string | null;
          staffName?: string | null;
          isMilestone?: boolean;
          myReaction?: string | null;
          isFeedItem?: boolean;
        };

        const formatTimeStr = (iso: string) => {
          const d = new Date(iso);
          return Number.isNaN(d.getTime())
            ? 'Today'
            : d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
        };

        const formatDateStr = (iso: string) => {
          const d = new Date(iso);
          if (Number.isNaN(d.getTime())) return '';
          return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
        };

        const iconForType = (t: string): { icon: string; bg: string } => {
          switch (t) {
            case 'PHOTO':
              return { icon: 'photo_camera', bg: 'bg-purple-500/15 text-purple-600 dark:text-purple-300' };
            case 'MEAL':
              return { icon: 'restaurant', bg: 'bg-amber-500/15 text-amber-600 dark:text-amber-300' };
            case 'NAP':
              return { icon: 'bedtime', bg: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300' };
            case 'POTTY':
              return { icon: 'water_drop', bg: 'bg-sky-500/15 text-sky-600 dark:text-sky-300' };
            case 'MEDS':
            case 'HEALTH':
              return { icon: 'medical_services', bg: 'bg-rose-500/15 text-rose-600 dark:text-rose-300' };
            default:
              return { icon: 'stars', bg: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300' };
          }
        };

        const entries: TimelineEntry[] = [
          ...liveOnboarding.map((ob) => ({
            id: ob.id,
            category: 'ACTIVITIES' as const,
            icon: ob.kind === 'STUDENT_ONBOARD' ? 'celebration' : 'waving_hand',
            iconBg: 'bg-purple-500/15 text-purple-600 dark:text-purple-300',
            title: ob.title,
            detail: ob.detail || ob.title,
            teacher: '',
            audience: `For ${ob.student_name}`,
            isAllClass: false,
            timeLabel: formatTimeStr(ob.occurred_at),
            dateLabel: formatDateStr(ob.occurred_at),
            sortMs: new Date(ob.occurred_at).getTime() || 0,
            photoUrl: null,
            isMilestone: true,
          })),
          ...liveAttendance.map((ev) => ({
            id: `att-${ev.id}`,
            category: 'IN_OUT' as const,
            icon: ev.event_type === 'CHECK_IN' ? 'login' : 'logout',
            iconBg:
              ev.event_type === 'CHECK_IN'
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                : 'bg-amber-500/15 text-amber-600 dark:text-amber-300',
            title: ev.student_name,
            detail: [ev.room_name, ev.staff_name ? `by ${ev.staff_name}` : null].filter(Boolean).join(' · '),
            teacher: ev.staff_name ?? '',
            audience: `For ${ev.student_name}`,
            isAllClass: false,
            timeLabel: formatTimeStr(ev.occurred_at),
            dateLabel: formatDateStr(ev.occurred_at),
            sortMs: new Date(ev.occurred_at).getTime() || 0,
            photoUrl: null,
            eventType: ev.event_type,
            roomName: ev.room_name ?? null,
            staffName: ev.staff_name ?? null,
          })),
          ...liveItems.map((item) => {
            const payload = item.payload ?? {};
            const meta = iconForType(item.type);
            const isPhoto = item.type === 'PHOTO' || Boolean(item.photo_url);
            const title =
              typeof payload.title === 'string' && payload.title.trim()
                ? payload.title
                : item.type === 'PHOTO'
                  ? 'Classroom Photo Shared'
                  : `${item.type.charAt(0)}${item.type.slice(1).toLowerCase()} Update`;
            const detail =
              typeof payload.notes === 'string' && payload.notes.trim()
                ? payload.notes
                : 'Logged by class teacher';
            const audience = item.audience_label || 'For Your Child';
            const deletedByName =
              typeof payload.deleted_by_name === 'string' ? payload.deleted_by_name : null;
            return {
              id: item.id,
              category: isPhoto ? ('PHOTOS' as const) : ('ACTIVITIES' as const),
              icon: meta.icon,
              iconBg: meta.bg,
              title,
              detail,
              teacher: item.author_name || 'Class Teacher',
              audience,
              isAllClass: audience.startsWith('All Class'),
              timeLabel: formatTimeStr(item.createdAt),
              dateLabel: formatDateStr(item.createdAt),
              sortMs: new Date(item.createdAt).getTime() || 0,
              photoUrl: deletedByName ? null : (item.photo_url ?? null),
              videoUrl: deletedByName ? null : (item.video_url ?? null),
              pinnedUntil: typeof payload.pinned_until === 'string' ? payload.pinned_until : null,
              deletedByName,
              editedAt: typeof payload.edited_at === 'string' ? payload.edited_at : null,
              myReaction: item.my_reaction ?? null,
              isFeedItem: true,
            };
          }),
        ].sort((a, b) => a.sortMs - b.sortMs);

        const fallbackEntries: TimelineEntry[] = feedQuery.isLoading ? [] : entries;

        const filteredEntries = fallbackEntries
          .filter((e) => {
            const matchesFilter = feedFilter === 'ALL' || e.category === feedFilter;
            const q = search.trim().toLowerCase();
            const matchesSearch =
              !q ||
              e.title.toLowerCase().includes(q) ||
              e.detail.toLowerCase().includes(q) ||
              e.teacher.toLowerCase().includes(q) ||
              e.audience.toLowerCase().includes(q);
            return matchesFilter && matchesSearch;
          })
          .sort((a, b) => a.sortMs - b.sortMs);

        const recentAtt = liveAttendance[0];
        const latestAttendance =
          recentAtt && Date.now() - new Date(recentAtt.occurred_at).getTime() < 24 * 60 * 60 * 1000
            ? recentAtt
            : undefined;

        return (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* Fixed Top Header: Class Interaction & Today's In/Out Status (same layout as Teacher) */}
          <div className="hero-banner-gradient flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-gemini-border px-5 py-3.5">
            <h1 className="google-sans-flex text-xl font-bold text-gemini-text">
              Class Interaction &amp; Timeline
            </h1>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-gemini-border bg-gemini-elevated px-3.5 py-2 text-xs font-semibold text-gemini-text shadow-[var(--card-shadow)]">
                {(() => {
                  const statusType =
                    latestAttendance?.event_type ??
                    (primaryChild?.status === 'CHECK_IN' || primaryChild?.status === 'TRANSFER_IN'
                      ? 'CHECK_IN'
                      : primaryChild?.status === 'CHECK_OUT'
                        ? 'CHECK_OUT'
                        : null);
                  const statusTime = latestAttendance?.occurred_at ?? primaryChild?.since ?? null;
                  const dotClass =
                    statusType === 'CHECK_IN'
                      ? 'bg-emerald-500'
                      : statusType === 'CHECK_OUT'
                        ? 'bg-amber-500'
                        : 'bg-slate-400';
                  const statusText =
                    statusType === 'CHECK_IN'
                      ? `Checked In${statusTime ? ` · ${formatTimeStr(statusTime)}` : ''}`
                      : statusType === 'CHECK_OUT'
                        ? `Checked Out${statusTime ? ` · ${formatTimeStr(statusTime)}` : ''}`
                        : statusQuery.isLoading || feedQuery.isLoading
                          ? 'Checking status...'
                          : 'Not Checked In';
                  return (
                    <>
                      <span className={`h-2.5 w-2.5 rounded-full ${dotClass}`} />
                      <span>{statusText}</span>
                    </>
                  );
                })()}
              </span>
              <button
                type="button"
                onClick={() => setTab('chat')}
                className="bg-gemini-pill inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:opacity-95"
              >
                <Icon name="forum" size={15} />
                <span>Message Teacher</span>
              </button>
            </div>
          </div>

          {/* Fixed Filter Pill Bar */}
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-gemini-border bg-gemini-elevated px-5 py-2.5">
            {(
              [
                { id: 'ALL', label: 'All Updates', icon: 'timeline' },
                { id: 'PHOTOS', label: 'Photos', icon: 'photo_camera' },
                { id: 'VIDEOS', label: 'Videos', icon: 'videocam' },
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setFeedFilter(pill.id)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                  feedFilter === pill.id
                    ? 'bg-gemini-pill text-white shadow-sm'
                    : 'border border-gemini-border bg-gemini-surface text-gemini-muted hover:bg-gemini-hover hover:text-gemini-text'
                }`}
              >
                <Icon name={pill.icon} size={15} />
                <span>{pill.label}</span>
              </button>
            ))}
          </div>

          {/* Pinned Message Banner (from Teacher) */}
          {feedFilter === 'ALL' && (() => {
            const nowMs = Date.now();
            const pinnedEntry = entries.find(
              (e) => !e.deletedByName && e.pinnedUntil && new Date(e.pinnedUntil).getTime() > nowMs,
            );
            if (!pinnedEntry) return null;
            return (
              <div className="flex shrink-0 items-center gap-2.5 border-b border-gemini-border bg-gemini-surfaceAlt px-5 py-2 text-xs">
                <Icon name="keep" size={16} className="shrink-0 text-gemini-primary" />
                <div className="min-w-0 flex-1 truncate">
                  <span className="font-semibold text-gemini-text">Pinned by {pinnedEntry.teacher}: </span>
                  <span className="text-gemini-muted">{pinnedEntry.detail || pinnedEntry.title}</span>
                </div>
              </div>
            );
          })()}

          <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {feedFilter === 'PHOTOS' || feedFilter === 'VIDEOS' ? (
            <MediaMasonryGallery
              items={entries
                .filter((item) => Boolean(item.photoUrl || item.videoUrl))
                .map((item): MediaGalleryItem => ({
                  id: item.id,
                  photoUrl: item.photoUrl ?? null,
                  videoUrl: item.videoUrl ?? null,
                  caption: item.detail || item.title,
                  author: item.teacher || 'Class Teacher',
                  audience: item.audience,
                  dateLabel: item.dateLabel,
                }))}
              forcedFilter={feedFilter}
              hideHeader
              searchQuery={search}
            />
          ) : filteredEntries.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-gemini-border bg-gemini-elevated px-6 py-12 text-center">
              <Icon name="forum" size={32} className="mb-2 text-gemini-muted" />
              <p className="text-sm font-medium text-gemini-text">No updates yet</p>
              <p className="mt-1 text-xs text-gemini-muted">
                Classroom messages and updates will appear here.
              </p>
            </div>
          ) : (
          <div className="space-y-2.5">
            {filteredEntries.map((item, idx) => {
              const showDateHeader = idx === 0 || filteredEntries[idx - 1].dateLabel !== item.dateLabel;
              return (
              <React.Fragment key={item.id}>
                {showDateHeader && item.dateLabel && (
                  <div className="flex justify-center py-1">
                    <span className="rounded-full border border-gemini-border bg-gemini-surface px-3 py-0.5 font-mono text-[11px] font-medium text-gemini-muted">
                      {item.dateLabel}
                    </span>
                  </div>
                )}

                {item.category === 'IN_OUT' ? (
                  <div className="flex justify-center py-0.5">
                    <span className="rounded-full bg-gemini-surface px-3.5 py-1 text-[11px] font-medium text-gemini-muted">
                      {item.title} · {item.eventType === 'CHECK_IN' ? 'In' : 'Out'} · <span className="font-mono">{item.timeLabel}</span>
                    </span>
                  </div>
                ) : item.isMilestone ? (
                  <div className="flex justify-center py-0.5">
                    <span className="rounded-full bg-gemini-surface px-3.5 py-1 text-[11px] font-medium text-gemini-muted">
                      {item.title} · <span className="font-mono">{item.timeLabel}</span>
                    </span>
                  </div>
                ) : (
                  <div className="flex flex-col items-start">
                    <div className="max-w-[88%] rounded-2xl rounded-tl-sm border border-gemini-border bg-gemini-elevated px-3.5 py-2.5 shadow-sm sm:max-w-[75%]">
                      {item.deletedByName ? (
                        <div className="flex items-center gap-1.5 text-xs italic text-gemini-muted">
                          <Icon name="block" size={14} />
                          <span>Message deleted by {item.deletedByName}</span>
                        </div>
                      ) : (
                      <>
                      <div className="mb-1 text-[11px] font-semibold text-gemini-primary">
                        {item.teacher || 'Class Teacher'}
                      </div>

                      {item.photoUrl && (
                        <button
                          type="button"
                          onClick={() => setLightboxPhoto(item.photoUrl!)}
                          className="mb-1.5 mt-1 inline-block max-w-[240px] overflow-hidden rounded-xl border border-gemini-border bg-gemini-surfaceAlt text-left transition hover:opacity-95"
                        >
                          <img
                            loading="lazy"
                            src={item.photoUrl}
                            alt={item.title}
                            className="max-h-56 w-auto object-contain"
                          />
                        </button>
                      )}
                      {item.videoUrl && (
                        <div className="mb-1.5 mt-1 inline-block max-w-[260px] overflow-hidden rounded-xl border border-gemini-border bg-gemini-surfaceAlt">
                          <video
                            src={item.videoUrl}
                            controls
                            className="max-h-56 w-full"
                          />
                        </div>
                      )}
                      <div className="flex flex-wrap items-end gap-x-2.5 gap-y-0.5">
                        {item.detail && (
                          <span className="text-sm leading-snug text-gemini-text">{item.detail}</span>
                        )}
                        <span className="ml-auto flex shrink-0 items-center gap-1 self-end pb-[1px] font-mono text-[10px] leading-none text-gemini-muted">
                          {item.editedAt && !item.deletedByName && (
                            <span className="italic">edited</span>
                          )}
                          <span>{item.timeLabel}</span>
                        </span>
                      </div>
                      </>
                      )}
                    </div>
                    {item.isFeedItem && !item.deletedByName && (
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        {item.myReaction && (
                          <button
                            type="button"
                            onClick={() =>
                              void toggleParentFeedReaction(
                                item.id,
                                item.myReaction!,
                                item.myReaction,
                              )
                            }
                            title="Remove reaction"
                            aria-label={`Remove ${item.myReaction} reaction`}
                            className="inline-flex items-center gap-1 rounded-full border border-gemini-border bg-gemini-surface px-2 py-0.5 text-xs transition hover:bg-gemini-hover"
                          >
                            <span>{item.myReaction}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setOpenFeedReactionId((prev) => (prev === item.id ? null : item.id))
                          }
                          title="React"
                          aria-label="React to feed update"
                          className="inline-flex h-6 w-6 items-center justify-center rounded-full text-gemini-muted transition hover:bg-gemini-surface hover:text-gemini-text"
                        >
                          <Icon name="add_reaction" size={14} />
                        </button>
                        {openFeedReactionId === item.id && (
                          <div className="inline-flex items-center gap-1 rounded-full border border-gemini-border bg-gemini-elevated px-2 py-0.5 shadow-sm">
                            {['❤️', '👍', '😊', '🎉', '🙏'].map((emoji) => (
                              <button
                                key={emoji}
                                type="button"
                                onClick={() =>
                                  void toggleParentFeedReaction(
                                    item.id,
                                    emoji,
                                    item.myReaction,
                                  )
                                }
                                className={`rounded-full px-1 py-0.5 text-sm transition hover:scale-110 ${
                                  item.myReaction === emoji ? 'bg-gemini-surface' : ''
                                }`}
                              >
                                {emoji}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </React.Fragment>
              );
            })}
            <div ref={feedEndRef} />
          </div>
          )}
          </div>
        </div>
        );
      })()}

      {tab === 'media' && (() => {
        const rawItems = feedQuery.data?.items ?? [];
        const galleryItems: MediaGalleryItem[] = rawItems
          .filter((item) => Boolean(item.photo_url || item.video_url))
          .map((item) => {
            const payload = item.payload ?? {};
            const caption =
              typeof payload.notes === 'string' && payload.notes.trim()
                ? payload.notes
                : typeof payload.title === 'string' && payload.title.trim()
                  ? payload.title
                  : item.video_url
                    ? 'Classroom Video'
                    : 'Classroom Photo';
            const d = new Date(item.createdAt);
            const dateLabel = Number.isNaN(d.getTime())
              ? ''
              : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
            return {
              id: item.id,
              photoUrl: item.photo_url ?? null,
              videoUrl: item.video_url ?? null,
              caption,
              author: item.author_name || 'Class Teacher',
              audience: item.audience_label || undefined,
              dateLabel,
            };
          });

        return (
          <MediaMasonryGallery
            items={galleryItems}
            title="Photos & Videos"
            subtitle="Classroom moments shared for your child and class."
            searchQuery={search}
          />
        );
      })()}

      {tab === 'billing' && (() => {
        const feeDistribution = invoicesQuery.data?.fee_distribution ?? [];
        const liveInvoices = invoicesQuery.data?.invoices ?? [];
        const openInvoices = liveInvoices.filter(
          (i) => i.status !== 'PAID' && (i.balance_minor ?? i.total_minor) > 0,
        );
        const balanceDue = openInvoices.reduce(
          (acc, i) => acc + Math.round((i.balance_minor ?? i.total_minor) / 100),
          0,
        );
        const totalPaid = liveInvoices.reduce(
          (acc, i) => acc + Math.round((i.paid_minor ?? (i.status === 'PAID' ? i.total_minor : 0)) / 100),
          0,
        );
        const paymentHistory = liveInvoices
          .flatMap((inv) =>
            (inv.payments ?? [])
              .filter((p) => p.status === 'SETTLED')
              .map((p) => ({
                id: p.id.slice(0, 12).toUpperCase(),
                date: p.created_at.slice(0, 10),
                createdAt: p.created_at,
                title: invoicesQuery.data?.room_name || childRoomLabel,
                mode: (p.mode ?? 'ONLINE') as 'ONLINE' | 'OFFLINE',
                modeMethod: p.method ?? 'ONLINE',
                method: p.mode === 'OFFLINE' ? 'Offline' : 'Online',
                type: inv.status === 'PAID' ? ('Full' as const) : ('Partial' as const),
                amount: Math.round(p.amount_minor / 100),
                status: 'Paid' as const,
              })),
          )
          .sort((a, b) => b.date.localeCompare(a.date));

        const nextDueDate = openInvoices[0]?.due_date ?? 'All cleared';
        const minPartial = Math.min(100, balanceDue);
        const rawPartial = Number(partialAmount) || 0;
        const amountToPay =
          payMode === 'FULL'
            ? balanceDue
            : Math.min(Math.max(rawPartial, 0), balanceDue);
        const isPartialInvalid =
          payMode === 'PARTIAL' && (rawPartial < minPartial || rawPartial > balanceDue);

        const payInvoiceWithRazorpay = async (
          invoiceId: string,
          amountMinor: number,
          description: string,
        ) => {
          setPayingRzp(true);
          try {
            const order = await apiFetch<{
              gateway: 'cashfree' | 'razorpay' | 'payu';
              mode?: 'sandbox' | 'production';
              order_id: string;
              payment_session_id?: string;
              amount_minor: number;
              currency: string;
              key_id?: string;
              action_url?: string;
              fields?: Record<string, string>;
            }>(`/family/billing/invoices/${invoiceId}/payment/order`, {
              method: 'POST',
              roleOverride: 'PARENT',
              body: JSON.stringify({
                amount_minor: amountMinor,
                ...(activeGateway === 'payu' ? { return_url: payuReturnUrl() } : {}),
              }),
            });

            if (order.gateway === 'payu') {
              // Leaves the page for PayU; we confirm the payment when PayU sends the parent back.
              submitPayuForm(order.action_url!, order.fields!);
              return;
            } else if (order.gateway === 'cashfree') {
              await openCashfreeCheckout({
                paymentSessionId: order.payment_session_id!,
                mode: order.mode ?? 'sandbox',
              });
              await apiFetch(`/family/billing/invoices/${invoiceId}/payment/verify`, {
                method: 'POST',
                roleOverride: 'PARENT',
                body: JSON.stringify({
                  gateway: 'cashfree',
                  order_id: order.order_id,
                  amount_minor: order.amount_minor,
                }),
              });
            } else {
              const sess = getSession();
              const rzpRes = await openRazorpayCheckout({
                keyId: order.key_id!,
                orderId: order.order_id,
                amountMinor: order.amount_minor,
                currency: order.currency,
                title: 'Kindernest',
                description,
                prefillName: sess.fullName ?? undefined,
              });

              await apiFetch(`/family/billing/invoices/${invoiceId}/payment/verify`, {
                method: 'POST',
                roleOverride: 'PARENT',
                body: JSON.stringify({
                  gateway: 'razorpay',
                  razorpay_order_id: rzpRes.razorpay_order_id,
                  razorpay_payment_id: rzpRes.razorpay_payment_id,
                  razorpay_signature: rzpRes.razorpay_signature,
                  amount_minor: order.amount_minor,
                }),
              });
            }

            await invoicesQuery.refetch();
            notify(`Payment of ₹${(order.amount_minor / 100).toLocaleString('en-IN')} successful!`);
          } catch (err) {
            notify(err instanceof Error ? err.message : 'Payment failed.');
          } finally {
            setPayingRzp(false);
          }
        };

        const handleSubmitFeePayment = (e: React.FormEvent) => {
          e.preventDefault();
          const targetInv = openInvoices[0];
          if (!targetInv || balanceDue <= 0 || amountToPay <= 0 || isPartialInvalid) return;
          const targetBalanceMinor = targetInv.balance_minor ?? targetInv.total_minor;
          const payMinor =
            payMode === 'FULL'
              ? targetBalanceMinor
              : Math.min(Math.round(amountToPay * 100), targetBalanceMinor);
          void payInvoiceWithRazorpay(
            targetInv.id,
            payMinor,
            targetInv.lines?.[0]?.description || `Fee Payment (${childFullName})`,
          );
        };

        return (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="google-sans-flex text-2xl font-normal">Fees &amp; Payments</h1>
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowFeeDistribution((v) => !v)}
                className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-xs font-semibold transition ${
                  showFeeDistribution
                    ? 'border-gemini-primary bg-gemini-pill text-white'
                    : 'border-gemini-border bg-gemini-surface text-gemini-text hover:bg-gemini-hover'
                }`}
              >
                <Icon name="pie_chart" size={16} />
                <span>Fee Distribution</span>
                <Icon name={showFeeDistribution ? 'expand_less' : 'expand_more'} size={16} />
              </button>

              {showFeeDistribution && (
                <>
                  <div
                    className="fixed inset-0 z-20"
                    onClick={() => setShowFeeDistribution(false)}
                  />
                  <div className="absolute right-0 z-30 mt-2 w-80 rounded-3xl border border-gemini-border bg-gemini-elevated p-4 shadow-xl sm:w-96">
                    <div className="mb-3 flex items-center justify-between border-b border-gemini-border pb-2.5">
                      <div>
                        <h2 className="text-sm font-bold text-gemini-text">Fee Distribution</h2>
                        <p className="text-[11px] text-gemini-muted">
                          {invoicesQuery.data?.room_name || childRoomLabel} · Monthly
                        </p>
                      </div>
                      <span className="font-mono text-sm font-bold text-gemini-primary">
                        ₹{feeDistribution.reduce((s, i) => s + i.amount, 0).toLocaleString('en-IN')}
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {feeDistribution.map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center justify-between rounded-2xl px-3 py-2 text-xs transition hover:bg-gemini-hover"
                        >
                          <div className="flex items-center gap-2">
                            <span
                              className={`rounded-full px-2 py-0.5 text-[9px] font-bold ${
                                item.category === 'SUBJECT'
                                  ? 'bg-blue-500/15 text-blue-700 dark:text-blue-300'
                                  : item.category === 'ACTIVITY'
                                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                    : 'bg-purple-500/15 text-purple-700 dark:text-purple-300'
                              }`}
                            >
                              {item.category}
                            </span>
                            <span className="font-medium text-gemini-text">{item.title}</span>
                          </div>
                          <span className="font-mono font-semibold text-gemini-text">
                            ₹{item.amount.toLocaleString('en-IN')}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Summary Cards */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="stat-card-gradient-amber rounded-3xl border border-gemini-border p-5">
              <div className="text-xs font-semibold text-gemini-muted">Balance Due</div>
              <div className="mt-1.5 font-mono text-2xl font-bold text-gemini-text">
                ₹{balanceDue.toLocaleString('en-IN')}
              </div>
              <div className="mt-1 text-[11px] text-gemini-muted">Due: {nextDueDate}</div>
            </div>
            <div className="stat-card-gradient-green rounded-3xl border border-gemini-border p-5">
              <div className="text-xs font-semibold text-gemini-muted">Total Paid</div>
              <div className="mt-1.5 font-mono text-2xl font-bold text-gemini-text">
                ₹{totalPaid.toLocaleString('en-IN')}
              </div>
              <div className="mt-1 text-[11px] text-gemini-muted">{paymentHistory.length} receipts</div>
            </div>
          </div>

          {/* Pay Fees (Full or Partial) */}
          <form
            onSubmit={handleSubmitFeePayment}
            className="rounded-3xl border border-gemini-border bg-gemini-elevated p-5 shadow-sm"
          >
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-gemini-text">Make a Payment</h2>
              <div className="flex gap-1 rounded-full bg-gemini-surface p-1">
                <button
                  type="button"
                  onClick={() => setPayMode('FULL')}
                  className={`rounded-full px-3.5 py-1 text-xs font-semibold transition ${
                    payMode === 'FULL'
                      ? 'bg-gemini-pill text-white'
                      : 'text-gemini-muted hover:text-gemini-text'
                  }`}
                >
                  Full Amount
                </button>
                <button
                  type="button"
                  onClick={() => setPayMode('PARTIAL')}
                  className={`rounded-full px-3.5 py-1 text-xs font-semibold transition ${
                    payMode === 'PARTIAL'
                      ? 'bg-gemini-pill text-white'
                      : 'text-gemini-muted hover:text-gemini-text'
                  }`}
                >
                  Partial Payment
                </button>
              </div>
            </div>

            {balanceDue <= 0 ? (
              <div className="rounded-2xl bg-emerald-500/10 px-4 py-3 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                All dues are cleared! No pending balance.
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-gemini-muted">
                    Amount to Pay (₹){payMode === 'PARTIAL' ? ` · Min ₹${minPartial}` : ''}
                  </label>
                  {payMode === 'FULL' ? (
                    <div className="rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 font-mono text-sm font-semibold text-gemini-text">
                      ₹{balanceDue.toLocaleString('en-IN')}
                    </div>
                  ) : (
                    <>
                      <input
                        type="number"
                        min={minPartial}
                        max={balanceDue}
                        required
                        value={partialAmount}
                        onChange={(e) => setPartialAmount(e.target.value)}
                        placeholder={`Min ₹${minPartial}`}
                        className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 font-mono text-sm text-gemini-text focus:border-gemini-primary focus:outline-none"
                      />
                      {isPartialInvalid && (
                        <p className="mt-1 text-[11px] font-medium text-allergy">
                          Enter an amount between ₹{minPartial.toLocaleString('en-IN')} and ₹{balanceDue.toLocaleString('en-IN')}.
                        </p>
                      )}
                    </>
                  )}
                </div>

                <div className="flex items-end">
                  <button
                    type="submit"
                    disabled={payingRzp || amountToPay <= 0 || isPartialInvalid}
                    className="bg-gemini-pill min-h-[42px] w-full rounded-full px-5 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
                  >
                    {payingRzp ? `Opening ${gatewayLabel}...` : `Pay ₹${amountToPay.toLocaleString('en-IN')} with ${gatewayLabel}`}
                  </button>
                </div>
              </div>
            )}
          </form>

          {receipt && <ReceiptPreview data={receipt} onClose={() => setReceipt(null)} />}
          {/* Payment History */}
          <div className="rounded-3xl border border-gemini-border bg-gemini-elevated p-5 shadow-sm">
            <h2 className="mb-3 text-sm font-bold text-gemini-text">Payment History</h2>
            <div className="space-y-2.5">
              {paymentHistory.map((p) => (
                <div
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-gemini-surface px-4 py-3 text-sm"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-gemini-text">{p.title}</span>
                      <span className="rounded-full bg-gemini-elevated px-2 py-0.5 text-[10px] font-semibold text-gemini-muted">
                        {p.type}
                      </span>
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-gemini-muted">
                      {p.id} · {p.date} · {p.method}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono font-bold text-gemini-text">
                      ₹{p.amount.toLocaleString('en-IN')}
                    </span>
                    <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                      {p.status}
                    </span>
                    <button
                      type="button"
                      title="Download receipt"
                      aria-label="Download receipt"
                      onClick={() =>
                        setReceipt({
                          school: sess0.schoolName || 'Play School',
                          className: invoicesQuery.data?.room_name || childRoomLabel,
                          student: childFullName,
                          parent: sess0.fullName ?? '',
                          amountRupees: p.amount,
                          paidAt: p.createdAt,
                          mode: p.mode,
                          method: p.modeMethod,
                          receiptNo: `R-${p.id.replace(/-/g, '').slice(0, 8)}`,
                        })
                      }
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-gemini-elevated text-gemini-primary hover:bg-gemini-hover"
                    >
                      <Icon name="download" size={18} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
        );
      })()}

      {tab === 'chat' && (() => {
        const liveMessages = messagesQuery.data?.messages;
        const displayedMessages = liveMessages ?? chatMessages;
        const adminThread = threadsList.find((t) => t.kind === 'ADMIN');
        const teacherThread = threadsList.find((t) => t.kind === 'TEACHER' || t.kind === 'STAFF');
        const classThread = threadsList.find((t) => t.kind === 'CLASS');
        const formatTime = (iso?: string) => {
          if (!iso) return 'Just now';
          const d = new Date(iso);
          return Number.isNaN(d.getTime())
            ? 'Just now'
            : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        };

        return (
        <div className="flex h-full min-h-[500px] flex-1 flex-col overflow-hidden bg-gemini-elevated sm:flex-row">
          {/* Left WhatsApp-style Conversation List */}
          <div className="flex w-full shrink-0 flex-col border-b border-gemini-border bg-gemini-surfaceAlt sm:w-72 sm:border-b-0 sm:border-r">
            <div className="flex h-16 shrink-0 items-center border-b border-gemini-border px-4">
              <h1 className="google-sans-flex text-lg font-bold text-gemini-text">Chats</h1>
            </div>

            <div className="flex-1 space-y-1 overflow-y-auto p-2">
              <button
                type="button"
                onClick={() => setActiveChannel('ADMIN')}
                className={`flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left transition ${
                  activeChannel === 'ADMIN'
                    ? 'bg-gemini-pill text-gemini-pillText shadow-sm'
                    : 'hover:bg-gemini-hover text-gemini-text'
                }`}
              >
                <div
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
                    activeChannel === 'ADMIN'
                      ? 'bg-white/20 text-white'
                      : 'bg-purple-500/15 text-purple-600 dark:text-purple-300'
                  }`}
                >
                  <Icon name="admin_panel_settings" size={20} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between">
                    <span className="truncate text-sm font-semibold">School Admin</span>
                  </div>
                  <p
                    className={`truncate text-xs ${
                      activeChannel === 'ADMIN' ? 'text-white/80' : 'text-gemini-muted'
                    }`}
                  >
                    {adminThread?.messages?.[0]?.body
                      ? adminThread.messages[0].body.startsWith('[PHOTO:')
                        ? '📷 Photo'
                        : adminThread.messages[0].body
                      : 'Office & fee support'}
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setActiveChannel('TEACHER_STAFF')}
                className={`flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left transition ${
                  activeChannel === 'TEACHER_STAFF'
                    ? 'bg-gemini-pill text-gemini-pillText shadow-sm'
                    : 'hover:bg-gemini-hover text-gemini-text'
                }`}
              >
                <div
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
                    activeChannel === 'TEACHER_STAFF'
                      ? 'bg-white/20 text-white'
                      : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                  }`}
                >
                  <Icon name="school" size={20} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between">
                    <span className="truncate text-sm font-semibold">Class Teacher</span>
                  </div>
                  <p
                    className={`truncate text-xs ${
                      activeChannel === 'TEACHER_STAFF' ? 'text-white/80' : 'text-gemini-muted'
                    }`}
                  >
                    {teacherThread?.messages?.[0]?.body
                      ? teacherThread.messages[0].body.startsWith('[PHOTO:')
                        ? '📷 Photo'
                        : teacherThread.messages[0].body
                      : 'Classroom updates & care'}
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setActiveChannel('CLASS')}
                className={`flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left transition ${
                  activeChannel === 'CLASS'
                    ? 'bg-gemini-pill text-gemini-pillText shadow-sm'
                    : 'hover:bg-gemini-hover text-gemini-text'
                }`}
              >
                <div
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
                    activeChannel === 'CLASS'
                      ? 'bg-white/20 text-white'
                      : 'bg-sky-500/15 text-sky-600 dark:text-sky-300'
                  }`}
                >
                  <Icon name="groups" size={20} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between">
                    <span className="truncate text-sm font-semibold">
                      {classThread?.room_name ? `${classThread.room_name} · Class Group` : 'Class Group'}
                    </span>
                  </div>
                  <p
                    className={`truncate text-xs ${
                      activeChannel === 'CLASS' ? 'text-white/80' : 'text-gemini-muted'
                    }`}
                  >
                    {classThread?.messages?.[0]?.body
                      ? classThread.messages[0].body.startsWith('[PHOTO:')
                        ? '📷 Photo'
                        : classThread.messages[0].body
                      : 'All parents, teachers & admin'}
                  </p>
                </div>
              </button>
            </div>
          </div>

          {/* Right Active WhatsApp-style Chat Pane */}
          <div className="flex min-h-0 flex-1 flex-col bg-gemini-bg">
            {/* Chat Header */}
            <div className="flex h-16 shrink-0 items-center justify-between border-b border-gemini-border bg-gemini-elevated px-5">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-gemini-surface text-gemini-primary">
                  <Icon
                    name={
                      activeChannel === 'ADMIN'
                        ? 'admin_panel_settings'
                        : activeChannel === 'CLASS'
                          ? 'groups'
                          : 'school'
                    }
                    size={20}
                  />
                </div>
                <div>
                  <div className="text-sm font-bold text-gemini-text">
                    {activeChannel === 'ADMIN'
                      ? 'School Admin'
                      : activeChannel === 'CLASS'
                        ? 'Class Group'
                        : 'Class Teacher'}
                    {activeChannel === 'CLASS'
                      ? activeThread?.room_name
                        ? ` · ${activeThread.room_name}`
                        : ''
                      : activeThread?.student_name
                        ? ` · ${activeThread.student_name}`
                        : ''}
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px] text-emerald-600 dark:text-emerald-400">
                    <span className="h-2 w-2 rounded-full bg-emerald-500" />
                    <span>
                      {activeChannel === 'ADMIN'
                        ? 'Private · Parents & Admin'
                        : activeChannel === 'CLASS'
                          ? 'Admin, Teachers & all parents of this class'
                          : 'Parents & Teacher · Admin can see this chat'}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Messages Area */}
            <div className="flex-1 space-y-2.5 overflow-y-auto bg-gemini-surface/40 p-4">
              {displayedMessages.length === 0 ? (
                <div className="flex h-full items-center justify-center">
                  <div className="rounded-2xl border border-gemini-border bg-gemini-elevated px-4 py-2 text-xs text-gemini-muted">
                    No messages yet. Say hello!
                  </div>
                </div>
              ) : (
                displayedMessages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex flex-col ${m.is_mine ? 'items-end' : 'items-start'}`}
                  >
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
                        let photoUrl: string | null = null;
                        let textBody = m.body;
                        if (m.body.startsWith('[PHOTO:')) {
                          const endIdx = m.body.indexOf(']');
                          if (endIdx > 7) {
                            photoUrl = m.body.slice(7, endIdx);
                            textBody = m.body.slice(endIdx + 1).trim();
                          }
                        }
                        return (
                          <>
                            {photoUrl && (
                              <img
                                src={photoUrl}
                                alt="Shared photo"
                                className="mb-1.5 max-h-56 w-full rounded-xl object-cover"
                              />
                            )}
                            <div className="flex flex-wrap items-end gap-x-2.5 gap-y-0.5">
                              {textBody && <span className="leading-snug">{textBody}</span>}
                              <span
                                className={`ml-auto flex shrink-0 items-center gap-1 self-end pb-[1px] text-[10px] leading-none ${
                                  m.is_mine ? 'text-white/75' : 'text-gemini-muted'
                                }`}
                              >
                                <span>{formatTime(m.createdAt)}</span>
                                {m.is_mine &&
                                  (() => {
                                    const t = tickState({ _pending: (m as { _pending?: boolean })._pending, createdAt: m.createdAt ?? '' }, chatPeerReadAt);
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
                    {(() => {
                      const myReaction =
                        'my_reaction' in m && typeof m.my_reaction === 'string'
                          ? m.my_reaction
                          : null;
                      return (
                        <div
                          className={`mt-1 flex flex-wrap items-center gap-1 ${
                            m.is_mine ? 'justify-end' : 'justify-start'
                          }`}
                        >
                          {myReaction && (
                            <button
                              type="button"
                              onClick={() => void toggleParentReaction(m.id, myReaction, myReaction)}
                              title="Remove reaction"
                              aria-label={`Remove ${myReaction} reaction`}
                              className="inline-flex items-center gap-1 rounded-full border border-gemini-border bg-gemini-surface px-2 py-0.5 text-xs transition hover:bg-gemini-hover"
                            >
                              <span>{myReaction}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setOpenReactionMsgId((prev) => (prev === m.id ? null : m.id))
                            }
                            title="React"
                            aria-label="React to message"
                            className="inline-flex h-6 w-6 items-center justify-center rounded-full text-gemini-muted transition hover:bg-gemini-surface hover:text-gemini-text"
                          >
                            <Icon name="add_reaction" size={14} />
                          </button>
                          {openReactionMsgId === m.id && (
                            <div className="inline-flex items-center gap-1 rounded-full border border-gemini-border bg-gemini-elevated px-2 py-0.5 shadow-sm">
                              {['❤️', '👍', '😊', '🎉', '🙏'].map((emoji) => (
                                <button
                                  key={emoji}
                                  type="button"
                                  onClick={() =>
                                    void toggleParentReaction(m.id, emoji, myReaction)
                                  }
                                  className={`rounded-full px-1 py-0.5 text-sm transition hover:scale-110 ${
                                    myReaction === emoji ? 'bg-gemini-surface' : ''
                                  }`}
                                >
                                  {emoji}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                ))
              )}
              <div ref={chatMessagesEndRef} />
            </div>

            {chatPhotoDraft && (
              <div className="flex items-center gap-3 border-t border-gemini-border bg-gemini-surfaceAlt px-4 py-2">
                <img src={chatPhotoDraft} alt="Preview" className="h-12 w-12 rounded-xl object-cover" />
                <span className="flex-1 text-xs text-gemini-muted">Photo ready to send</span>
                <button
                  type="button"
                  onClick={() => setChatPhotoDraft(null)}
                  className="text-gemini-muted hover:text-allergy"
                  aria-label="Remove photo"
                >
                  <Icon name="close" size={16} />
                </button>
              </div>
            )}

            {/* Single Bottom Input Bar */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendChatMessage(chatInput);
              }}
              className="flex items-center gap-2 border-t border-gemini-border bg-gemini-elevated px-4 py-3"
            >
              <input
                ref={chatFileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  e.target.value = '';
                  try {
                    const uploaded = await uploadMediaFile(file, 'PHOTO', 'PARENT');
                    setChatPhotoDraft(uploaded.signed_url);
                  } catch {
                    // Ignore if upload fails in offline demo
                  }
                }}
              />
              <button
                type="button"
                onClick={() => chatFileInputRef.current?.click()}
                aria-label="Attach photo"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gemini-surface text-gemini-primary transition hover:bg-gemini-hover"
              >
                <Icon name="photo_camera" size={19} />
              </button>
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder={
                  activeChannel === 'ADMIN'
                    ? 'Type a message to School Admin...'
                    : activeChannel === 'CLASS'
                      ? 'Type a message to the class group...'
                      : 'Type a message to the Class Teacher...'
                }
                className="min-w-0 flex-1 rounded-full border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm text-gemini-text placeholder:text-gemini-muted focus:border-gemini-primary focus:outline-none"
              />
              <button
                type="submit"
                disabled={!chatInput.trim() && !chatPhotoDraft}
                aria-label="Send message"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gemini-pill text-white transition hover:opacity-90 disabled:opacity-50"
              >
                <Icon name="send" size={18} />
              </button>
            </form>
          </div>
        </div>
        );
      })()}

      {tab === 'safety' && (
        <div className="space-y-4">
          <h1 className="google-sans-flex text-2xl font-normal">Parent Notes</h1>

          {/* Parent Notes (Fixed Sections + Custom Notes) */}
          <div className="space-y-4 rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-5">
            <div className="flex items-center justify-between">
              <div className="text-base font-semibold text-gemini-text">Parent Notes</div>
            </div>

            {/* Fixed Section 1: Allergies */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-gemini-border bg-gemini-elevated p-4">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-gemini-muted">Allergies</div>
                <div className="mt-1.5">
                  <AllergyBadge allergens={allergens} />
                  {allergens.length === 0 && (
                    <span className="text-xs text-gemini-muted">No allergies recorded.</span>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModal('allergy')}
                className="min-h-[38px] rounded-full bg-gemini-surface px-4 text-xs font-medium hover:bg-gemini-hover"
              >
                Edit
              </button>
            </div>

            {/* Fixed Section 2: Weaknesses & Comfort Needs */}
            <div className="rounded-2xl border border-gemini-border bg-gemini-elevated p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-gemini-muted">
                  Weaknesses &amp; Comfort Needs
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setEditingFixedSection((cur) => (cur === 'weakness' ? null : 'weakness'))
                  }
                  className="rounded-full bg-gemini-surface px-3 py-1 text-xs font-medium hover:bg-gemini-hover"
                >
                  {editingFixedSection === 'weakness' ? 'Done' : 'Edit'}
                </button>
              </div>
              {editingFixedSection === 'weakness' ? (
                <textarea
                  rows={2}
                  value={weaknessNote}
                  onChange={(e) => setWeaknessNote(e.target.value)}
                  className="mt-2 w-full rounded-xl border border-gemini-border bg-gemini-surfaceAlt px-3 py-2 text-sm focus:border-gemini-primary focus:outline-none"
                />
              ) : (
                <p className="mt-1.5 text-sm text-gemini-text">{weaknessNote || 'None added yet.'}</p>
              )}
            </div>

            {/* Fixed Section 3: Likes & Care Preferences */}
            <div className="rounded-2xl border border-gemini-border bg-gemini-elevated p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-gemini-muted">
                  Likes &amp; Care Preferences
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setEditingFixedSection((cur) => (cur === 'prefs' ? null : 'prefs'))
                  }
                  className="rounded-full bg-gemini-surface px-3 py-1 text-xs font-medium hover:bg-gemini-hover"
                >
                  {editingFixedSection === 'prefs' ? 'Done' : 'Edit'}
                </button>
              </div>
              {editingFixedSection === 'prefs' ? (
                <textarea
                  rows={2}
                  value={carePrefsNote}
                  onChange={(e) => setCarePrefsNote(e.target.value)}
                  className="mt-2 w-full rounded-xl border border-gemini-border bg-gemini-surfaceAlt px-3 py-2 text-sm focus:border-gemini-primary focus:outline-none"
                />
              ) : (
                <p className="mt-1.5 text-sm text-gemini-text">{carePrefsNote || 'None added yet.'}</p>
              )}
            </div>

            {/* Custom Parent Notes */}
            <div className="rounded-2xl border border-gemini-border bg-gemini-elevated p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-gemini-muted">
                  Additional Notes for Teachers
                </div>
                <span className="font-mono text-[11px] text-gemini-muted">
                  {newParentNote.length}/50
                </span>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const text = newParentNote.trim().slice(0, 50);
                  if (!text) return;
                  const timeStr = new Date().toLocaleTimeString('en-US', {
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: true,
                  });
                  setParentNotes((prev) => [
                    {
                      id: `pn-${Date.now()}`,
                      text,
                      author: relationLabel,
                      time: timeStr,
                    },
                    ...prev,
                  ]);
                  setNewParentNote('');
                  notify('Parent note added.');
                }}
                className="mt-2.5 flex gap-2"
              >
                <input
                  type="text"
                  maxLength={50}
                  value={newParentNote}
                  onChange={(e) => setNewParentNote(e.target.value.slice(0, 50))}
                  placeholder="Add a note for teachers (max 50 chars)..."
                  className="min-w-0 flex-1 rounded-full border border-gemini-border bg-gemini-surfaceAlt px-4 py-2 text-sm focus:border-gemini-primary focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!newParentNote.trim()}
                  className="rounded-full bg-gemini-pill px-4 py-2 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
                >
                  + Add Note
                </button>
              </form>

              {parentNotes.length > 0 && (
                <div className="mt-3 space-y-2">
                  {parentNotes.map((n) => (
                    <div
                      key={n.id}
                      className="flex items-start justify-between gap-2 rounded-2xl bg-gemini-surface px-3.5 py-2.5 text-sm"
                    >
                      <div>
                        <div className="text-gemini-text">{n.text}</div>
                        <div className="mt-0.5 font-mono text-[10px] text-gemini-muted">
                          {n.author} · {n.time}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setParentNotes((prev) => prev.filter((item) => item.id !== n.id))
                        }
                        aria-label="Delete note"
                        className="text-gemini-muted hover:text-allergy"
                      >
                        <Icon name="close" size={16} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'pickups' && (
        <div className="space-y-4">
          <h1 className="google-sans-flex text-2xl font-normal">Pickups</h1>

          {checkinPin && (
            <div className="rounded-3xl bg-gemini-pill p-5 text-gemini-pillText">
              <div className="text-xs font-medium">Check-In PIN (Valid 5 mins)</div>
              <div className="mt-1 font-mono text-3xl font-semibold tracking-widest">
                {checkinPin}
              </div>
            </div>
          )}

          <div className="rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-5">
            <div className="flex items-center justify-between">
              <div className="font-medium">Approved Pickups</div>
              <button
                type="button"
                onClick={() => setModal('pickup')}
                className="min-h-[44px] rounded-full bg-gemini-pill px-4 text-xs font-medium text-gemini-pillText"
              >
                + Add
              </button>
            </div>
            <div className="mt-3 space-y-2">
              {pickupsQuery.isLoading ? (
                <div className="rounded-2xl bg-gemini-elevated px-4 py-3 text-xs text-gemini-muted">
                  Loading approved pickups...
                </div>
              ) : pickups.length === 0 ? (
                <div className="rounded-2xl bg-gemini-elevated px-4 py-3 text-xs text-gemini-muted">
                  No approved pickups yet.
                </div>
              ) : (
                pickups.map((pk) => {
                  const contact = [pk.phone, pk.email].filter(Boolean).join(' · ');
                  return (
                    <div key={pk.id} className="flex items-center justify-between gap-3 rounded-2xl bg-gemini-elevated px-4 py-3 text-sm">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium">{pk.fullName}</span>
                          <span className="text-xs text-gemini-muted">({pk.relation})</span>
                        </div>
                        {contact && (
                          <div className="mt-0.5 truncate text-xs text-gemini-muted">
                            {contact}
                          </div>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {pk.isPermanent ? (
                          <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                            Permanent
                          </span>
                        ) : (
                          <>
                            {pk.isOneTime && (
                              <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                                Today Only
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => handleRemovePickup(pk.id)}
                              aria-label={`Remove ${pk.fullName}`}
                              className="flex h-8 w-8 items-center justify-center rounded-full bg-gemini-surface text-gemini-muted transition hover:text-allergy"
                            >
                              <Icon name="delete" size={16} />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'learning' && (() => {
        const todayName = new Date().toLocaleDateString('en-US', { weekday: 'long' });
        const storageKey = `kindernest_tiffin_plan_${primaryChild?.student_id || 'default'}`;
        const persistTiffin = (next: Record<WeekDay, TiffinItem[]>) => {
          setTiffinPlan(next);
          try {
            window.localStorage.setItem(storageKey, JSON.stringify(next));
          } catch {
            // Ignore storage quota errors
          }
        };

        const addTiffinItem = (day: WeekDay) => {
          const text = (tiffinInputs[day] ?? '').trim();
          if (!text) return;
          const next: Record<WeekDay, TiffinItem[]> = {
            ...tiffinPlan,
            [day]: [...(tiffinPlan[day] ?? []), { id: `tf-${Date.now()}`, name: text }],
          };
          persistTiffin(next);
          setTiffinInputs((prev) => ({ ...prev, [day]: '' }));
          notify(`Added to ${day}'s tiffin.`);
        };

        const saveEditedTiffin = () => {
          if (!editingTiffin) return;
          const text = editingTiffin.name.trim();
          if (!text) return;
          const next: Record<WeekDay, TiffinItem[]> = {
            ...tiffinPlan,
            [editingTiffin.day]: (tiffinPlan[editingTiffin.day] ?? []).map((item) =>
              item.id === editingTiffin.id ? { ...item, name: text } : item,
            ),
          };
          persistTiffin(next);
          setEditingTiffin(null);
          notify('Tiffin item updated.');
        };

        const removeTiffinItem = (day: WeekDay, id: string) => {
          const next: Record<WeekDay, TiffinItem[]> = {
            ...tiffinPlan,
            [day]: (tiffinPlan[day] ?? []).filter((item) => item.id !== id),
          };
          persistTiffin(next);
          notify('Tiffin item removed.');
        };

        return (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="google-sans-flex text-2xl font-normal">Menu &amp; Tiffin Plan</h1>
                <p className="mt-1 text-xs text-gemini-muted">
                  Plan what you pack in {childFullName}&apos;s tiffin from Monday to Sunday. You
                  can add or edit any day anytime.
                </p>
              </div>
            </div>

            {primaryChild?.allergens && primaryChild.allergens.length > 0 && (
              <div className="flex items-center gap-2 rounded-2xl border border-red-200 bg-red-50/70 px-4 py-2.5 text-xs text-allergy dark:border-red-900/40 dark:bg-red-950/30">
                <Icon name="warning" size={16} />
                <span>
                  Allergy reminder for {childFullName}:{' '}
                  <span className="font-semibold">{primaryChild.allergens.join(', ')}</span>
                </span>
              </div>
            )}

            {/* School Weekly Menu (Mon–Sat published by Admin) */}
            {(() => {
              const MENU_DAYS: Array<{ key: 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat'; full: string }> = [
                { key: 'Mon', full: 'Monday' },
                { key: 'Tue', full: 'Tuesday' },
                { key: 'Wed', full: 'Wednesday' },
                { key: 'Thu', full: 'Thursday' },
                { key: 'Fri', full: 'Friday' },
                { key: 'Sat', full: 'Saturday' },
              ];
              const allMenus = schoolMenuQuery.data?.menus ?? [];
              const dayMenus = allMenus.filter((m) => (m.day || 'Mon') === schoolMenuDay);
              const activeDayFull = MENU_DAYS.find((d) => d.key === schoolMenuDay)?.full ?? schoolMenuDay;
              return (
                <div className="space-y-3 rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-4 sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-semibold text-gemini-text">School Weekly Menu</h2>
                      <p className="text-xs text-gemini-muted">
                        Meals followed by the play school from Monday to Saturday.
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1 rounded-full border border-gemini-border bg-gemini-surface p-1">
                      {MENU_DAYS.map((d) => {
                        const count = allMenus.filter((m) => (m.day || 'Mon') === d.key).length;
                        return (
                          <button
                            key={d.key}
                            type="button"
                            title={d.full}
                            onClick={() => setSchoolMenuDay(d.key)}
                            className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium transition ${
                              schoolMenuDay === d.key
                                ? 'bg-gemini-pill text-gemini-pillText shadow-sm'
                                : 'text-gemini-muted hover:text-gemini-text'
                            }`}
                          >
                            <span>{d.key}</span>
                            {count > 0 && <span className="font-mono text-[10px] opacity-80">{count}</span>}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {schoolMenuQuery.isLoading ? (
                    <div className="py-4 text-xs text-gemini-muted">Loading school menu...</div>
                  ) : dayMenus.length === 0 ? (
                    <div className="rounded-2xl border border-gemini-border bg-gemini-elevated p-4 text-center text-xs text-gemini-muted">
                      No school meals published for {activeDayFull} yet.
                    </div>
                  ) : (
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {dayMenus.map((m) => (
                        <div
                          key={m.id}
                          className="rounded-2xl border border-gemini-border bg-gemini-elevated p-4 shadow-[var(--card-shadow)]"
                        >
                          <div className="text-sm font-semibold text-gemini-text">{m.meal}</div>
                          <p className="mt-1 text-xs text-gemini-muted">{m.items}</p>
                          {m.allergen && (
                            <div className="mt-2.5 inline-flex rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                              Allergen note: {m.allergen}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Connected Class Weekly Schedule (Mon–Sat) */}
            {(() => {
              const SCHED_DAYS: Array<{ key: 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat'; full: string }> = [
                { key: 'Mon', full: 'Monday' },
                { key: 'Tue', full: 'Tuesday' },
                { key: 'Wed', full: 'Wednesday' },
                { key: 'Thu', full: 'Thursday' },
                { key: 'Fri', full: 'Friday' },
                { key: 'Sat', full: 'Saturday' },
              ];
              const roomName = classScheduleQuery.data?.room_name || primaryChild?.room || 'Class';
              const allSchedules = classScheduleQuery.data?.schedules ?? [];
              const formatTimeLabel = (t: string) => {
                const m = /^(\d{1,2}):(\d{2})$/.exec(t.trim());
                if (!m) return t;
                const h24 = Number(m[1]);
                const min = m[2];
                const suffix = h24 >= 12 ? 'PM' : 'AM';
                const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
                return `${String(h12).padStart(2, '0')}:${min} ${suffix}`;
              };
              const toMinutes = (t: string) => {
                const m24 = /^(\d{1,2}):(\d{2})$/.exec(t.trim());
                if (m24) return Number(m24[1]) * 60 + Number(m24[2]);
                const m12 = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(t.trim());
                if (m12) {
                  let h = Number(m12[1]) % 12;
                  if (m12[3].toUpperCase() === 'PM') h += 12;
                  return h * 60 + Number(m12[2]);
                }
                return 9999;
              };
              const daySchedules = allSchedules
                .filter((s) => (s.day || 'Mon') === classScheduleDay)
                .sort((a, b) => toMinutes(a.time) - toMinutes(b.time));
              const activeDayFull = SCHED_DAYS.find((d) => d.key === classScheduleDay)?.full ?? classScheduleDay;

              return (
                <div className="space-y-3 rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-4 sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-semibold text-gemini-text">
                        {roomName} — Weekly Schedule
                      </h2>
                      <p className="text-xs text-gemini-muted">
                        Daily classroom routine for {childFullName}&apos;s class.
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1 rounded-full border border-gemini-border bg-gemini-surface p-1">
                      {SCHED_DAYS.map((d) => {
                        const count = allSchedules.filter((s) => (s.day || 'Mon') === d.key).length;
                        return (
                          <button
                            key={d.key}
                            type="button"
                            title={d.full}
                            onClick={() => setClassScheduleDay(d.key)}
                            className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium transition ${
                              classScheduleDay === d.key
                                ? 'bg-gemini-pill text-gemini-pillText shadow-sm'
                                : 'text-gemini-muted hover:text-gemini-text'
                            }`}
                          >
                            <span>{d.key}</span>
                            {count > 0 && <span className="font-mono text-[10px] opacity-80">{count}</span>}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {classScheduleQuery.isLoading ? (
                    <div className="py-4 text-xs text-gemini-muted">Loading class schedule...</div>
                  ) : daySchedules.length === 0 ? (
                    <div className="rounded-2xl border border-gemini-border bg-gemini-elevated p-4 text-center text-xs text-gemini-muted">
                      No activities scheduled for {roomName} on {activeDayFull}.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {daySchedules.map((slot) => (
                        <div
                          key={slot.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-gemini-border bg-gemini-elevated px-4 py-3 shadow-[var(--card-shadow)]"
                        >
                          <div className="flex flex-wrap items-center gap-3">
                            <span className="inline-flex items-center gap-1 rounded-full bg-gemini-surface px-3 py-1 font-mono text-xs font-medium text-gemini-primary">
                              <Icon name="schedule" size={14} />
                              {formatTimeLabel(slot.time)}
                              {slot.end_time ? ` – ${formatTimeLabel(slot.end_time)}` : ''}
                            </span>
                            <span className="text-sm font-semibold text-gemini-text">{slot.block}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}

            <div className="grid gap-3 md:grid-cols-2">
              {WEEK_DAYS.map((day) => {
                const items = tiffinPlan[day] ?? [];
                const isToday = day === todayName;
                return (
                  <div
                    key={day}
                    className={`flex flex-col justify-between rounded-3xl border p-4 ${
                      isToday
                        ? 'border-gemini-primary bg-gemini-surfaceAlt'
                        : 'border-gemini-border bg-gemini-elevated'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-gemini-text">{day}</span>
                          {isToday && (
                            <span className="rounded-full bg-gemini-pill px-2.5 py-0.5 text-[10px] font-semibold text-gemini-pillText">
                              Today
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-[11px] text-gemini-muted">
                          {items.length} {items.length === 1 ? 'item' : 'items'}
                        </span>
                      </div>

                      {items.length === 0 ? (
                        <p className="mt-3 text-xs text-gemini-muted">
                          No tiffin items added for {day}.
                        </p>
                      ) : (
                        <div className="mt-3 space-y-2">
                          {items.map((item) => {
                            const isEditing =
                              editingTiffin?.day === day && editingTiffin?.id === item.id;
                            return (
                              <div
                                key={item.id}
                                className="flex items-center justify-between gap-2 rounded-2xl border border-gemini-border bg-gemini-bg px-3 py-2 text-xs"
                              >
                                {isEditing ? (
                                  <form
                                    onSubmit={(e) => {
                                      e.preventDefault();
                                      saveEditedTiffin();
                                    }}
                                    className="flex flex-1 items-center gap-1.5"
                                  >
                                    <input
                                      type="text"
                                      autoFocus
                                      value={editingTiffin.name}
                                      onChange={(e) =>
                                        setEditingTiffin({
                                          ...editingTiffin,
                                          name: e.target.value,
                                        })
                                      }
                                      className="min-w-0 flex-1 rounded-full border border-gemini-border bg-gemini-surfaceAlt px-3 py-1 text-xs focus:border-gemini-primary focus:outline-none"
                                    />
                                    <button
                                      type="submit"
                                      className="rounded-full bg-gemini-pill px-2.5 py-1 text-[11px] font-semibold text-gemini-pillText"
                                    >
                                      Save
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingTiffin(null)}
                                      className="rounded-full px-2 py-1 text-[11px] text-gemini-muted hover:text-gemini-text"
                                    >
                                      Cancel
                                    </button>
                                  </form>
                                ) : (
                                  <>
                                    <div className="flex min-w-0 items-center gap-2">
                                      <Icon
                                        name="lunch_dining"
                                        size={15}
                                        className="shrink-0 text-gemini-primary"
                                      />
                                      <span className="truncate font-medium text-gemini-text">
                                        {item.name}
                                      </span>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setEditingTiffin({ day, id: item.id, name: item.name })
                                        }
                                        aria-label={`Edit ${item.name}`}
                                        className="flex h-7 w-7 items-center justify-center rounded-full text-gemini-muted hover:bg-gemini-surface hover:text-gemini-text"
                                      >
                                        <Icon name="edit" size={14} />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => removeTiffinItem(day, item.id)}
                                        aria-label={`Remove ${item.name}`}
                                        className="flex h-7 w-7 items-center justify-center rounded-full text-gemini-muted hover:bg-gemini-surface hover:text-allergy"
                                      >
                                        <Icon name="close" size={14} />
                                      </button>
                                    </div>
                                  </>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        addTiffinItem(day);
                      }}
                      className="mt-3 flex items-center gap-2"
                    >
                      <input
                        type="text"
                        placeholder={`Add tiffin for ${day}...`}
                        value={tiffinInputs[day] ?? ''}
                        onChange={(e) =>
                          setTiffinInputs((prev) => ({ ...prev, [day]: e.target.value }))
                        }
                        className="min-w-0 flex-1 rounded-full border border-gemini-border bg-gemini-bg px-3.5 py-2 text-xs focus:border-gemini-primary focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={!(tiffinInputs[day] ?? '').trim()}
                        className="shrink-0 rounded-full bg-gemini-pill px-3.5 py-2 text-xs font-semibold text-gemini-pillText transition hover:opacity-90 disabled:opacity-50"
                      >
                        + Add
                      </button>
                    </form>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* Modal: Add Pickup */}
      {modal === 'pickup' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form onSubmit={handleAddPickup} className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-4xl bg-gemini-elevated p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium">Add Pickup Person</h3>
              <button type="button" onClick={() => setModal(null)} className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface">
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <input
                required
                placeholder="Full Name"
                value={pickupForm.full_name}
                onChange={(e) => setPickupForm({ ...pickupForm, full_name: e.target.value })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              />
              <input
                required
                placeholder="Relation (e.g. Grandmother)"
                value={pickupForm.relation}
                onChange={(e) => setPickupForm({ ...pickupForm, relation: e.target.value })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              />
              <input
                type="tel"
                placeholder="Phone (optional)"
                value={pickupForm.phone}
                onChange={(e) => setPickupForm({ ...pickupForm, phone: e.target.value })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              />
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={pickupForm.is_one_time}
                  onChange={(e) => setPickupForm({ ...pickupForm, is_one_time: e.target.checked })}
                />
                <span>For today only</span>
              </label>
            </div>
            <div className="mt-5 flex gap-2">
              <button type="button" onClick={() => setModal(null)} className="min-h-[48px] flex-1 rounded-full bg-gemini-surface text-sm font-medium">
                Cancel
              </button>
              <button type="submit" className="min-h-[48px] flex-1 rounded-full bg-gemini-pill text-sm font-medium text-gemini-pillText">
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Allergies */}
      {modal === 'allergy' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form onSubmit={handleSaveAllergy} className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-4xl bg-gemini-elevated p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium">Add Allergy</h3>
              <button type="button" onClick={() => setModal(null)} className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface">
                <Icon name="close" size={18} />
              </button>
            </div>
            <p className="mt-1 text-xs text-gemini-muted">
              Teachers will see this immediately on classroom screens.
            </p>
            <div className="mt-4 space-y-3">
              <input
                required
                placeholder="Allergy (e.g. Soy, Shellfish)"
                value={newAllergen}
                onChange={(e) => setNewAllergen(e.target.value)}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              />
            </div>
            <div className="mt-5 flex gap-2">
              <button type="button" onClick={() => setModal(null)} className="min-h-[48px] flex-1 rounded-full bg-gemini-surface text-sm font-medium">
                Cancel
              </button>
              <button type="submit" className="min-h-[48px] flex-1 rounded-full bg-allergy text-sm font-medium text-white">
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Pay Fees */}
      {modal === 'pay' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form onSubmit={handlePayInvoice} className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-4xl bg-gemini-elevated p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium">Pay Fees</h3>
              <button type="button" onClick={() => setModal(null)} className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface">
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <select
                value={payProvider}
                onChange={(e) => setPayProvider(e.target.value as 'razorpay' | 'stripe')}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              >
                <option value="razorpay">UPI / Saved Card</option>
                <option value="stripe">International Card</option>
              </select>
            </div>
            <div className="mt-5 flex gap-2">
              <button type="button" onClick={() => setModal(null)} className="min-h-[48px] flex-1 rounded-full bg-gemini-surface text-sm font-medium">
                Cancel
              </button>
              <button type="submit" className="min-h-[48px] flex-1 rounded-full bg-gemini-pill text-sm font-medium text-gemini-pillText">
                Pay ₹14,500.00
              </button>
            </div>
          </form>
        </div>
      )}
      {lightboxPhoto && (() => {
        const photos = (feedQuery.data?.items ?? [])
          .filter((i) => Boolean(i.photo_url))
          .map((i) => i.photo_url!);
        const idx = photos.indexOf(lightboxPhoto);
        const canNav = photos.length > 1 && idx !== -1;
        return (
        <div
          onClick={() => setLightboxPhoto(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
        >
          <div className="absolute right-4 top-4 flex items-center gap-2">
            <button
              type="button"
              onClick={async (e) => {
                e.stopPropagation();
                try {
                  const res = await fetch(lightboxPhoto);
                  const blob = await res.blob();
                  const objUrl = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = objUrl;
                  a.download = 'kindernest-photo.jpg';
                  document.body.appendChild(a);
                  a.click();
                  a.remove();
                  URL.revokeObjectURL(objUrl);
                } catch {
                  window.open(lightboxPhoto, '_blank', 'noopener,noreferrer');
                }
              }}
              aria-label="Download photo"
              title="Download"
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
            >
              <Icon name="download" size={20} />
            </button>
            <button
              type="button"
              onClick={async (e) => {
                e.stopPropagation();
                try {
                  if (typeof navigator !== 'undefined' && navigator.share) {
                    try {
                      const res = await fetch(lightboxPhoto);
                      const blob = await res.blob();
                      const file = new File([blob], 'kindernest-photo.jpg', {
                        type: blob.type || 'image/jpeg',
                      });
                      if (navigator.canShare?.({ files: [file] })) {
                        await navigator.share({ title: 'Classroom Photo', files: [file] });
                        return;
                      }
                    } catch {
                      // Fall back to URL sharing
                    }
                    await navigator.share({ title: 'Classroom Photo', url: lightboxPhoto });
                    return;
                  }
                  await navigator.clipboard?.writeText(lightboxPhoto);
                  notify('Photo link copied to share!');
                } catch {
                  // Ignore cancel
                }
              }}
              aria-label="Share photo"
              title="Share"
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
            >
              <Icon name="share" size={20} />
            </button>
            <button
              type="button"
              onClick={() => setLightboxPhoto(null)}
              aria-label="Close photo preview"
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
            >
              <Icon name="close" size={22} />
            </button>
          </div>
          {canNav && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setLightboxPhoto(photos[(idx - 1 + photos.length) % photos.length]);
              }}
              aria-label="Previous photo"
              className="absolute left-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
            >
              <Icon name="chevron_left" size={24} />
            </button>
          )}
          <img
            src={lightboxPhoto}
            alt="Full preview"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[88vh] max-w-[92vw] rounded-2xl object-contain shadow-2xl"
          />
          {canNav && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setLightboxPhoto(photos[(idx + 1) % photos.length]);
              }}
              aria-label="Next photo"
              className="absolute right-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
            >
              <Icon name="chevron_right" size={24} />
            </button>
          )}
        </div>
        );
      })()}
    </NotebookShell>
  );
}
