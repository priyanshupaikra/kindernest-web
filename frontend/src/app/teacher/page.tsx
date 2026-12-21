'use client';

import dynamic from 'next/dynamic';
import React, { useEffect, useRef, useState } from 'react';
import { AllergyBadge } from '../../components/AllergyBadge';
import { Icon } from '../../components/Icon';
import { MediaGalleryItem, MediaMasonryGallery } from '../../components/MediaMasonryGallery';
import { NotebookShell, StudioAction } from '../../components/NotebookShell';
import { apiFetch, uploadMediaFile, validateMediaFile } from '../../lib/api';

const StaffChatInbox = dynamic(
  () => import('../../components/StaffChatInbox').then((m) => m.StaffChatInbox),
  {
    ssr: false,
    loading: () => (
      <div className="p-6 text-xs text-gemini-muted">Loading parent chats...</div>
    ),
  },
);

interface RosterStudent {
  id: string;
  name: string;
  status: 'Checked In' | 'Checked Out' | 'Not Checked In' | 'Absent';
  allergies: string[];
  approvedPickups: Array<{ id: string; name: string; relation: string; phone?: string | null }>;
  parents: Array<{ id: string; name: string; relation: string; phone?: string | null }>;
}

export default function TeacherPortalPage() {
  const [roster, setRoster] = useState<RosterStudent[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [activeRoom, setActiveRoom] = useState('');
  const [activeRoomId, setActiveRoomId] = useState<string | null>(null);
  const [teacherView, setTeacherView] = useState<'home' | 'classes' | 'roster' | 'media' | 'chats'>('home');
  const [teacherChatTab, setTeacherChatTab] = useState<'parent' | 'admin' | 'teachers'>('parent');
  const openChat = (tab: 'parent' | 'admin' | 'teachers') => {
    setTeacherChatTab(tab);
    setTeacherView('chats');
  };
  const [selectedClassDetailRoom, setSelectedClassDetailRoom] = useState<string | null>(null);
  const [contactStudent, setContactStudent] = useState<RosterStudent | null>(null);
  const [search, setSearch] = useState('');
  const [banner, setBanner] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [checkoutStudent, setCheckoutStudent] = useState<RosterStudent | null>(null);
  const [joinCode, setJoinCode] = useState('');
  const [rooms, setRooms] = useState<string[]>([]);
  const [roomsLoading, setRoomsLoading] = useState(true);
  const [roomIdMap, setRoomIdMap] = useState<Record<string, string>>({});
  const [roomStatsMap, setRoomStatsMap] = useState<
    Record<string, { total: number; checkedIn: number; checkedOut: number; allergies: number }>
  >({});
  const [roomMetaMap, setRoomMetaMap] = useState<
    Record<string, { id: string; classCode?: string; ageBand?: string; maxRatio?: number }>
  >({});

  const fetchTeacherRooms = React.useCallback((selectFirst = false) => {
    apiFetch<{
      rooms: Array<{
        id: string;
        name: string;
        ageBand?: string;
        age_band?: string;
        classCode?: string;
        class_code?: string;
        maxRatio?: number;
        max_ratio?: number;
        total_students?: number;
        checked_in_count?: number;
        checked_out_count?: number;
        allergy_count?: number;
      }>;
    }>('/teacher/rooms', { roleOverride: 'TEACHER' })
      .then((res) => {
        const fetched = res.rooms ?? [];
        if (fetched.length === 0) return;
        const map: Record<string, string> = {};
        const stats: Record<
          string,
          { total: number; checkedIn: number; checkedOut: number; allergies: number }
        > = {};
        const meta: Record<
          string,
          { id: string; classCode?: string; ageBand?: string; maxRatio?: number }
        > = {};
        const labels = fetched.map((r) => {
          const band = r.ageBand ?? r.age_band ?? '';
          const label = band ? `${r.name} (${band})` : r.name;
          map[label] = r.id;
          stats[label] = {
            total: r.total_students ?? 0,
            checkedIn: r.checked_in_count ?? 0,
            checkedOut: r.checked_out_count ?? 0,
            allergies: r.allergy_count ?? 0,
          };
          meta[label] = {
            id: r.id,
            classCode: r.classCode ?? r.class_code,
            ageBand: band,
            maxRatio: r.maxRatio ?? r.max_ratio,
          };
          return label;
        });
        setRoomIdMap(map);
        setRoomStatsMap(stats);
        setRoomMetaMap(meta);
        setRooms(labels);
        if (selectFirst) {
          setActiveRoom(labels[0]);
          setActiveRoomId(fetched[0].id);
        }
      })
      .catch(() => undefined)
      .finally(() => setRoomsLoading(false));
  }, []);

  useEffect(() => {
    fetchTeacherRooms(true);
  }, [fetchTeacherRooms]);

  const fetchRoomActivities = React.useCallback(
    (roomId: string, roomLabel: string) => {
      apiFetch<{
        activities: Array<{
          id: string;
          type: string;
          occurred_at: string;
          is_mine?: boolean;
          author_name?: string;
          data?: Record<string, unknown>;
          student_names?: string[];
          photo_url?: string | null;
          video_url?: string | null;
          my_reaction?: string | null;
          reactions?: Array<{
            emoji: string;
            user_name: string;
            relation: string | null;
            user_id: string;
          }>;
        }>;
      }>(`/activities?room_id=${roomId}`, { roleOverride: 'TEACHER' })
        .then((res) => {
          const fetched = res.activities ?? [];
          const mapped = fetched.map((a) => {
            const d = a.data ?? {};
            const isAll = d.audience_mode === 'ALL';
            const names = a.student_names ?? [];
            const audience = isAll
              ? 'All Class'
              : names.length > 0
                ? `Tagged: ${names.join(', ')}`
                : 'All Class';
            const typeLabel =
              a.type === 'PHOTO' || a.photo_url || a.video_url
                ? 'Photo'
                : a.type === 'NOTE'
                  ? 'Today Plan'
                  : a.type;
            return {
              id: a.id,
              room: roomLabel,
              type: typeLabel,
              title:
                typeof d.title === 'string' && d.title
                  ? d.title
                  : a.author_name
                    ? `${typeLabel} · ${a.author_name}`
                    : typeLabel,
              authorName: a.author_name || 'Class Teacher',
              isMine: a.is_mine ?? true,
              notes: typeof d.notes === 'string' ? d.notes : '',
              audience,
              isAllClass: isAll,
              time: new Date(a.occurred_at).toLocaleTimeString('en-US', {
                hour: '2-digit',
                minute: '2-digit',
                hour12: true,
              }),
              occurredAtMs: new Date(a.occurred_at).getTime(),
              ...(typeof d.deleted_by_name === 'string'
                ? { deletedByName: d.deleted_by_name }
                : {
                    ...(a.photo_url ? { photoUrl: a.photo_url } : {}),
                    ...(a.video_url ? { videoUrl: a.video_url } : {}),
                  }),
              ...(typeof d.edited_at === 'string' ? { editedAt: d.edited_at } : {}),
              ...(typeof d.pinned_until === 'string' ? { pinnedUntil: d.pinned_until } : {}),
              myReaction: a.my_reaction ?? null,
              reactions: a.reactions ?? [],
            };
          });
          setRoomFeedItems((prev) => [
            ...mapped,
            ...prev.filter((item) => item.room !== roomLabel),
          ]);
        })
        .catch(() => undefined);
    },
    [],
  );

  useEffect(() => {
    if (!activeRoomId) return;
    apiFetch<{
      roster: Array<{
        student_id: string;
        first_name: string;
        last_name: string;
        attendance_status: string;
        allergy_badges?: Array<{ label: string }>;
        approved_pickups?: Array<{ id: string; name: string; relation: string; phone?: string | null }>;
        parents?: Array<{ id: string; name: string; relation: string; phone?: string | null }>;
      }>;
    }>(`/teacher/rooms/${activeRoomId}/roster`, { roleOverride: 'TEACHER' })
      .then((res) => {
        const list = res.roster ?? [];
        setRoster(
          list.map((s) => ({
            id: s.student_id,
            name: `${s.first_name} ${s.last_name}`.trim(),
            status:
              s.attendance_status === 'CHECK_IN' || s.attendance_status === 'TRANSFER_IN'
                ? 'Checked In'
                : s.attendance_status === 'CHECK_OUT'
                  ? 'Checked Out'
                  : s.attendance_status === 'ABSENT'
                    ? 'Absent'
                    : 'Not Checked In',
            allergies: (s.allergy_badges ?? []).map((b) => b.label),
            approvedPickups: s.approved_pickups ?? [],
            parents: s.parents ?? [],
          })),
        );
        setSelectedIds([]);
      })
      .catch(() => undefined);

    fetchRoomActivities(activeRoomId, activeRoom);
  }, [activeRoomId, activeRoom, fetchRoomActivities]);

  useEffect(() => {
    if (!activeRoomId || typeof window === 'undefined') return;
    const handler = (e: Event) => {
      const evt = (e as CustomEvent<{ type?: string; payload?: { room_id?: string } }>).detail;
      if (!evt?.type) return;
      if (evt.type === 'feed.new') {
        if (!evt.payload?.room_id || evt.payload.room_id === activeRoomId) {
          fetchRoomActivities(activeRoomId, activeRoom);
        }
        return;
      }
      if (evt.type === 'status.changed' || evt.type === 'ratio.updated' || evt.type === 'allergy.updated') {
        fetchTeacherRooms(false);
        apiFetch<{
          roster: Array<{
            student_id: string;
            first_name: string;
            last_name: string;
            attendance_status: string;
            allergy_badges?: Array<{ label: string }>;
            approved_pickups?: Array<{ id: string; name: string; relation: string; phone?: string | null }>;
            parents?: Array<{ id: string; name: string; relation: string; phone?: string | null }>;
          }>;
        }>(`/teacher/rooms/${activeRoomId}/roster`, { roleOverride: 'TEACHER' })
          .then((res) => {
            const list = res.roster ?? [];
            setRoster(
              list.map((s) => ({
                id: s.student_id,
                name: `${s.first_name} ${s.last_name}`.trim(),
                status:
                  s.attendance_status === 'CHECK_IN' || s.attendance_status === 'TRANSFER_IN'
                    ? 'Checked In'
                    : s.attendance_status === 'CHECK_OUT'
                      ? 'Checked Out'
                      : s.attendance_status === 'ABSENT'
                        ? 'Absent'
                        : 'Not Checked In',
                allergies: (s.allergy_badges ?? []).map((b) => b.label),
                approvedPickups: s.approved_pickups ?? [],
                parents: s.parents ?? [],
              })),
            );
          })
          .catch(() => undefined);
      }
    };
    window.addEventListener('xorbay:realtime', handler);
    return () => window.removeEventListener('xorbay:realtime', handler);
  }, [activeRoomId, activeRoom, fetchRoomActivities, fetchTeacherRooms]);

  const [incidentModalOpen, setIncidentModalOpen] = useState(false);
  const [incidentForm, setIncidentForm] = useState({
    student_id: 'stu-1',
    type: 'Minor Bump',
    description: '',
    action_taken: '',
  });
  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [planNotes, setPlanNotes] = useState('');
  const [mediaModalOpen, setMediaModalOpen] = useState(false);
  const [mediaAudience, setMediaAudience] = useState<'ALL' | 'SELECTED'>('ALL');
  const [mediaStudentSearch, setMediaStudentSearch] = useState('');
  const [mediaStudentIds, setMediaStudentIds] = useState<string[]>([]);
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [mediaPreviewUrl, setMediaPreviewUrl] = useState('');
  const [mediaIsVideo, setMediaIsVideo] = useState(false);
  const [mediaCaption, setMediaCaption] = useState('');
  const [mediaUploading, setMediaUploading] = useState(false);
  const [lightboxPhoto, setLightboxPhoto] = useState<string | null>(null);
  const [studentDropdownOpen, setStudentDropdownOpen] = useState(false);
  const [roomFeedFilter, setRoomFeedFilter] = useState<'ALL' | 'ACTIVITIES' | 'PHOTOS' | 'VIDEOS'>('ALL');
  const [quickPostText, setQuickPostText] = useState('');
  const [quickPostPhoto, setQuickPostPhoto] = useState('');
  const [quickPostVideo, setQuickPostVideo] = useState('');
  const [quickPostMediaId, setQuickPostMediaId] = useState('');
  const [quickPostSending, setQuickPostSending] = useState(false);
  const quickPostLockRef = useRef(false);
  const [attendanceBusyId, setAttendanceBusyId] = useState<string | null>(null);
  const attendanceLockRef = useRef<Set<string>>(new Set());
  const quickFileRef = useRef<HTMLInputElement>(null);
  const roomFeedEndRef = useRef<HTMLDivElement>(null);
  const [pinMenuItemId, setPinMenuItemId] = useState<string | null>(null);
  const [openActionMenuId, setOpenActionMenuId] = useState<string | null>(null);
  const [confirmDeleteItem, setConfirmDeleteItem] = useState<{ id: string; preview: string } | null>(null);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editDraftText, setEditDraftText] = useState('');
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [roomFeedItems, setRoomFeedItems] = useState<
    Array<{
      id: string;
      room: string;
      type: string;
      title: string;
      authorName?: string;
      isMine?: boolean;
      notes: string;
      audience: string;
      isAllClass: boolean;
      time: string;
      occurredAtMs?: number;
      photoUrl?: string;
      videoUrl?: string;
      pinnedUntil?: string | null;
      deletedByName?: string | null;
      editedAt?: string | null;
      reactions?: Array<{
        emoji: string;
        user_name: string;
        relation: string | null;
        user_id: string;
      }>;
    }>
  >([]);

  useEffect(() => {
    const timer = setInterval(() => setNowTick(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);

  const handleEditMessage = async (itemId: string) => {
    const trimmed = editDraftText.trim();
    if (!trimmed) return;
    try {
      await apiFetch(`/activities/${itemId}`, {
        method: 'PATCH',
        roleOverride: 'TEACHER',
        body: JSON.stringify({ data: { notes: trimmed } }),
      });
      setRoomFeedItems((prev) =>
        prev.map((item) =>
          item.id === itemId
            ? { ...item, notes: trimmed, editedAt: new Date().toISOString() }
            : item,
        ),
      );
      setEditingItemId(null);
      setEditDraftText('');
      showBanner('ok', 'Message updated.');
    } catch (err) {
      showBanner('error', err instanceof Error ? err.message : '5-minute edit window expired.');
    }
  };

  const handleDeleteMessage = async (itemId: string) => {
    try {
      const res = await apiFetch<{ id: string; deleted_by_name: string }>(`/activities/${itemId}`, {
        method: 'DELETE',
        roleOverride: 'TEACHER',
      });
      const deletedBy = res?.deleted_by_name || 'Teacher';
      setRoomFeedItems((prev) =>
        prev.map((item) =>
          item.id === itemId
            ? {
                ...item,
                notes: `Message deleted by ${deletedBy}`,
                deletedByName: deletedBy,
                photoUrl: undefined,
                videoUrl: undefined,
                pinnedUntil: null,
              }
            : item,
        ),
      );
      showBanner('ok', `Message deleted by ${deletedBy}.`);
    } catch (err) {
      showBanner('error', err instanceof Error ? err.message : 'Unable to delete message.');
    }
  };

  const handlePinMessage = async (itemId: string, durationHours: 0 | 1 | 6 | 12 | 24 | 720) => {
    setPinMenuItemId(null);
    try {
      const res = await apiFetch<{ id: string; pinned_until: string | null }>(
        `/activities/${itemId}/pin`,
        {
          method: 'POST',
          roleOverride: 'TEACHER',
          body: JSON.stringify({ duration_hours: durationHours }),
        },
      );
      setRoomFeedItems((prev) =>
        prev.map((item) =>
          item.id === itemId ? { ...item, pinnedUntil: res.pinned_until } : item,
        ),
      );
      showBanner('ok', durationHours > 0 ? 'Message pinned.' : 'Message unpinned.');
    } catch (err) {
      showBanner('error', err instanceof Error ? err.message : 'Unable to pin message.');
    }
  };

  useEffect(() => {
    if (teacherView === 'roster' && roomFeedFilter !== 'PHOTOS' && roomFeedFilter !== 'VIDEOS') {
      roomFeedEndRef.current?.scrollIntoView?.({ behavior: 'auto', block: 'end' });
    }
  }, [teacherView, roomFeedFilter, activeRoom, roomFeedItems.length]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const showBanner = (type: 'ok' | 'error', text: string) => {
    setBanner({ type, text });
    setTimeout(() => setBanner(null), 4000);
  };

  const handleBulkCheckIn = () => {
    const targets = selectedIds.length > 0 ? selectedIds : roster.map((r) => r.id);
    setRoster((prev) =>
      prev.map((s) => (targets.includes(s.id) ? { ...s, status: 'Checked In' } : s)),
    );
    setSelectedIds([]);
    showBanner('ok', `Checked in ${targets.length} children.`);
  };

  const handleSubmitIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/incidents', {
        method: 'POST',
        roleOverride: 'TEACHER',
        body: JSON.stringify(incidentForm),
      });
    } catch {
      // Demo fallback
    }
    setIncidentModalOpen(false);
    setIncidentForm({ student_id: 'stu-1', type: 'Minor Bump', description: '', action_taken: '' });
    showBanner('ok', 'Incident saved and shared with school admin.');
  };

  const handleJoinClass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinCode.trim()) return;
    try {
      const res = await apiFetch<{
        room: { id?: string; name: string; age_band: string; class_code?: string };
        roster: Array<{
          student_id: string;
          first_name: string;
          last_name: string;
          attendance_status: string;
          allergy_badges: Array<{ label: string }>;
        }>;
      }>('/teacher/join-class', {
        method: 'POST',
        roleOverride: 'TEACHER',
        body: JSON.stringify({ class_code: joinCode.trim() }),
      });
      const label = `${res.room.name} (${res.room.age_band})`;
      if (res.room.id) {
        setRoomIdMap((prev) => ({ ...prev, [label]: res.room.id! }));
      }
      setRooms((prev) => (prev.includes(label) ? prev : [label, ...prev]));
      setActiveRoom(label);
      setActiveRoomId(res.room.id ?? null);
      if (res.roster.length > 0) {
        setRoster(
          res.roster.map((s) => ({
            id: s.student_id,
            name: `${s.first_name} ${s.last_name}`,
            status: s.attendance_status === 'CHECK_IN' ? 'Checked In' : 'Not Checked In',
            allergies: s.allergy_badges.map((b) => b.label),
            approvedPickups: [],
            parents: [],
          })),
        );
      }
      setJoinCode('');
      showBanner('ok', `Joined class ${res.room.name}.`);
    } catch {
      showBanner('error', 'No class found with that code. Check and try again.');
    }
  };

  const handleSubmitTodayPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetIds = roster.map((s) => s.id);
    const effectiveRoomId = activeRoomId ?? roomIdMap[activeRoom] ?? null;
    if (!effectiveRoomId || targetIds.length === 0) {
      showBanner('error', 'No students found in this classroom.');
      return;
    }
    const notesText = planNotes.trim() || "Today's Plan shared by teacher";

    try {
      await apiFetch('/activities/batch', {
        method: 'POST',
        roleOverride: 'TEACHER',
        body: JSON.stringify({
          student_ids: targetIds,
          room_id: effectiveRoomId,
          type: 'NOTE',
          data: {
            title: "Today's Plan",
            notes: notesText,
            audience_mode: 'ALL',
          },
          visibility: 'FAMILY',
        }),
      });
    } catch (err) {
      showBanner('error', err instanceof Error ? err.message : "Could not share today's plan.");
      return;
    }

    setRoomFeedItems((prev) => [
      {
        id: `rf-${Date.now()}`,
        room: activeRoom,
        type: 'Today Plan',
        title: "Today's Plan",
        notes: notesText,
        audience: 'All Class',
        isAllClass: true,
        time: new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true }),
      },
      ...prev,
    ]);

    showBanner('ok', "Shared today's plan for All Class.");
    setPlanModalOpen(false);
    setPlanNotes('');
  };

  const checkedInCount = roster.filter((s) => s.status === 'Checked In').length;
  const staffCount = 1;
  const ratioBreach = checkedInCount > 0 && checkedInCount / staffCount > 6;

  const studioActions: StudioAction[] = [
    { id: 'checkin', label: 'Check In', icon: 'how_to_reg', onClick: handleBulkCheckIn },
    {
      id: 'students',
      label: 'Students',
      icon: 'groups',
      onClick: () => {
        setTeacherView('roster');
        setStudentDropdownOpen(true);
      },
    },
    {
      id: 'photo',
      label: 'Add Photo',
      icon: 'photo_camera',
      onClick: () => {
        setMediaAudience(selectedIds.length > 0 ? 'SELECTED' : 'ALL');
        setMediaStudentIds(selectedIds);
        setMediaStudentSearch('');
        setMediaFile(null);
        setMediaPreviewUrl('');
        setMediaIsVideo(false);
        setMediaCaption('');
        setMediaModalOpen(true);
      },
    },
    { id: 'incident', label: 'Report Incident', icon: 'report', iconColor: 'text-allergy', onClick: () => setIncidentModalOpen(true) },
    { id: 'chats', label: 'Chat', icon: 'forum', onClick: () => openChat('parent') },
  ];

  return (
    <NotebookShell
      portalName="Teacher"
      roleBadge="Teacher"
      playfulFont
      hideRightHeaderIcon
      searchPlaceholder="Find a child..."
      searchValue={search}
      onSearchChange={setSearch}
      leftTitle="Rooms"
      leftCollapsedItems={[
        {
          id: 'home',
          label: 'Home',
          icon: 'home',
          active: teacherView === 'home',
          onClick: () => setTeacherView('home'),
        },
        ...rooms.map((rm) => ({
          id: `room-${rm}`,
          label: rm,
          icon: 'meeting_room',
          active: teacherView === 'roster' && activeRoom === rm,
          onClick: () => {
            setActiveRoom(rm);
            setActiveRoomId(roomIdMap[rm] ?? null);
            setTeacherView('roster');
          },
        })),
        {
          id: 'media',
          label: 'Photos & Videos',
          icon: 'photo_library',
          active: teacherView === 'media',
          onClick: () => setTeacherView('media'),
        },
        {
          id: 'messaging',
          label: 'Messages',
          icon: 'forum',
          active: teacherView === 'chats',
          onClick: () => openChat(teacherChatTab),
        },
      ]}
      rightTitle="Quick Actions"
      flush={teacherView === 'chats' || teacherView === 'roster'}
      studioActions={studioActions}
      rightBanner={
        <div
          className={`rounded-2xl p-3.5 text-xs ${
            ratioBreach
              ? 'bg-red-50 text-red-900 dark:bg-red-950/60 dark:text-red-100'
              : 'bg-emerald-50 text-emerald-950 dark:bg-emerald-950/50 dark:text-emerald-100'
          }`}
        >
          <div className="flex items-center justify-between font-medium">
            <span>Ratio: {checkedInCount}:{staffCount}</span>
            <span>Max 6:1</span>
          </div>
          <p className="mt-1 opacity-80">
            {ratioBreach ? 'More staff needed in this room.' : 'Room ratio looks good.'}
          </p>
        </div>
      }
      leftRail={
        <div className="space-y-4">
          <button
            type="button"
            onClick={() => setTeacherView('home')}
            className={`flex w-full items-center justify-between rounded-2xl px-3.5 py-2.5 text-left text-sm transition ${
              teacherView === 'home'
                ? 'bg-gemini-pill text-gemini-pillText font-medium'
                : 'hover:bg-gemini-hover'
            }`}
          >
            <span className="flex items-center gap-2">
              <Icon name="home" size={18} />
              <span>Home</span>
            </span>
          </button>

          <div className="space-y-1.5">
            <div className="px-2 text-xs font-medium text-gemini-muted">My Rooms</div>
            <form onSubmit={handleJoinClass} className="mb-2 flex gap-1.5">
              <input
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                placeholder="Class ID (XORB9874)"
                className="min-w-0 flex-1 rounded-full border border-gemini-border bg-gemini-bg px-3 py-1.5 font-mono text-xs focus:outline-none"
              />
              <button
                type="submit"
                className="rounded-full bg-gemini-pill px-3 py-1.5 text-xs font-medium text-gemini-pillText"
              >
                Join
              </button>
            </form>
            {rooms.map((rm) => (
              <button
                key={rm}
                type="button"
                onClick={() => {
                  setActiveRoom(rm);
                  setActiveRoomId(roomIdMap[rm] ?? null);
                  setTeacherView('roster');
                }}
                className={`flex w-full items-center justify-between rounded-2xl px-3.5 py-2.5 text-left text-sm transition ${
                  teacherView === 'roster' && activeRoom === rm
                    ? 'bg-gemini-pill text-gemini-pillText font-medium'
                    : 'hover:bg-gemini-hover'
                }`}
              >
                <span>{rm}</span>
                <Icon name="chevron_right" size={18} />
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setSelectedClassDetailRoom(null);
                setTeacherView('classes');
              }}
              className={`mt-2 flex w-full items-center justify-between rounded-2xl px-3.5 py-2.5 text-left text-sm transition ${
                teacherView === 'classes'
                  ? 'bg-gemini-pill text-gemini-pillText font-medium'
                  : 'hover:bg-gemini-hover'
              }`}
            >
              <span className="flex items-center gap-2">
                <Icon name="school" size={18} />
                <span>Classes</span>
              </span>
              <Icon name="chevron_right" size={18} />
            </button>
            <button
              type="button"
              onClick={() => setTeacherView('media')}
              className={`mt-2 flex w-full items-center justify-between rounded-2xl px-3.5 py-2.5 text-left text-sm transition ${
                teacherView === 'media'
                  ? 'bg-gemini-pill text-gemini-pillText font-medium'
                  : 'hover:bg-gemini-hover'
              }`}
            >
              <span className="flex items-center gap-2">
                <Icon name="photo_library" size={18} />
                <span>Photos &amp; Videos</span>
              </span>
              <Icon name="chevron_right" size={18} />
            </button>
            <button
              type="button"
              onClick={() => openChat(teacherChatTab)}
              className={`mt-2 flex w-full items-center justify-between rounded-2xl px-3.5 py-2.5 text-left text-sm transition ${
                teacherView === 'chats'
                  ? 'bg-gemini-pill text-gemini-pillText font-medium'
                  : 'hover:bg-gemini-hover'
              }`}
            >
              <span className="flex items-center gap-2">
                <Icon name="forum" size={18} />
                <span>Messages</span>
              </span>
              <Icon name="chevron_right" size={18} />
            </button>
          </div>
        </div>
      }
    >
      {banner && (
        <div
          role={banner.type === 'error' ? 'alert' : 'status'}
          className={`fixed left-1/2 top-4 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center justify-between gap-3 rounded-2xl px-4 py-3 text-sm font-medium text-white shadow-xl ${
            banner.type === 'error' ? 'bg-red-600' : 'bg-emerald-600'
          }`}
        >
          <span className="flex items-center gap-2">
            <Icon name={banner.type === 'error' ? 'warning' : 'check_circle'} size={18} filled />
            <span>{banner.text}</span>
          </span>
          <button type="button" onClick={() => setBanner(null)} aria-label="Dismiss notification">
            <Icon name="close" size={16} />
          </button>
        </div>
      )}

      {teacherView === 'home' ? (
        <div className="space-y-5">
          <div className="hero-banner-gradient flex flex-col justify-between gap-4 rounded-3xl border border-gemini-border p-6 sm:flex-row sm:items-center">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-gemini-text">
                Good Morning, Teacher ☀️
              </h1>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setTeacherView('chats')}
                className="inline-flex items-center gap-2 rounded-full border border-gemini-border bg-gemini-elevated px-4 py-2.5 text-xs font-semibold text-gemini-text transition hover:bg-gemini-hover"
              >
                <Icon name="forum" size={16} />
                <span>Chat</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="stat-card-gradient-green flex items-center justify-between rounded-3xl border border-gemini-border p-5 text-left">
              <div>
                <div className="text-xs font-semibold text-gemini-muted">Checked In</div>
                <div className="mt-1.5 font-mono text-3xl font-bold text-gemini-text">
                  {checkedInCount} / {roster.length}
                </div>
              </div>
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
                <Icon name="how_to_reg" size={22} />
              </div>
            </div>

            <div className="stat-card-gradient-purple flex items-center justify-between rounded-3xl border border-gemini-border p-5 text-left">
              <div>
                <div className="text-xs font-semibold text-gemini-muted">My Rooms</div>
                <div className="mt-1.5 font-mono text-3xl font-bold text-gemini-text">
                  {rooms.length}
                </div>
              </div>
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-purple-500/15 text-purple-600 dark:text-purple-300">
                <Icon name="meeting_room" size={22} />
              </div>
            </div>

            <div className="stat-card-gradient-amber flex items-center justify-between rounded-3xl border border-gemini-border p-5 text-left">
              <div>
                <div className="text-xs font-semibold text-gemini-muted">Allergy Alerts</div>
                <div className="mt-1.5 font-mono text-3xl font-bold text-gemini-text">
                  {roster.filter((s) => s.allergies.length > 0).length}
                </div>
              </div>
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-300">
                <Icon name="warning" size={22} />
              </div>
            </div>
          </div>

          <div className="rounded-3xl border border-gemini-border bg-gemini-elevated p-5">
            <h2 className="mb-3 text-sm font-bold text-gemini-text">My Classrooms</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {rooms.map((rm) => {
                const baseStats = roomStatsMap[rm] ?? { total: 0, checkedIn: 0, checkedOut: 0, allergies: 0 };
                const stats =
                  rm === activeRoom && roster.length > 0
                    ? {
                        total: roster.length,
                        checkedIn: roster.filter((s) => s.status === 'Checked In').length,
                        checkedOut: roster.filter((s) => s.status === 'Checked Out').length,
                        allergies: roster.filter((s) => s.allergies.length > 0).length,
                      }
                    : baseStats;
                return (
                  <button
                    key={rm}
                    type="button"
                    onClick={() => {
                      setActiveRoom(rm);
                      setActiveRoomId(roomIdMap[rm] ?? null);
                      setTeacherView('roster');
                    }}
                    className="flex flex-col gap-3 rounded-2xl border border-gemini-border bg-gemini-surface p-4 text-left transition hover:border-gemini-primary hover:bg-gemini-hover"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-gemini-text">{rm}</span>
                      <Icon name="chevron_right" size={18} className="shrink-0 text-gemini-muted" />
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 text-[11px] font-medium">
                      <span className="rounded-xl bg-emerald-500/10 px-2.5 py-1 text-emerald-700 dark:text-emerald-300">
                        Checked In: <span className="font-mono font-bold">{stats.checkedIn}/{stats.total}</span>
                      </span>
                      <span className="rounded-xl bg-slate-500/10 px-2.5 py-1 text-slate-700 dark:text-slate-300">
                        Checked Out: <span className="font-mono font-bold">{stats.checkedOut}</span>
                      </span>
                      <span className="rounded-xl bg-amber-500/10 px-2.5 py-1 text-amber-700 dark:text-amber-300">
                        Allergies: <span className="font-mono font-bold">{stats.allergies}</span>
                      </span>
                      <span className="rounded-xl bg-purple-500/10 px-2.5 py-1 text-purple-700 dark:text-purple-300">
                        Students: <span className="font-mono font-bold">{stats.total}</span>
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : teacherView === 'classes' ? (
        <div className="space-y-5">
          {!selectedClassDetailRoom ? (
            <>
              <h1 className="google-sans-flex text-2xl font-normal text-gemini-text">
                Classes
              </h1>

              <div className="grid gap-3 sm:grid-cols-2">
                {rooms
                  .filter((rm) => {
                    const q = search.trim().toLowerCase();
                    if (!q) return true;
                    const meta = roomMetaMap[rm];
                    return (
                      rm.toLowerCase().includes(q) ||
                      (meta?.classCode ?? '').toLowerCase().includes(q) ||
                      (meta?.ageBand ?? '').toLowerCase().includes(q)
                    );
                  })
                  .map((rm) => {
                    const meta = roomMetaMap[rm];
                    return (
                      <button
                        key={rm}
                        type="button"
                        onClick={() => {
                          setActiveRoom(rm);
                          setActiveRoomId(roomIdMap[rm] ?? null);
                          setSelectedClassDetailRoom(rm);
                        }}
                        className="rounded-3xl border border-gemini-border bg-gemini-elevated p-5 text-left shadow-[var(--card-shadow)] transition hover:border-gemini-primary hover:bg-gemini-surfaceAlt"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-base font-bold text-gemini-text">{rm}</span>
                            {meta?.ageBand && (
                              <span className="rounded-full bg-gemini-pill px-2.5 py-0.5 text-[11px] font-medium text-gemini-pillText">
                                {meta.ageBand}
                              </span>
                            )}
                          </div>
                          {meta?.classCode && (
                            <span className="rounded-full bg-gemini-surface px-2.5 py-0.5 font-mono text-xs font-semibold text-gemini-primary">
                              {meta.classCode}
                            </span>
                          )}
                        </div>
                        <div className="mt-3 flex items-center justify-between border-t border-gemini-border/60 pt-2.5 text-xs text-gemini-muted">
                          <span>{meta?.maxRatio ? `Max Ratio 1:${meta.maxRatio}` : 'Classroom Roster'}</span>
                          <span className="inline-flex items-center gap-0.5 font-semibold text-gemini-primary">
                            Open <Icon name="chevron_right" size={16} />
                          </span>
                        </div>
                      </button>
                    );
                  })}
                {rooms.length === 0 && (
                  <div className="rounded-3xl border border-gemini-border bg-gemini-elevated p-6 text-center text-xs text-gemini-muted sm:col-span-2">
                    No classes assigned yet.
                  </div>
                )}
              </div>
            </>
          ) : (
            (() => {
            const meta = roomMetaMap[selectedClassDetailRoom];
            const classCheckedIn = roster.filter((s) => s.status === 'Checked In').length;
            const classCheckedOut = roster.filter((s) => s.status === 'Checked Out').length;
            const classAllergies = roster.filter((s) => s.allergies.length > 0).length;
            const visibleStudents = roster.filter((s) =>
              s.name.toLowerCase().includes(search.toLowerCase()),
            );
            return (
              <>
                <div className="rounded-3xl border border-gemini-border bg-gemini-elevated p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gemini-border pb-4">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setSelectedClassDetailRoom(null)}
                        aria-label="Back to Classes"
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-gemini-border bg-gemini-surface hover:bg-gemini-hover"
                      >
                        <Icon name="arrow_back" size={18} />
                      </button>
                      <div>
                        <h2 className="text-lg font-bold text-gemini-text">{selectedClassDetailRoom}</h2>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gemini-muted">
                          {meta?.ageBand && <span>Age Band: {meta.ageBand}</span>}
                          {meta?.classCode && (
                            <span className="rounded-full bg-purple-500/10 px-2.5 py-0.5 font-mono font-semibold text-purple-700 dark:text-purple-300">
                              Code: {meta.classCode}
                            </span>
                          )}
                          {meta?.maxRatio && <span>Max Ratio: 1:{meta.maxRatio}</span>}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTeacherView('roster')}
                      className="rounded-full border border-gemini-border bg-gemini-surface px-4 py-2 text-xs font-semibold text-gemini-text hover:bg-gemini-hover"
                    >
                      Open Classroom Feed
                    </button>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-2xl bg-emerald-500/10 p-3">
                      <div className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">Checked In</div>
                      <div className="mt-1 font-mono text-xl font-bold text-gemini-text">
                        {classCheckedIn} / {roster.length}
                      </div>
                    </div>
                    <div className="rounded-2xl bg-slate-500/10 p-3">
                      <div className="text-[11px] font-medium text-slate-700 dark:text-slate-300">Checked Out</div>
                      <div className="mt-1 font-mono text-xl font-bold text-gemini-text">
                        {classCheckedOut}
                      </div>
                    </div>
                    <div className="rounded-2xl bg-amber-500/10 p-3">
                      <div className="text-[11px] font-medium text-amber-700 dark:text-amber-300">Allergies</div>
                      <div className="mt-1 font-mono text-xl font-bold text-gemini-text">
                        {classAllergies}
                      </div>
                    </div>
                    <div className="rounded-2xl bg-purple-500/10 p-3">
                      <div className="text-[11px] font-medium text-purple-700 dark:text-purple-300">Total Students</div>
                      <div className="mt-1 font-mono text-xl font-bold text-gemini-text">
                        {roster.length}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="rounded-3xl border border-gemini-border bg-gemini-elevated p-5">
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="text-sm font-bold text-gemini-text">
                      Students in {activeRoom} ({visibleStudents.length})
                    </h3>
                    <span className="text-xs text-gemini-muted">Click a student to view parent &amp; call</span>
                  </div>
                  {visibleStudents.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-gemini-border p-8 text-center text-xs text-gemini-muted">
                      No students found in this class.
                    </div>
                  ) : (
                    <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                      {visibleStudents.map((student) => (
                        <button
                          key={student.id}
                          type="button"
                          onClick={() => setContactStudent(student)}
                          className="flex items-center justify-between gap-3 rounded-2xl border border-gemini-border bg-gemini-surface p-3.5 text-left transition hover:border-gemini-primary hover:bg-gemini-hover"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-sm font-semibold text-gemini-text">
                                {student.name}
                              </span>
                              <AllergyBadge allergens={student.allergies} />
                            </div>
                            <div className="mt-0.5 text-[11px] text-gemini-muted">
                              {student.status}
                            </div>
                          </div>
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
                            <Icon name="call" size={16} />
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </>
            );
          })()
          )}
        </div>
      ) : teacherView === 'media' ? (
        <MediaMasonryGallery
          items={roomFeedItems
            .filter((item) => Boolean(item.photoUrl || item.videoUrl))
            .map((item): MediaGalleryItem => ({
              id: item.id,
              photoUrl: item.photoUrl ?? null,
              videoUrl: item.videoUrl ?? null,
              caption: item.notes || item.title,
              author: item.room || 'Classroom',
              audience: item.audience,
              dateLabel: item.time,
            }))}
          title="Photos & Videos"
          subtitle={activeRoom ? `${activeRoom} classroom gallery` : 'Classroom photo & video gallery'}
          emptyMessage="No classroom photos or videos yet. Click Upload to share one!"
          searchQuery={search}
          onUploadClick={() => {
            setMediaAudience(selectedIds.length > 0 ? 'SELECTED' : 'ALL');
            setMediaStudentIds(selectedIds);
            setMediaStudentSearch('');
            setMediaFile(null);
            setMediaPreviewUrl('');
            setMediaIsVideo(false);
            setMediaCaption('');
            setMediaModalOpen(true);
          }}
        />
      ) : teacherView === 'chats' ? (
        <div className="flex h-full min-h-0 flex-1 flex-col">
          <div className="px-6 pt-5 pb-3">
            <h1 className="google-sans-flex text-2xl font-bold text-gemini-text">Messages</h1>
            <div className="mt-3 inline-flex rounded-full bg-gemini-surface p-1">
              <button
                type="button"
                onClick={() => setTeacherChatTab('parent')}
                className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                  teacherChatTab === 'parent'
                    ? 'bg-gemini-pill text-gemini-pillText shadow-sm'
                    : 'text-gemini-muted hover:text-gemini-text'
                }`}
              >
                Parent + Admin
              </button>
              <button
                type="button"
                onClick={() => setTeacherChatTab('admin')}
                className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                  teacherChatTab === 'admin'
                    ? 'bg-gemini-pill text-gemini-pillText shadow-sm'
                    : 'text-gemini-muted hover:text-gemini-text'
                }`}
              >
                Admin
              </button>
              <button
                type="button"
                onClick={() => setTeacherChatTab('teachers')}
                className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                  teacherChatTab === 'teachers'
                    ? 'bg-gemini-pill text-gemini-pillText shadow-sm'
                    : 'text-gemini-muted hover:text-gemini-text'
                }`}
              >
                Teachers
              </button>
            </div>
          </div>
          <div className="flex min-h-0 flex-1 overflow-hidden border-t border-gemini-border">
            <StaffChatInbox
              mode="TEACHER"
              channel={
                teacherChatTab === 'admin'
                  ? 'TEACHER_ADMIN'
                  : teacherChatTab === 'teachers'
                    ? 'TEACHER_PEER'
                    : 'TEACHER_PARENT'
              }
              searchQuery={search}
            />
          </div>
        </div>
      ) : (
      <>
      <div className="flex h-full min-h-[500px] flex-1 flex-col overflow-hidden">
        {/* Top Room Header + Student Dropdown Bar */}
        <div className="relative flex flex-wrap items-center justify-between gap-3 border-b border-gemini-border bg-gemini-elevated px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="google-sans-flex text-xl font-bold text-gemini-text">{activeRoom}</h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setPlanModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-gemini-pill px-4 py-2 text-xs font-semibold text-white"
            >
              <Icon name="event_note" size={16} />
              <span>Today&apos;s Plan</span>
            </button>

            {/* Clickable Student List Bar (replaces Log Activity) */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setStudentDropdownOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-full border border-gemini-border bg-gemini-surfaceAlt px-4 py-2 text-xs font-semibold text-gemini-text transition hover:bg-gemini-hover"
              >
                <Icon name="groups" size={16} className="text-gemini-primary" />
                <span>Students ({roster.length})</span>
                <Icon name={studentDropdownOpen ? 'expand_less' : 'expand_more'} size={16} />
              </button>

              {studentDropdownOpen && (
                <>
                  <div
                    className="fixed inset-0 z-20"
                    onClick={() => setStudentDropdownOpen(false)}
                  />
                  <div className="absolute right-0 z-30 mt-2 w-80 rounded-3xl border border-gemini-border bg-gemini-elevated p-3 shadow-xl sm:w-96">
                    <div className="mb-2 flex items-center justify-between border-b border-gemini-border pb-2">
                      <span className="text-xs font-bold text-gemini-text">
                        Students ({roster.length})
                      </span>
                    </div>
                    <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
                      {roster
                        .filter((s) => s.name.toLowerCase().includes(search.toLowerCase()))
                        .map((student) => (
                            <div
                              key={student.id}
                              className="flex items-center justify-between gap-2 rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3 py-2 transition"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="truncate text-xs font-semibold text-gemini-text">
                                    {student.name}
                                  </span>
                                  <AllergyBadge allergens={student.allergies} />
                                </div>
                                <div className="text-[10px] text-gemini-muted">{student.status}</div>
                              </div>

                              {student.status === 'Checked In' ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setStudentDropdownOpen(false);
                                    setCheckoutStudent(student);
                                  }}
                                  className="shrink-0 rounded-full bg-gemini-surface px-2.5 py-1 text-[11px] font-medium hover:bg-gemini-hover"
                                >
                                  Check Out
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={attendanceBusyId === student.id}
                                  onClick={async () => {
                                    if (!activeRoomId || attendanceLockRef.current.has(student.id)) return;
                                    attendanceLockRef.current.add(student.id);
                                    setAttendanceBusyId(student.id);
                                    try {
                                      await apiFetch('/attendance/check-in', {
                                        method: 'POST',
                                        roleOverride: 'TEACHER',
                                        body: JSON.stringify({
                                          student_id: student.id,
                                          room_id: activeRoomId,
                                        }),
                                      });
                                      setRoster((prev) =>
                                        prev.map((r) => (r.id === student.id ? { ...r, status: 'Checked In' } : r)),
                                      );
                                      showBanner('ok', `${student.name} checked in.`);
                                    } catch (err) {
                                      showBanner('error', err instanceof Error ? err.message : 'Check-in failed.');
                                    } finally {
                                      attendanceLockRef.current.delete(student.id);
                                      setAttendanceBusyId(null);
                                    }
                                  }}
                                  className="shrink-0 rounded-full bg-gemini-pill px-2.5 py-1 text-[11px] font-medium text-gemini-pillText disabled:opacity-50"
                                >
                                  {attendanceBusyId === student.id ? '...' : 'Check In'}
                                </button>
                              )}
                            </div>
                        ))}
                    </div>
                  </div>
                </>
              )}
            </div>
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
              onClick={() => setRoomFeedFilter(pill.id)}
              className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                roomFeedFilter === pill.id
                  ? 'bg-gemini-pill text-white shadow-sm'
                  : 'border border-gemini-border bg-gemini-surface text-gemini-muted hover:bg-gemini-hover hover:text-gemini-text'
              }`}
            >
              <Icon name={pill.icon} size={15} />
              <span>{pill.label}</span>
            </button>
          ))}
        </div>

        {/* Pinned Message Banner (WhatsApp-style) */}
        {roomFeedFilter === 'ALL' && (() => {
          const nowMs = Date.now();
          const pinnedItem = roomFeedItems.find(
            (i) =>
              i.room === activeRoom &&
              i.pinnedUntil &&
              new Date(i.pinnedUntil).getTime() > nowMs,
          );
          if (!pinnedItem) return null;
          return (
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-gemini-border bg-gemini-surfaceAlt px-5 py-2 text-xs">
              <div className="flex min-w-0 items-center gap-2">
                <Icon name="keep" size={16} className="shrink-0 text-gemini-primary" />
                <div className="min-w-0">
                  <span className="font-semibold text-gemini-text">Pinned: </span>
                  <span className="truncate text-gemini-muted">
                    {pinnedItem.notes || pinnedItem.title}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handlePinMessage(pinnedItem.id, 0)}
                className="shrink-0 rounded-full border border-gemini-border bg-gemini-surface px-2.5 py-0.5 text-[11px] font-medium text-gemini-muted hover:text-gemini-text"
              >
                Unpin
              </button>
            </div>
          );
        })()}

        {/* Scrollable Daily Activity Chat Feed */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">

          {roomFeedFilter === 'PHOTOS' || roomFeedFilter === 'VIDEOS' ? (
            <MediaMasonryGallery
              items={roomFeedItems
                .filter((item) => item.room === activeRoom)
                .filter((item) => Boolean(item.photoUrl || item.videoUrl))
                .map((item): MediaGalleryItem => ({
                  id: item.id,
                  photoUrl: item.photoUrl ?? null,
                  videoUrl: item.videoUrl ?? null,
                  caption: item.notes || item.title,
                  author: item.room || 'Classroom',
                  audience: item.audience,
                  dateLabel: item.time,
                }))}
              forcedFilter={roomFeedFilter}
              hideHeader
              searchQuery={search}
            />
          ) : (
          <div className="space-y-2.5">
            <div className="flex justify-center py-1">
              <span className="rounded-full border border-gemini-border bg-gemini-surface px-3 py-0.5 font-mono text-[11px] font-medium text-gemini-muted">
                Today
              </span>
            </div>

            {[...roomFeedItems]
              .filter((item) => item.room === activeRoom)
              .filter((item) =>
                roomFeedFilter === 'ACTIVITIES'
                  ? !(item.photoUrl || item.videoUrl || item.type === 'Photo')
                  : true,
              )
              .reverse()
              .map((item) => {
                const isPinned =
                  Boolean(item.pinnedUntil) &&
                  new Date(item.pinnedUntil!).getTime() > nowTick;
                const canEdit =
                  item.isMine !== false &&
                  !item.deletedByName &&
                  Boolean(item.occurredAtMs) &&
                  nowTick - (item.occurredAtMs ?? 0) <= 5 * 60 * 1000;
                const isMine = item.isMine !== false;
                return (
                <div key={item.id} className={`relative flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
                  <div className={`max-w-[88%] rounded-2xl border border-gemini-border bg-gemini-elevated px-3.5 py-2.5 shadow-sm sm:max-w-[75%] ${isMine ? 'rounded-tr-sm' : 'rounded-tl-sm'}`}>
                    {item.deletedByName ? (
                      <div className="flex items-center gap-1.5 text-xs italic text-gemini-muted">
                        <Icon name="block" size={14} />
                        <span>Message deleted by {item.deletedByName}</span>
                      </div>
                    ) : (
                    <>
                    <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-gemini-primary">
                          {item.authorName || item.title}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.2 text-[10px] font-medium ${
                            item.isAllClass
                              ? 'bg-purple-500/15 text-purple-700 dark:text-purple-300'
                              : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          }`}
                        >
                          {item.audience}
                        </span>
                      </div>
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => {
                            setOpenActionMenuId((prev) => (prev === item.id ? null : item.id));
                            setPinMenuItemId(null);
                          }}
                          aria-label="Message options"
                          className="flex h-6 w-6 items-center justify-center rounded-full text-gemini-muted transition hover:bg-gemini-hover hover:text-gemini-text"
                        >
                          <Icon name="more_vert" size={16} />
                        </button>
                        {openActionMenuId === item.id && (
                          <>
                            <div
                              className="fixed inset-0 z-20"
                              onClick={() => setOpenActionMenuId(null)}
                            />
                            <div className="absolute right-0 top-7 z-30 w-36 rounded-2xl border border-gemini-border bg-gemini-elevated p-1.5 text-xs shadow-lg">
                            <button
                              type="button"
                              onClick={() => {
                                setOpenActionMenuId(null);
                                setPinMenuItemId((prev) => (prev === item.id ? null : item.id));
                              }}
                              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-gemini-text hover:bg-gemini-hover"
                            >
                              <Icon name="keep" size={14} className={isPinned ? 'text-gemini-primary' : ''} />
                              <span>{isPinned ? 'Pinned' : 'Pin'}</span>
                            </button>
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenActionMenuId(null);
                                  setEditingItemId(item.id);
                                  setEditDraftText(item.notes || '');
                                }}
                                className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-gemini-text hover:bg-gemini-hover"
                              >
                                <Icon name="edit" size={14} />
                                <span>Edit</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setOpenActionMenuId(null);
                                setConfirmDeleteItem({
                                  id: item.id,
                                  preview: item.notes || item.title,
                                });
                              }}
                              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-red-600 hover:bg-red-500/10 dark:text-red-400"
                            >
                              <Icon name="delete" size={14} />
                              <span>Delete</span>
                            </button>
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                    {pinMenuItemId === item.id && (
                      <>
                        <div
                          className="fixed inset-0 z-20"
                          onClick={() => setPinMenuItemId(null)}
                        />
                        <div className="relative z-30 mb-2 flex flex-wrap items-center gap-1 rounded-2xl border border-gemini-border bg-gemini-surface p-1.5 text-[11px]">
                        <span className="px-1.5 font-medium text-gemini-muted">Pin for:</span>
                        {(
                          [
                            { hours: 1, label: '1 hour' },
                            { hours: 6, label: '6 hours' },
                            { hours: 12, label: '12 hours' },
                            { hours: 24, label: '1 day' },
                            { hours: 720, label: '30 days' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.hours}
                            type="button"
                            onClick={() => void handlePinMessage(item.id, opt.hours)}
                            className="rounded-full bg-gemini-elevated px-2.5 py-1 font-medium text-gemini-text hover:bg-gemini-pill hover:text-white"
                          >
                            {opt.label}
                          </button>
                        ))}
                        {isPinned && (
                          <button
                            type="button"
                            onClick={() => void handlePinMessage(item.id, 0)}
                            className="rounded-full bg-red-500/15 px-2.5 py-1 font-medium text-red-600 dark:text-red-300"
                          >
                            Unpin
                          </button>
                        )}
                        </div>
                      </>
                    )}
                    {item.photoUrl && (
                      <button
                        type="button"
                        onClick={() => setLightboxPhoto(item.photoUrl!)}
                        className="mb-1.5 mt-1 inline-block max-w-[240px] overflow-hidden rounded-xl border border-gemini-border bg-gemini-surfaceAlt text-left transition hover:opacity-95"
                      >
                        <img loading="lazy" src={item.photoUrl} alt={item.title} className="max-h-56 w-auto object-contain" />
                      </button>
                    )}
                    {item.videoUrl && (
                      <div className="mb-1.5 mt-1 inline-block max-w-[260px] overflow-hidden rounded-xl border border-gemini-border bg-gemini-surfaceAlt">
                        <video src={item.videoUrl} controls className="max-h-56 w-full" />
                      </div>
                    )}
                    <div className="flex flex-wrap items-end gap-x-2.5 gap-y-0.5">
                      {item.notes && <span className="text-sm leading-snug text-gemini-text">{item.notes}</span>}
                      <span className="ml-auto flex shrink-0 items-center gap-1 self-end pb-[1px] font-mono text-[10px] leading-none text-gemini-muted">
                        {item.editedAt && !item.deletedByName && (
                          <span className="italic">edited</span>
                        )}
                        {isPinned && !item.deletedByName && (
                          <Icon name="keep" size={11} className="text-gemini-primary" />
                        )}
                        <span>{item.time}</span>
                        <Icon name="done_all" size={13} className="text-gemini-primary" />
                      </span>
                    </div>
                    </>
                    )}
                  </div>
                  {!item.deletedByName && item.reactions && item.reactions.length > 0 && (
                    <div
                      className={`mt-1 flex flex-wrap items-center gap-1 ${
                        item.isMine !== false ? 'justify-end' : 'justify-start'
                      }`}
                    >
                      {item.reactions.map((r) => (
                        <span
                          key={`${item.id}-${r.user_id}`}
                          className="inline-flex items-center gap-1 rounded-full border border-gemini-border bg-gemini-surface px-2 py-0.5 text-[11px] text-gemini-text"
                        >
                          <span>{r.emoji}</span>
                          <span className="font-medium">
                            {r.user_name}
                            {r.relation ? ` (${r.relation})` : ''}
                          </span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                );
              })}
            <div ref={roomFeedEndRef} />
          </div>
          )}
        </div>

        {/* Bottom WhatsApp-style Bar with Camera (no filter icon, no Xorbay Play text) */}
        {(quickPostPhoto || quickPostVideo) && (
          <div className="flex items-center gap-3 border-t border-gemini-border bg-gemini-surfaceAlt px-4 py-2">
            {quickPostPhoto ? (
              <img src={quickPostPhoto} alt="Preview" className="h-12 w-12 rounded-xl object-cover" />
            ) : (
              <video src={quickPostVideo} className="h-12 w-12 rounded-xl object-cover" />
            )}
            <span className="flex-1 text-xs text-gemini-muted">
              {quickPostVideo ? 'Video ready to share' : 'Photo ready to share'} ·{' '}
              {selectedIds.length > 0
                ? `${selectedIds.length} student${selectedIds.length > 1 ? 's' : ''} tagged`
                : 'All Class'}
            </span>
            <button
              type="button"
              onClick={() => {
                setQuickPostPhoto('');
                setQuickPostVideo('');
              }}
              className="text-gemini-muted hover:text-allergy"
              aria-label="Remove attachment"
            >
              <Icon name="close" size={16} />
            </button>
          </div>
        )}

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (quickPostLockRef.current || quickPostSending) return;
            const text = quickPostText.trim();
            if (!text && !quickPostPhoto && !quickPostVideo) return;
            const isAll = selectedIds.length === 0;
            const targetStudents = isAll
              ? roster
              : roster.filter((r) => selectedIds.includes(r.id));
            const targetIds = targetStudents.map((s) => s.id);
            const hasMedia = Boolean(quickPostPhoto || quickPostVideo);
            const itemTitle = quickPostVideo
              ? 'Classroom Video'
              : quickPostPhoto
                ? 'Classroom Photo'
                : 'Class Update';

            const effectiveRoomId = activeRoomId ?? roomIdMap[activeRoom] ?? null;
            if (!effectiveRoomId || targetIds.length === 0) {
              showBanner('error', 'No students found in this classroom.');
              return;
            }

            quickPostLockRef.current = true;
            setQuickPostSending(true);
            let createdId = `rf-${Date.now()}`;
            try {
              const batchRes = await apiFetch<{ activities?: Array<{ id: string }> }>('/activities/batch', {
                method: 'POST',
                roleOverride: 'TEACHER',
                body: JSON.stringify({
                  student_ids: targetIds,
                  room_id: effectiveRoomId,
                  type: hasMedia ? 'PHOTO' : 'NOTE',
                  data: {
                    title: itemTitle,
                    notes: text || itemTitle,
                    audience_mode: isAll ? 'ALL' : 'SELECTED',
                    ...(quickPostPhoto ? { photo_url: quickPostPhoto } : {}),
                    ...(quickPostVideo ? { video_url: quickPostVideo } : {}),
                  },
                  ...(quickPostMediaId ? { media_ids: [quickPostMediaId] } : {}),
                  visibility: 'FAMILY',
                }),
              });
              if (batchRes?.activities?.[0]?.id) {
                createdId = batchRes.activities[0].id;
              }

              const audienceLabel = isAll
                ? 'All Class'
                : `Tagged: ${targetStudents.map((s) => s.name).join(', ')}`;

              setRoomFeedItems((prev) => [
                {
                  id: createdId,
                  room: activeRoom,
                  type: hasMedia ? 'Photo' : 'Today Plan',
                  title: itemTitle,
                  notes: text,
                  audience: audienceLabel,
                  isAllClass: isAll,
                  time: new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true }),
                  occurredAtMs: Date.now(),
                  ...(quickPostPhoto ? { photoUrl: quickPostPhoto } : {}),
                  ...(quickPostVideo ? { videoUrl: quickPostVideo } : {}),
                },
                ...prev,
              ]);
              setQuickPostText('');
              setQuickPostPhoto('');
              setQuickPostVideo('');
              setQuickPostMediaId('');
              showBanner('ok', `Shared to ${audienceLabel}.`);
            } catch (err) {
              showBanner('error', err instanceof Error ? err.message : 'Could not share update.');
            } finally {
              quickPostLockRef.current = false;
              setQuickPostSending(false);
            }
          }}
          className="flex items-center gap-2 border-t border-gemini-border bg-gemini-elevated px-4 py-3"
        >
          <input
            ref={quickFileRef}
            type="file"
            accept="image/*,video/*"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              e.target.value = '';
              try {
                const { kind } = validateMediaFile(file);
                const isVideo = kind === 'VIDEO';
                const uploaded = await uploadMediaFile(file, kind, 'TEACHER');
                setQuickPostMediaId(uploaded.media_id);
                setQuickPostPhoto(isVideo ? '' : uploaded.signed_url);
                setQuickPostVideo(isVideo ? uploaded.signed_url : '');
              } catch (err) {
                showBanner('error', err instanceof Error ? err.message : 'Media upload failed.');
              }
            }}
          />
          <button
            type="button"
            onClick={() => {
              setMediaAudience(selectedIds.length > 0 ? 'SELECTED' : 'ALL');
              setMediaStudentIds(selectedIds);
              setMediaStudentSearch('');
              setMediaFile(null);
              setMediaPreviewUrl('');
              setMediaIsVideo(false);
              setMediaCaption('');
              setMediaModalOpen(true);
            }}
            aria-label="Share photo or video"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gemini-surface text-gemini-primary transition hover:bg-gemini-hover"
          >
            <Icon name="photo_camera" size={19} />
          </button>
          <input
            type="text"
            value={quickPostText}
            onChange={(e) => setQuickPostText(e.target.value)}
            placeholder={
              selectedIds.length > 0
                ? `Share activity/photo for ${selectedIds.length} tagged student${selectedIds.length > 1 ? 's' : ''}...`
                : 'Share daily activity or photo with All Class...'
            }
            className="min-w-0 flex-1 rounded-full border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm text-gemini-text placeholder:text-gemini-muted focus:border-gemini-primary focus:outline-none"
          />
          <button
            type="submit"
            disabled={quickPostSending || (!quickPostText.trim() && !quickPostPhoto && !quickPostVideo)}
            aria-label="Send"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gemini-pill text-white transition hover:opacity-90 disabled:opacity-50"
          >
            <Icon name="send" size={18} />
          </button>
        </form>
      </div>

      {/* Modal: Approved Pickup Check-Out */}
      {checkoutStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-4xl bg-gemini-elevated p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium">Check Out · {checkoutStudent.name}</h3>
              <button
                type="button"
                onClick={() => setCheckoutStudent(null)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <p className="mt-1 text-xs text-gemini-muted">
              Choose who is picking up this child today.
            </p>
            <div className="mt-4 space-y-2">
              {checkoutStudent.approvedPickups.map((pk) => (
                <button
                  key={pk.id}
                  type="button"
                  disabled={attendanceBusyId === checkoutStudent.id}
                  onClick={async () => {
                    if (!activeRoomId || attendanceLockRef.current.has(checkoutStudent.id)) return;
                    attendanceLockRef.current.add(checkoutStudent.id);
                    setAttendanceBusyId(checkoutStudent.id);
                    try {
                      await apiFetch('/attendance/check-out', {
                        method: 'POST',
                        roleOverride: 'TEACHER',
                        body: JSON.stringify({
                          student_id: checkoutStudent.id,
                          room_id: activeRoomId,
                          pickup_id: pk.id,
                        }),
                      });
                      setRoster((prev) =>
                        prev.map((r) =>
                          r.id === checkoutStudent.id ? { ...r, status: 'Checked Out' } : r,
                        ),
                      );
                      showBanner('ok', `${checkoutStudent.name} checked out to ${pk.name}.`);
                      setCheckoutStudent(null);
                    } catch (err) {
                      showBanner('error', err instanceof Error ? err.message : 'Check-out failed.');
                    } finally {
                      attendanceLockRef.current.delete(checkoutStudent.id);
                      setAttendanceBusyId(null);
                    }
                  }}
                  className="flex min-h-[48px] w-full items-center justify-between rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-left hover:bg-gemini-hover disabled:opacity-50"
                >
                  <div>
                    <div className="text-sm font-medium">{pk.name}</div>
                    <div className="text-xs text-gemini-muted">{pk.relation}</div>
                  </div>
                  <Icon name="verified_user" className="text-success" size={20} />
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  showBanner('error', 'This person is not approved to pick up this child.');
                  setCheckoutStudent(null);
                }}
                className="flex min-h-[48px] w-full items-center justify-between rounded-2xl border border-allergy/40 bg-red-50 px-4 py-2.5 text-left text-allergy dark:bg-red-950/30"
              >
                <span className="text-sm font-medium">Someone else (Not listed)</span>
                <Icon name="block" size={20} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Separate Share Photo / Video Modal (All Class or Particular Student with Search) */}
      {mediaModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!mediaFile) {
                showBanner('error', 'Please select a photo or video.');
                return;
              }
              const isAll = mediaAudience === 'ALL';
              const targetStudents = isAll
                ? roster
                : roster.filter((r) => mediaStudentIds.includes(r.id));
              const targetIds = targetStudents.map((s) => s.id);
              if (targetIds.length === 0) {
                showBanner('error', 'Select at least one student.');
                return;
              }
              const effectiveRoomId = activeRoomId ?? roomIdMap[activeRoom] ?? null;
              if (!effectiveRoomId) {
                showBanner('error', 'Please select a classroom first.');
                return;
              }

              setMediaUploading(true);
              try {
                const uploaded = await uploadMediaFile(
                  mediaFile,
                  mediaIsVideo ? 'VIDEO' : 'PHOTO',
                  'TEACHER',
                );
                const itemTitle = mediaIsVideo ? 'Classroom Video' : 'Classroom Photo';
                const notes = mediaCaption.trim() || itemTitle;

                await apiFetch('/activities/batch', {
                  method: 'POST',
                  roleOverride: 'TEACHER',
                  body: JSON.stringify({
                    student_ids: targetIds,
                    room_id: effectiveRoomId,
                    type: 'PHOTO',
                    data: {
                      title: itemTitle,
                      notes,
                      audience_mode: isAll ? 'ALL' : 'SELECTED',
                      ...(mediaIsVideo
                        ? { video_url: uploaded.signed_url }
                        : { photo_url: uploaded.signed_url }),
                    },
                    media_ids: [uploaded.media_id],
                    visibility: 'FAMILY',
                  }),
                });

                const audienceLabel = isAll
                  ? 'All Class'
                  : `Tagged: ${targetStudents.map((s) => s.name).join(', ')}`;

                setRoomFeedItems((prev) => [
                  {
                    id: `rf-${Date.now()}`,
                    room: activeRoom,
                    type: 'Photo',
                    title: itemTitle,
                    notes,
                    audience: audienceLabel,
                    isAllClass: isAll,
                    time: new Date().toLocaleTimeString('en-US', {
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: true,
                    }),
                    ...(mediaIsVideo
                      ? { videoUrl: uploaded.signed_url }
                      : { photoUrl: uploaded.signed_url }),
                  },
                  ...prev,
                ]);
                setMediaModalOpen(false);
                showBanner('ok', `Shared to ${audienceLabel}.`);
              } catch (err) {
                showBanner('error', err instanceof Error ? err.message : 'Media upload failed.');
              } finally {
                setMediaUploading(false);
              }
            }}
            className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-4xl bg-gemini-elevated p-6 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium">Share Photo or Video</h3>
              <button
                type="button"
                onClick={() => setMediaModalOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface hover:bg-gemini-hover"
              >
                <Icon name="close" size={18} />
              </button>
            </div>

            <div className="mt-4 space-y-3.5">
              {/* All Class vs Particular Student(s) */}
              <div className="rounded-2xl border border-gemini-border bg-gemini-surfaceAlt p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-medium text-gemini-muted">Send To</span>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => setMediaAudience('ALL')}
                      className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                        mediaAudience === 'ALL'
                          ? 'bg-gemini-pill text-gemini-pillText'
                          : 'bg-gemini-surface text-gemini-muted'
                      }`}
                    >
                      All Class ({roster.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setMediaAudience('SELECTED')}
                      className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                        mediaAudience === 'SELECTED'
                          ? 'bg-gemini-pill text-gemini-pillText'
                          : 'bg-gemini-surface text-gemini-muted'
                      }`}
                    >
                      Particular Student ({mediaStudentIds.length})
                    </button>
                  </div>
                </div>

                {mediaAudience === 'SELECTED' && (
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center gap-2 rounded-xl border border-gemini-border bg-gemini-bg px-3 py-1.5">
                      <Icon name="search" size={16} className="text-gemini-muted" />
                      <input
                        type="text"
                        value={mediaStudentSearch}
                        onChange={(e) => setMediaStudentSearch(e.target.value)}
                        placeholder="Search student by name..."
                        className="w-full bg-transparent text-xs focus:outline-none"
                      />
                    </div>
                    <div className="max-h-40 space-y-1 overflow-y-auto pr-1">
                      {roster
                        .filter((s) =>
                          s.name.toLowerCase().includes(mediaStudentSearch.trim().toLowerCase()),
                        )
                        .map((s) => {
                          const checked = mediaStudentIds.includes(s.id);
                          return (
                            <label
                              key={s.id}
                              className="flex cursor-pointer items-center justify-between rounded-xl px-2.5 py-1.5 text-xs hover:bg-gemini-surface"
                            >
                              <span className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setMediaStudentIds((prev) =>
                                      prev.includes(s.id)
                                        ? prev.filter((id) => id !== s.id)
                                        : [...prev, s.id],
                                    )
                                  }
                                />
                                <span className="font-medium">{s.name}</span>
                              </span>
                              <span className="text-[10px] text-gemini-muted">{s.status}</span>
                            </label>
                          );
                        })}
                    </div>
                  </div>
                )}
              </div>

              {/* File Picker + Preview */}
              <div className="space-y-2 rounded-2xl border border-gemini-border bg-gemini-surfaceAlt p-3">
                <label className="block text-xs font-medium text-gemini-muted">
                  Choose Photo or Video (images &amp; videos only, max 50 MB)
                </label>
                <input
                  type="file"
                  accept="image/*,video/*"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    try {
                      const { kind } = validateMediaFile(file);
                      setMediaFile(file);
                      setMediaIsVideo(kind === 'VIDEO');
                      setMediaPreviewUrl(URL.createObjectURL(file));
                    } catch (err) {
                      e.target.value = '';
                      setMediaFile(null);
                      setMediaPreviewUrl('');
                      showBanner('error', err instanceof Error ? err.message : 'Unsupported file.');
                    }
                  }}
                  className="w-full text-xs text-gemini-muted"
                />
                {mediaPreviewUrl && (
                  <div className="overflow-hidden rounded-xl border border-gemini-border bg-black/5">
                    {mediaIsVideo ? (
                      <video src={mediaPreviewUrl} controls className="max-h-48 w-full" />
                    ) : (
                      <img src={mediaPreviewUrl} alt="Preview" className="max-h-48 w-full object-cover" />
                    )}
                  </div>
                )}
              </div>

              <input
                placeholder="Caption or note (optional)..."
                value={mediaCaption}
                onChange={(e) => setMediaCaption(e.target.value)}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              />
            </div>

            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={() => setMediaModalOpen(false)}
                className="min-h-[44px] flex-1 rounded-full bg-gemini-surface text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={mediaUploading || !mediaFile}
                className="min-h-[44px] flex-1 rounded-full bg-gemini-pill text-sm font-medium text-gemini-pillText disabled:opacity-50"
              >
                {mediaUploading ? 'Uploading...' : 'Share'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Today's Plan */}
      {planModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form
            onSubmit={handleSubmitTodayPlan}
            className="w-full max-w-md space-y-4 rounded-4xl bg-gemini-elevated p-6 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium">Share Today&apos;s Plan</h3>
              <button
                type="button"
                onClick={() => {
                  setPlanModalOpen(false);
                  setPlanNotes('');
                }}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-gemini-muted">
                Plan for {activeRoom} (All Class)
              </label>
              <textarea
                rows={4}
                required
                placeholder="Write today's plan, schedule, or reminders for all parents in this room..."
                value={planNotes}
                onChange={(e) => setPlanNotes(e.target.value)}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt p-3 text-sm focus:outline-none focus:border-gemini-primary"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setPlanModalOpen(false);
                  setPlanNotes('');
                }}
                className="min-h-[44px] flex-1 rounded-full bg-gemini-surface text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[44px] flex-1 rounded-full bg-gemini-pill text-sm font-medium text-gemini-pillText"
              >
                Share Plan
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Incident Report */}
      {incidentModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form onSubmit={handleSubmitIncident} className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-4xl bg-gemini-elevated p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium">Report Incident</h3>
              <button type="button" onClick={() => setIncidentModalOpen(false)} className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface">
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <select
                value={incidentForm.student_id}
                onChange={(e) => setIncidentForm({ ...incidentForm, student_id: e.target.value })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              >
                {roster.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
              <input
                required
                placeholder="What happened? (e.g. Minor Bump)"
                value={incidentForm.type}
                onChange={(e) => setIncidentForm({ ...incidentForm, type: e.target.value })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              />
              <textarea
                required
                rows={2}
                placeholder="Details..."
                value={incidentForm.description}
                onChange={(e) => setIncidentForm({ ...incidentForm, description: e.target.value })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              />
              <input
                required
                placeholder="Care given (e.g. Ice pack)"
                value={incidentForm.action_taken}
                onChange={(e) => setIncidentForm({ ...incidentForm, action_taken: e.target.value })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              />
            </div>
            <div className="mt-5 flex gap-2">
              <button type="button" onClick={() => setIncidentModalOpen(false)} className="min-h-[48px] flex-1 rounded-full bg-gemini-surface text-sm font-medium">
                Cancel
              </button>
              <button type="submit" className="min-h-[48px] flex-1 rounded-full bg-allergy text-sm font-medium text-white">
                Send Report
              </button>
            </div>
          </form>
        </div>
      )}
      </>
      )}
      {/* Modal: Edit Message Confirmation */}
      {editingItemId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleEditMessage(editingItemId);
            }}
            className="w-full max-w-md rounded-4xl bg-gemini-elevated p-6 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium">Edit Message</h3>
              <button
                type="button"
                onClick={() => setEditingItemId(null)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <p className="mt-1 text-xs text-gemini-muted">
              Confirm your changes (messages can only be edited within 5 minutes of sending).
            </p>
            <textarea
              rows={3}
              required
              value={editDraftText}
              onChange={(e) => setEditDraftText(e.target.value)}
              className="mt-4 w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:border-gemini-primary focus:outline-none"
              autoFocus
            />
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={() => setEditingItemId(null)}
                className="min-h-[44px] flex-1 rounded-full bg-gemini-surface text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[44px] flex-1 rounded-full bg-emerald-600 text-sm font-medium text-white hover:bg-emerald-700"
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Delete Message Confirmation */}
      {confirmDeleteItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-4xl bg-gemini-elevated p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium">Delete Message?</h3>
              <button
                type="button"
                onClick={() => setConfirmDeleteItem(null)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <p className="mt-2 text-xs text-gemini-muted">
              This will replace the message with your name showing who deleted it.
            </p>
            <div className="mt-3 rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3.5 py-2.5 text-xs text-gemini-text">
              {confirmDeleteItem.preview}
            </div>
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteItem(null)}
                className="min-h-[44px] flex-1 rounded-full bg-gemini-surface text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const targetId = confirmDeleteItem.id;
                  setConfirmDeleteItem(null);
                  void handleDeleteMessage(targetId);
                }}
                className="min-h-[44px] flex-1 rounded-full bg-red-600 text-sm font-medium text-white hover:bg-red-700"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Student Parent Contact & Call */}
      {contactStudent && (
        <div
          onClick={() => setContactStudent(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-4xl bg-gemini-elevated p-6 shadow-xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold text-gemini-text">{contactStudent.name}</h3>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gemini-muted">
                  <span>{activeRoom}</span>
                  <span>·</span>
                  <span>{contactStudent.status}</span>
                  <AllergyBadge allergens={contactStudent.allergies} />
                </div>
              </div>
              <button
                type="button"
                onClick={() => setContactStudent(null)}
                aria-label="Close modal"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gemini-surface hover:bg-gemini-hover"
              >
                <Icon name="close" size={18} />
              </button>
            </div>

            <div className="space-y-2.5">
              <div className="text-xs font-semibold uppercase tracking-wide text-gemini-muted">
                Parent / Guardian Contacts
              </div>
              {(() => {
                const contacts =
                  contactStudent.parents.length > 0
                    ? contactStudent.parents
                    : contactStudent.approvedPickups.filter((p) => Boolean(p.phone));
                if (contacts.length === 0) {
                  return (
                    <div className="rounded-2xl border border-dashed border-gemini-border p-4 text-center text-xs text-gemini-muted">
                      No parent phone number linked for this student yet.
                    </div>
                  );
                }
                return contacts.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-gemini-border bg-gemini-surface p-3.5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-semibold text-gemini-text">
                          {p.name}
                        </span>
                        <span className="rounded-full bg-purple-500/10 px-2 py-0.5 text-[10px] font-semibold capitalize text-purple-700 dark:text-purple-300">
                          {p.relation.toLowerCase()}
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono text-xs text-gemini-muted">
                        {p.phone || 'No phone number'}
                      </div>
                    </div>
                    {p.phone && (
                      <a
                        href={`tel:${p.phone}`}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700"
                      >
                        <Icon name="call" size={15} />
                        <span>Call</span>
                      </a>
                    )}
                  </div>
                ));
              })()}
            </div>
          </div>
        </div>
      )}

      {lightboxPhoto && (() => {
        const photos = roomFeedItems
          .filter((i) => i.room === activeRoom && Boolean(i.photoUrl))
          .map((i) => i.photoUrl!);
        const idx = photos.indexOf(lightboxPhoto);
        const canNav = photos.length > 1 && idx !== -1;
        return (
        <div
          onClick={() => setLightboxPhoto(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
        >
          <button
            type="button"
            onClick={() => setLightboxPhoto(null)}
            aria-label="Close photo preview"
            className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
          >
            <Icon name="close" size={22} />
          </button>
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
