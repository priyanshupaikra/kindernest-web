'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import React, { useEffect, useRef, useState } from 'react';
import { apiFetch, getSession, setSession } from '../lib/api';
import { useRealtimeSync } from '../lib/useRealtimeSync';
import { Icon } from './Icon';
import { useTheme } from './Providers';

export interface StudioAction {
  id: string;
  label: string;
  icon: string;
  iconColor?: string;
  badge?: string;
  onClick?: () => void;
}

export interface CollapsedNavItem {
  id: string;
  label: string;
  icon: string;
  active?: boolean;
  onClick?: () => void;
}

interface NotebookShellProps {
  portalName: string;
  roleBadge: string;
  searchPlaceholder?: string;
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  viewMode?: 'grid' | 'list';
  onViewModeChange?: (mode: 'grid' | 'list') => void;
  leftTitle?: string;
  leftRail?: React.ReactNode;
  leftFooter?: React.ReactNode;
  leftCollapsedItems?: CollapsedNavItem[];
  rightTitle?: string;
  hideRightHeaderIcon?: boolean;
  rightBanner?: React.ReactNode;
  studioActions?: StudioAction[];
  rightExtra?: React.ReactNode;
  studioColumns?: 1 | 2;
  promptPlaceholder?: string;
  onPromptSubmit?: (text: string) => void;
  sourceCountLabel?: string;
  flush?: boolean;
  playfulFont?: boolean;
  onOpenAcademySettings?: () => void;
  children: React.ReactNode;
}

const PORTALS = [
  { href: '/', label: 'All Portals', icon: 'dashboard', desc: 'Portal Launcher' },
  { href: '/admin', label: 'Admin Portal', icon: 'admin_panel_settings', desc: 'Director & Billing' },
  { href: '/teacher', label: 'Teacher', icon: 'school', desc: 'Classroom Floor' },
  { href: '/family', label: 'Family Portal', icon: 'family_restroom', desc: 'Parent & Student' },
  { href: '/kiosk', label: 'Front-Desk Kiosk', icon: 'qr_code_scanner', desc: 'Check-In / Out' },
];

export function NotebookShell({
  portalName,
  roleBadge,
  searchPlaceholder = 'Search...',
  searchValue = '',
  onSearchChange,
  viewMode = 'grid',
  onViewModeChange,
  leftTitle = 'Sources',
  leftRail,
  leftFooter,
  leftCollapsedItems,
  rightTitle = 'Studio',
  hideRightHeaderIcon = false,
  rightBanner,
  studioActions,
  rightExtra,
  studioColumns = 2,
  promptPlaceholder = 'Ask or run a quick action...',
  onPromptSubmit,
  sourceCountLabel,
  flush = false,
  playfulFont = false,
  onOpenAcademySettings,
  children,
}: NotebookShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { theme, dark, setTheme, toggleDark } = useTheme();
  const [leftOpen, setLeftOpen] = useState(true);
  const [railTooltip, setRailTooltip] = useState<{
    label: string;
    top: number;
    side: 'left' | 'right';
    x: number;
  } | null>(null);
  const [mobileDrawer, setMobileDrawer] = useState<null | 'left' | 'right'>(null);
  useRealtimeSync(true);
  const [openMenu, setOpenMenu] = useState<null | 'portal' | 'settings' | 'apps' | 'avatar' | 'bell'>(null);
  const [usageModalOpen, setUsageModalOpen] = useState(false);
  const [userSettingsOpen, setUserSettingsOpen] = useState(false);
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);
  const [editFieldKey, setEditFieldKey] = useState<'email' | 'phone' | null>(null);
  const [editFieldValue, setEditFieldValue] = useState('');
  const [profileEmail, setProfileEmail] = useState('');
  const [profilePhone, setProfilePhone] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  const [editFeedback, setEditFeedback] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPwd, setShowCurrentPwd] = useState(false);
  const [showNewPwd, setShowNewPwd] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const [promptText, setPromptText] = useState('');
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [schoolName, setSchoolName] = useState<string | null>(null);
  const [schoolLogoUrl, setSchoolLogoUrl] = useState<string | null>(null);
  const [schoolTagline, setSchoolTagline] = useState<string>('Learn • Play • Grow');
  const [academyInfo, setAcademyInfo] = useState<{
    schoolName?: string | null;
    branchName?: string | null;
    logoUrl?: string;
    tagline?: string;
    ownerName?: string;
    ownerSignatureUrl?: string;
    email?: string;
    phone?: string;
    website?: string;
    address?: string;
    academicYear?: string;
  }>({});
  const [academyModalOpen, setAcademyModalOpen] = useState(false);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [hasReturnSession, setHasReturnSession] = useState(false);
  const [subStatus, setSubStatus] = useState<{
    read_only: boolean;
    status: string;
    expires_at: string | null;
    seat_limit: number;
    seats_used: number;
  } | null>(null);
  const [broadcasts, setBroadcasts] = useState<Array<{ id: string; title?: string; body?: string; sender_name?: string }>>([]);
  const headerRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const session = getSession();
    setIsSuperAdmin(session.role === 'HQ_SUPER_ADMIN');
    setHasReturnSession(
      session.role !== 'BRANCH_ADMIN' && Boolean(window.localStorage.getItem('xorbay_return_session')),
    );
    if (session.token && pathname !== '/super-admin' && pathname !== '/login') {
      apiFetch<{
        read_only: boolean;
        status: string;
        expires_at: string | null;
        seat_limit: number;
        seats_used: number;
      }>('/subscription/status')
        .then((res) => setSubStatus(res))
        .catch(() => {});
    }
    if (session.fullName) {
      setDisplayName(session.fullName);
    }
    if (session.token) {
      apiFetch<{
        user?: { fullName?: string; email?: string | null; phone?: string | null };
        organization_name?: string | null;
        branch_name?: string | null;
        feature_flags?: {
          logo_url?: string;
          tagline?: string;
          owner_name?: string;
          owner_signature_url?: string;
          email?: string;
          phone?: string;
          website?: string;
          address?: string;
          academic_year?: string;
        };
      }>('/me')
        .then((me) => {
          if (me?.user?.fullName) {
            setDisplayName(me.user.fullName);
            setSession({ fullName: me.user.fullName });
          }
          if (me?.user?.email) setProfileEmail(me.user.email);
          if (me?.user?.phone) setProfilePhone(me.user.phone);
          if (me?.organization_name) {
            setSchoolName(me.organization_name);
          }
          if (me?.feature_flags?.logo_url) {
            setSchoolLogoUrl(me.feature_flags.logo_url);
          }
          if (me?.feature_flags?.tagline) {
            setSchoolTagline(me.feature_flags.tagline);
          }
          setAcademyInfo({
            schoolName: me?.organization_name,
            branchName: me?.branch_name,
            logoUrl: me?.feature_flags?.logo_url,
            tagline: me?.feature_flags?.tagline,
            ownerName: me?.feature_flags?.owner_name,
            ownerSignatureUrl: me?.feature_flags?.owner_signature_url,
            email: me?.feature_flags?.email,
            phone: me?.feature_flags?.phone,
            website: me?.feature_flags?.website,
            address: me?.feature_flags?.address,
            academicYear: me?.feature_flags?.academic_year,
          });
        })
        .catch(() => undefined);
    }
    if (session.token) {
      apiFetch<{ broadcasts: Array<{ id: string; title?: string; body?: string; sender_name?: string }> }>('/broadcasts')
        .then((res) => setBroadcasts(res.broadcasts ?? []))
        .catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (headerRef.current && !headerRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const handleLogout = () => {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem('xorbay_session');
      window.localStorage.removeItem('xorbay_return_session');
    }
    setOpenMenu(null);
    router.push('/login');
  };

  const hasRightPanel = Boolean(studioActions || rightExtra || rightBanner);

  const handlePrompt = (e: React.FormEvent) => {
    e.preventDefault();
    if (!promptText.trim() || !onPromptSubmit) return;
    onPromptSubmit(promptText.trim());
    setPromptText('');
  };

  const initials = displayName
    ? displayName
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((w) => w[0]?.toUpperCase() ?? '')
        .join('')
    : 'XP';

  const portalHome =
    roleBadge === 'Super Admin'
      ? '/super-admin'
      : roleBadge === 'Admin'
        ? '/admin'
        : roleBadge === 'Teacher' || roleBadge === 'Staff'
          ? '/teacher'
          : roleBadge === 'Parent'
            ? '/family'
            : '/login';

  return (
    <div
      className={`flex flex-col bg-gemini-bg text-gemini-text ${
        flush ? 'h-screen overflow-hidden' : 'min-h-screen lg:h-screen lg:overflow-hidden'
      } ${playfulFont ? 'portal-playful-font' : ''}`}
    >
      {/* Top Header */}
      <header ref={headerRef} className="sticky top-0 z-30 flex h-16 items-center justify-between gap-2 border-b border-gemini-border bg-gemini-bg/95 px-3 backdrop-blur-sm sm:gap-3 sm:px-4 md:px-6">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <Link href={portalHome} className="flex shrink-0 items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center overflow-hidden rounded-full">
              {schoolLogoUrl && roleBadge !== 'Super Admin' ? (
                <img
                  src={schoolLogoUrl}
                  alt={schoolName || portalName}
                  onError={() => setSchoolLogoUrl(null)}
                  className="h-9 w-9 rounded-full object-cover"
                />
              ) : (
                <img
                  src="/icons/app_icon.png"
                  alt="Kindernest"
                  className="h-9 w-9 rounded-xl object-contain"
                />
              )}
            </span>
            <div className="flex flex-col">
              <span className="google-sans-flex max-w-[180px] truncate text-base font-bold leading-tight tracking-tight text-gemini-text sm:max-w-none">
                {roleBadge === 'Super Admin' ? 'Kindernest' : schoolName || portalName}
              </span>
              <span className="text-[10px] font-semibold uppercase tracking-wider text-gemini-muted">
                {roleBadge === 'Super Admin' ? 'Learn • Play • Grow' : schoolTagline}
              </span>
            </div>
          </Link>
        </div>

        {/* Center Pill Search (Desktop/Tablet) */}
        {onSearchChange && (
          <div className="hidden max-w-md flex-1 md:block">
            <div className="flex items-center gap-2.5 rounded-full border border-gemini-border bg-gemini-surfaceAlt px-4 py-2 focus-within:border-gemini-primary">
              <Icon name="search" className="text-gemini-muted" size={18} />
              <input
                type="text"
                value={searchValue}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder={searchPlaceholder}
                className="w-full bg-transparent text-sm text-gemini-text placeholder:text-gemini-muted focus:outline-none"
              />
            </div>
          </div>
        )}

        {/* Right Controls */}
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          {onViewModeChange && (
            <div className="hidden items-center rounded-full border border-gemini-border bg-gemini-surfaceAlt p-0.5 sm:flex">
              <button
                type="button"
                onClick={() => onViewModeChange('grid')}
                className={`flex h-8 w-9 items-center justify-center rounded-full transition ${
                  viewMode === 'grid' ? 'bg-gemini-elevated shadow-sm' : 'text-gemini-muted'
                }`}
                aria-label="Grid view"
              >
                <Icon name="grid_view" size={18} />
              </button>
              <button
                type="button"
                onClick={() => onViewModeChange('list')}
                className={`flex h-8 w-9 items-center justify-center rounded-full transition ${
                  viewMode === 'list' ? 'bg-gemini-elevated shadow-sm' : 'text-gemini-muted'
                }`}
                aria-label="List view"
              >
                <Icon name="view_list" size={18} />
              </button>
            </div>
          )}

          {/* Quick Light / Dark Theme Toggle */}
          <button
            type="button"
            onClick={toggleDark}
            className="flex h-9 w-9 items-center justify-center rounded-xl text-gemini-muted transition hover:bg-gemini-hover hover:text-gemini-text"
            title={dark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            aria-label={dark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          >
            <Icon name={dark ? 'light_mode' : 'dark_mode'} size={20} />
          </button>

          {/* In-App Notification Bell */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'bell' ? null : 'bell'))}
              className="relative flex h-9 w-9 items-center justify-center rounded-xl text-gemini-muted transition hover:bg-gemini-hover hover:text-gemini-text"
              aria-label="Notifications"
            >
              <Icon name="notifications" size={20} />
              {broadcasts.length > 0 && (
                <span className="font-mono absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-rose-500 text-[10px] font-bold text-white">
                  {broadcasts.length > 9 ? '9+' : broadcasts.length}
                </span>
              )}
            </button>
            {openMenu === 'bell' && (
              <div className="absolute right-0 mt-2 max-h-80 w-72 overflow-y-auto rounded-3xl border border-gemini-border bg-gemini-elevated p-3 shadow-lg">
                <div className="mb-2 text-xs font-medium text-gemini-muted">Notifications</div>
                {broadcasts.length === 0 ? (
                  <div className="py-4 text-center text-xs text-gemini-muted">No announcements yet.</div>
                ) : (
                  <div className="space-y-2">
                    {broadcasts.slice(0, 6).map((b) => (
                      <div key={b.id} className="rounded-2xl bg-gemini-surface p-3 text-xs">
                        <div className="font-medium text-gemini-text">{b.title || 'Announcement'}</div>
                        <div className="mt-0.5 text-gemini-muted">{b.body}</div>
                        {b.sender_name && (
                          <div className="mt-1 text-[10px] text-gemini-muted">From {b.sender_name}</div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {hasReturnSession && (
            <button
              type="button"
              onClick={() => {
                const raw = window.localStorage.getItem('xorbay_return_session');
                window.localStorage.removeItem('xorbay_return_session');
                if (!raw) return;
                const { returnTo, ...adminSession } = JSON.parse(raw);
                window.localStorage.setItem('xorbay_session', JSON.stringify(adminSession));
                window.location.href = returnTo || '/admin';
              }}
              className="inline-flex items-center gap-1 rounded-full border border-gemini-primary/40 bg-gemini-pill px-3 py-1 text-xs font-medium text-gemini-pillText transition hover:opacity-90"
            >
              <Icon name="arrow_back" size={14} />
              <span>Back to Admin</span>
            </button>
          )}

          {isSuperAdmin && roleBadge !== 'Super Admin' && (
            <Link
              href="/super-admin"
              className="inline-flex items-center gap-1 rounded-full border border-gemini-primary/40 bg-gemini-pill px-3 py-1 text-xs font-medium text-gemini-pillText transition hover:opacity-90"
            >
              <Icon name="arrow_back" size={14} />
              <span>Super Admin</span>
            </Link>
          )}

          <span className="hidden rounded-lg border border-gemini-border bg-gemini-surface px-2.5 py-1 text-xs font-medium sm:inline-block">
            {roleBadge}
          </span>

          {/* User Avatar Ring & Account Menu */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'avatar' ? null : 'avatar'))}
              className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-gemini-primary bg-gemini-pill text-xs font-semibold text-gemini-pillText transition hover:opacity-90 sm:h-9 sm:w-9"
              aria-label="Account menu"
            >
              {initials}
            </button>
            {openMenu === 'avatar' && (
              <div className="absolute right-0 mt-2 w-56 rounded-3xl border border-gemini-border bg-gemini-elevated p-2 shadow-lg">
                <div className="px-3 py-2 text-xs text-gemini-muted">
                  <div className="font-medium text-gemini-text">{displayName || roleBadge}</div>
                  <div>{roleBadge}</div>
                </div>
                <div className="my-1 border-t border-gemini-border" />
                {roleBadge !== 'Super Admin' && (
                  <button
                    type="button"
                    onClick={() => {
                      setAcademyModalOpen(true);
                      setOpenMenu(null);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-2xl px-3 py-2 text-sm hover:bg-gemini-hover"
                  >
                    <Icon name="school" size={18} />
                    <span>School Details</span>
                  </button>
                )}
                {onOpenAcademySettings && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenAcademySettings();
                      setOpenMenu(null);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-2xl px-3 py-2 text-sm hover:bg-gemini-hover"
                  >
                    <Icon name="settings" size={18} />
                    <span>Academy Settings</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setPasswordFeedback(null);
                    setCurrentPassword('');
                    setNewPassword('');
                    setConfirmPassword('');
                    setChangePasswordOpen(true);
                    setOpenMenu(null);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-2xl px-3 py-2 text-sm hover:bg-gemini-hover"
                >
                  <Icon name="lock_reset" size={18} />
                  <span>Change Password</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setUserSettingsOpen(true);
                    setOpenMenu(null);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-2xl px-3 py-2 text-sm hover:bg-gemini-hover"
                >
                  <Icon name="tune" size={18} />
                  <span>User Settings</span>
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="flex w-full items-center gap-2.5 rounded-2xl px-3 py-2 text-sm text-allergy hover:bg-gemini-hover"
                >
                  <Icon name="logout" size={18} />
                  <span>Log out</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Mobile Search & Drawer Toggles (< xl) */}
      {(onSearchChange || leftRail || hasRightPanel) && (
        <div className="flex flex-col gap-2 px-3 pb-2 md:px-6 xl:hidden">
          {onSearchChange && (
            <div className="flex items-center gap-2 rounded-full border border-gemini-border bg-gemini-surfaceAlt px-3.5 py-2 md:hidden">
              <Icon name="search" className="text-gemini-muted" size={18} />
              <input
                type="text"
                value={searchValue}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder={searchPlaceholder}
                className="w-full bg-transparent text-sm text-gemini-text placeholder:text-gemini-muted focus:outline-none"
              />
            </div>
          )}

          {(leftRail || hasRightPanel) && (
            <div className="flex items-center gap-2">
              {leftRail && (
                <button
                  type="button"
                  onClick={() => setMobileDrawer('left')}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-gemini-surface px-3 py-2 text-xs font-medium hover:bg-gemini-hover lg:hidden"
                >
                  <Icon name="menu_open" size={16} />
                  <span>{leftTitle}</span>
                </button>
              )}
              {hasRightPanel && (
                <button
                  type="button"
                  onClick={() => setMobileDrawer('right')}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-gemini-surface px-3 py-2 text-xs font-medium hover:bg-gemini-hover xl:hidden"
                >
                  <Icon name="auto_awesome" size={16} className="text-gemini-primary" />
                  <span>{rightTitle}</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Main 3-Column NotebookLM Workspace */}
      <div
        className={`mx-auto flex w-full max-w-[1600px] flex-1 gap-4 px-3 pb-4 pt-1 sm:px-4 md:px-6 ${
          flush ? 'min-h-0 overflow-hidden' : 'lg:min-h-0 lg:overflow-hidden'
        }`}
      >
        {/* Desktop Left Rail */}
        {leftRail && (
          <aside
            className={`hidden flex-col rounded-3xl border border-gemini-border bg-gemini-surface shadow-[var(--card-shadow)] transition-all lg:flex lg:min-h-0 ${
              leftOpen ? 'w-72 p-4' : 'w-16 items-center p-2.5'
            }`}
          >
            <div className={`mb-3 flex w-full shrink-0 items-center ${leftOpen ? 'justify-between' : 'justify-center'}`}>
              {leftOpen && <h2 className="text-sm font-medium text-gemini-text">{leftTitle}</h2>}
              <button
                type="button"
                onClick={() => {
                  setLeftOpen((v) => !v);
                  setRailTooltip(null);
                }}
                onMouseEnter={(e) => {
                  if (leftOpen) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  setRailTooltip({ label: `Expand ${leftTitle}`, top: rect.top + rect.height / 2, side: 'left', x: rect.right + 10 });
                }}
                onMouseLeave={() => setRailTooltip(null)}
                className="flex h-8 w-8 items-center justify-center rounded-full text-gemini-muted hover:bg-gemini-hover"
                aria-label="Toggle left panel"
              >
                <Icon name="dock_to_right" size={18} />
              </button>
            </div>
            {leftOpen ? (
              <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden pr-1.5">
                <div className="flex-1">{leftRail}</div>
                {leftFooter && <div className="mt-4 pt-2">{leftFooter}</div>}
              </div>
            ) : (
              leftCollapsedItems && (
                <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-1.5 overflow-y-auto overflow-x-hidden py-1">
                  {leftCollapsedItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={item.onClick}
                      onMouseEnter={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        setRailTooltip({ label: item.label, top: rect.top + rect.height / 2, side: 'left', x: rect.right + 10 });
                      }}
                      onMouseLeave={() => setRailTooltip(null)}
                      aria-label={item.label}
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl transition ${
                        item.active
                          ? 'bg-gemini-pill text-gemini-pillText'
                          : 'text-gemini-text hover:bg-gemini-hover'
                      }`}
                    >
                      <Icon name={item.icon} size={19} />
                    </button>
                  ))}
                </div>
              )
            )}
          </aside>
        )}

        {/* Center Canvas */}
        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-3xl border border-gemini-border bg-gemini-elevated shadow-[var(--card-shadow)]">
          {subStatus?.read_only && pathname !== '/super-admin' && (
            <div
              role="alert"
              className={`flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5 text-xs font-medium ${
                isSuperAdmin
                  ? 'border-gemini-border bg-gemini-pill/40 text-gemini-pillText'
                  : 'border-amber-500/30 bg-amber-500/15 text-amber-800 dark:text-amber-200'
              }`}
            >
              <div className="flex items-center gap-2">
                <Icon name={isSuperAdmin ? 'admin_panel_settings' : 'lock'} size={16} />
                <span>
                  {isSuperAdmin
                    ? 'School plan is expired (Read-Only for school users) — Super Admin full edit access is active.'
                    : 'Plan Expired — Read-Only Mode. Editing is temporarily closed until renewed by Super Admin.'}
                </span>
              </div>
              <span className="font-mono text-[11px] opacity-80">
                {subStatus.seats_used}/{subStatus.seat_limit} seats
              </span>
            </div>
          )}
          <div
            className={
              flush
                ? 'flex min-h-0 flex-1 flex-col overflow-hidden'
                : 'min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-3.5 sm:p-5 md:p-6'
            }
          >
            {children}
          </div>

          {onPromptSubmit && (
            <form onSubmit={handlePrompt} className="px-3.5 pb-3.5 pt-2 sm:px-5 sm:pb-5 md:px-6 md:pb-6">
              <div className="mx-auto flex max-w-3xl items-center gap-2.5 rounded-full border border-gemini-border bg-gemini-surfaceAlt px-3.5 py-2 shadow-sm focus-within:border-gemini-primary sm:gap-3 sm:px-4 sm:py-2.5">
                <Icon name="tune" className="text-gemini-muted" size={18} />
                <input
                  type="text"
                  value={promptText}
                  onChange={(e) => setPromptText(e.target.value)}
                  placeholder={promptPlaceholder}
                  className="min-w-0 flex-1 bg-transparent text-sm text-gemini-text placeholder:text-gemini-muted focus:outline-none"
                />
                {sourceCountLabel && (
                  <span className="hidden text-xs text-gemini-muted sm:inline">
                    {sourceCountLabel}
                  </span>
                )}
                <button
                  type="submit"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gemini-hover text-gemini-text transition hover:bg-gemini-pill hover:text-gemini-pillText"
                  aria-label="Submit"
                >
                  <Icon name="arrow_upward" size={18} />
                </button>
              </div>
              <p className="mt-2 text-center text-[11px] text-gemini-muted">
                Kindernest
              </p>
            </form>
          )}
        </main>

        {/* Desktop Right Quick Actions Rail (always collapsed, icon-only) */}
        {hasRightPanel && studioActions && (
          <aside className="hidden w-16 flex-col items-center rounded-3xl border border-gemini-border bg-gemini-surface p-2.5 shadow-[var(--card-shadow)] xl:flex xl:min-h-0">
            {!hideRightHeaderIcon && (
              <div className="mb-3 flex h-8 w-full shrink-0 items-center justify-center text-gemini-primary" title={rightTitle}>
                <Icon name="bolt" size={18} />
              </div>
            )}
            <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-2 overflow-y-auto overflow-x-hidden py-1">
              {studioActions.map((act) => (
                <button
                  key={act.id}
                  type="button"
                  onClick={act.onClick}
                  onMouseEnter={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    setRailTooltip({
                      label: act.label,
                      top: rect.top + rect.height / 2,
                      side: 'right',
                      x: window.innerWidth - rect.left + 10,
                    });
                  }}
                  onMouseLeave={() => setRailTooltip(null)}
                  aria-label={act.label}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-gemini-border bg-gemini-elevated transition hover:bg-gemini-hover"
                >
                  <Icon
                    name={act.icon}
                    size={18}
                    className={act.iconColor || 'text-gemini-primary'}
                  />
                </button>
              ))}
            </div>
          </aside>
        )}
      </div>

      {/* Mobile Slide-Over Drawer for Sources / Studio */}
      {mobileDrawer && (
        <div className="fixed inset-0 z-50 flex bg-black/40 xl:hidden">
          <div
            className={`flex h-full w-80 max-w-[85vw] flex-col bg-gemini-surface p-4 shadow-xl ${
              mobileDrawer === 'right' ? 'ml-auto' : ''
            }`}
          >
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-medium">
                {mobileDrawer === 'left' ? leftTitle : rightTitle}
              </h2>
              <button
                type="button"
                onClick={() => setMobileDrawer(null)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-elevated"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <div
              className="flex-1 space-y-3 overflow-y-auto"
              onClick={() => setMobileDrawer(null)}
            >
              {mobileDrawer === 'left' ? (
                leftRail
              ) : (
                <>
                  {rightBanner}
                  {studioActions && (
                    <div className={studioColumns === 1 ? 'grid grid-cols-1 gap-2' : 'grid grid-cols-2 gap-2.5'}>
                      {studioActions.map((act) => (
                        <button
                          key={act.id}
                          type="button"
                          onClick={act.onClick}
                          className={
                            studioColumns === 1
                              ? 'flex items-center gap-2.5 rounded-2xl border border-gemini-border bg-gemini-elevated px-3.5 py-2.5 text-left'
                              : 'flex flex-col items-start gap-1.5 rounded-2xl border border-gemini-border bg-gemini-elevated p-3 text-left'
                          }
                        >
                          <Icon
                            name={act.icon}
                            size={18}
                            className={act.iconColor || 'text-gemini-primary'}
                          />
                          <span className="text-xs font-medium">{act.label}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  {rightExtra}
                </>
              )}
            </div>
          </div>
          <div className="flex-1" onClick={() => setMobileDrawer(null)} />
        </div>
      )}

      {/* User Settings Modal */}
      {userSettingsOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-4xl bg-gemini-elevated p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium">User Settings</h3>
              <button
                type="button"
                onClick={() => setUserSettingsOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface hover:bg-gemini-hover"
              >
                <Icon name="close" size={18} />
              </button>
            </div>

            <div className="mt-5 space-y-5">
              <div>
                <div className="text-xs font-medium text-gemini-muted">Appearance</div>
                <div className="mt-2 grid grid-cols-3 gap-1.5 rounded-full bg-gemini-surface p-1">
                  {(
                    [
                      { id: 'light', label: 'Light', icon: 'light_mode' },
                      { id: 'dark', label: 'Dark', icon: 'dark_mode' },
                      { id: 'system', label: 'System', icon: 'contrast' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setTheme(opt.id)}
                      className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-full text-xs font-medium transition ${
                        theme === opt.id
                          ? 'bg-gemini-pill text-gemini-pillText shadow-sm'
                          : 'text-gemini-muted hover:text-gemini-text'
                      }`}
                    >
                      <Icon name={opt.icon} size={16} />
                      <span>{opt.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between rounded-2xl bg-gemini-surface p-4">
                <div>
                  <div className="text-sm font-medium">Notifications</div>
                  <div className="text-xs text-gemini-muted">Receive updates & alerts</div>
                </div>
                <button
                  type="button"
                  onClick={() => setNotificationsEnabled((v) => !v)}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                    notificationsEnabled
                      ? 'bg-gemini-pill text-gemini-pillText'
                      : 'bg-gemini-elevated text-gemini-muted'
                  }`}
                >
                  {notificationsEnabled ? 'On' : 'Off'}
                </button>
              </div>

              <div className="rounded-2xl bg-gemini-surface p-4 text-xs space-y-2.5">
                <div>
                  <div className="text-gemini-muted">Signed in as</div>
                  <div className="mt-1 text-sm font-medium text-gemini-text">
                    {displayName || roleBadge}
                  </div>
                  <div className="text-gemini-muted">{roleBadge}</div>
                </div>
                <div className="flex items-center justify-between gap-2 border-t border-gemini-border pt-2">
                  <div className="min-w-0">
                    <div className="text-gemini-muted">Email</div>
                    <div className="truncate font-medium text-gemini-text">{profileEmail || 'Not set'}</div>
                  </div>
                  <button
                    type="button"
                    aria-label="Edit Email"
                    onClick={() => {
                      setEditFieldKey('email');
                      setEditFieldValue(profileEmail);
                      setEditFeedback(null);
                    }}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-gemini-primary hover:bg-gemini-hover"
                  >
                    <Icon name="edit" size={16} />
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2 border-t border-gemini-border pt-2">
                  <div className="min-w-0">
                    <div className="text-gemini-muted">Phone</div>
                    <div className="truncate font-medium text-gemini-text">{profilePhone || 'Not set'}</div>
                  </div>
                  <button
                    type="button"
                    aria-label="Edit Phone"
                    onClick={() => {
                      setEditFieldKey('phone');
                      setEditFieldValue(profilePhone);
                      setEditFeedback(null);
                    }}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-gemini-primary hover:bg-gemini-hover"
                  >
                    <Icon name="edit" size={16} />
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setUserSettingsOpen(false);
                  setPasswordFeedback(null);
                  setCurrentPassword('');
                  setNewPassword('');
                  setConfirmPassword('');
                  setChangePasswordOpen(true);
                }}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full border border-gemini-border bg-gemini-surface text-xs font-semibold text-gemini-text transition hover:bg-gemini-hover"
              >
                <Icon name="lock_reset" size={16} />
                <span>Change Password</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Email / Phone Modal */}
      {editFieldKey && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setEditFeedback(null);
              const val = editFieldValue.trim();
              if (!val) {
                setEditFeedback({ type: 'error', text: `${editFieldKey === 'email' ? 'Email' : 'Phone'} is required.` });
                return;
              }
              setEditBusy(true);
              try {
                await apiFetch('/me', {
                  method: 'PATCH',
                  body: JSON.stringify({ [editFieldKey]: val }),
                });
                if (editFieldKey === 'email') setProfileEmail(val);
                else setProfilePhone(val);
                setEditFieldKey(null);
              } catch (err) {
                setEditFeedback({
                  type: 'error',
                  text: err instanceof Error ? err.message : 'Unable to update.',
                });
              } finally {
                setEditBusy(false);
              }
            }}
            className="w-full max-w-sm space-y-3 rounded-3xl border border-gemini-border bg-gemini-elevated p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-gemini-text">
                Edit {editFieldKey === 'email' ? 'Email' : 'Phone'}
              </h3>
              <button
                type="button"
                onClick={() => setEditFieldKey(null)}
                className="flex h-8 w-8 items-center justify-center rounded-full text-gemini-muted hover:bg-gemini-hover"
              >
                <Icon name="close" size={16} />
              </button>
            </div>
            {editFeedback && (
              <div className="rounded-2xl bg-red-500/15 px-3 py-2 text-xs font-medium text-red-700 dark:text-red-300">
                {editFeedback.text}
              </div>
            )}
            <input
              required
              type={editFieldKey === 'email' ? 'email' : 'tel'}
              placeholder={editFieldKey === 'email' ? 'Email' : 'Phone'}
              value={editFieldValue}
              onChange={(e) => setEditFieldValue(e.target.value)}
              className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3.5 py-2.5 text-sm focus:outline-none"
            />
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditFieldKey(null)}
                className="rounded-full border border-gemini-border px-4 py-2 text-xs font-medium text-gemini-text hover:bg-gemini-hover"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={editBusy}
                className="rounded-full bg-gemini-pill px-4 py-2 text-xs font-semibold text-gemini-pillText disabled:opacity-50"
              >
                {editBusy ? 'Saving...' : 'Save'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Change Password Modal */}
      {changePasswordOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setPasswordFeedback(null);
              if (newPassword.length < 6) {
                setPasswordFeedback({ type: 'error', text: 'New password must be at least 6 characters.' });
                return;
              }
              if (newPassword !== confirmPassword) {
                setPasswordFeedback({ type: 'error', text: 'New passwords do not match.' });
                return;
              }
              setPasswordBusy(true);
              try {
                await apiFetch('/auth/change-password', {
                  method: 'POST',
                  body: JSON.stringify({
                    ...(currentPassword ? { current_password: currentPassword } : {}),
                    new_password: newPassword,
                  }),
                });
                setPasswordFeedback({ type: 'ok', text: 'Password updated successfully.' });
                setCurrentPassword('');
                setNewPassword('');
                setConfirmPassword('');
              } catch (err) {
                setPasswordFeedback({
                  type: 'error',
                  text: err instanceof Error ? err.message : 'Unable to change password.',
                });
              } finally {
                setPasswordBusy(false);
              }
            }}
            className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-4xl bg-gemini-elevated p-6 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium">Change Password</h3>
              <button
                type="button"
                onClick={() => setChangePasswordOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface hover:bg-gemini-hover"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <p className="mt-1 text-xs text-gemini-muted">
              Update the password for {displayName || roleBadge}.
            </p>

            {passwordFeedback && (
              <div
                className={`mt-3 rounded-2xl px-3.5 py-2.5 text-xs font-medium ${
                  passwordFeedback.type === 'ok'
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-red-500/15 text-red-700 dark:text-red-300'
                }`}
              >
                {passwordFeedback.text}
              </div>
            )}

            <div className="mt-4 space-y-3">
              <div className="relative">
                <input
                  type={showCurrentPwd ? 'text' : 'password'}
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Current password"
                  className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 pr-10 text-sm focus:border-gemini-primary focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowCurrentPwd((v) => !v)}
                  aria-label="Toggle current password visibility"
                  className="absolute right-3 top-2.5 text-gemini-muted hover:text-gemini-text"
                >
                  <Icon name={showCurrentPwd ? 'visibility_off' : 'visibility'} size={18} />
                </button>
              </div>
              <div className="relative">
                <input
                  type={showNewPwd ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="New password (min 6 characters)"
                  className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 pr-10 text-sm focus:border-gemini-primary focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPwd((v) => !v)}
                  aria-label="Toggle new password visibility"
                  className="absolute right-3 top-2.5 text-gemini-muted hover:text-gemini-text"
                >
                  <Icon name={showNewPwd ? 'visibility_off' : 'visibility'} size={18} />
                </button>
              </div>
              <input
                type={showNewPwd ? 'text' : 'password'}
                required
                minLength={6}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Confirm new password"
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:border-gemini-primary focus:outline-none"
              />
            </div>

            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={() => setChangePasswordOpen(false)}
                className="min-h-[44px] flex-1 rounded-full bg-gemini-surface text-xs font-medium"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={passwordBusy}
                className="min-h-[44px] flex-1 rounded-full bg-gemini-pill text-xs font-semibold text-gemini-pillText disabled:opacity-50"
              >
                {passwordBusy ? 'Updating...' : 'Update Password'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Usage & Limits Modal (NotebookLM Style) */}
      {usageModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-4xl bg-gemini-elevated p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium">Kindernest Status</h3>
              <button
                type="button"
                onClick={() => setUsageModalOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface hover:bg-gemini-hover"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <p className="mt-2 text-xs text-gemini-muted">
              System health and sync status for your school.
            </p>
            <div className="mt-4 space-y-3">
              <div className="rounded-2xl bg-gemini-surface p-4">
                <div className="flex justify-between text-sm font-medium">
                  <span>System Status</span>
                  <span className="text-xs text-success">Online</span>
                </div>
                <div className="mt-2 h-2 w-full rounded-full bg-gemini-pill">
                  <div className="h-2 w-full rounded-full bg-gemini-primary" />
                </div>
              </div>
              <div className="rounded-2xl bg-gemini-surface p-4">
                <div className="flex justify-between text-sm font-medium">
                  <span>Pending Updates</span>
                  <span className="text-xs">All saved</span>
                </div>
                <div className="mt-2 h-2 w-full rounded-full bg-gemini-pill">
                  <div className="h-2 w-1/12 rounded-full bg-gemini-primary" />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Academy / School Details Modal (visible in Teacher, Family/Student, Admin) */}
      {academyModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-4xl bg-gemini-elevated p-6 shadow-xl">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full border border-gemini-border bg-gemini-surface">
                  {schoolLogoUrl ? (
                    <img
                      src={schoolLogoUrl}
                      alt={schoolName || 'School'}
                      onError={() => setSchoolLogoUrl(null)}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <img
                      src="/icons/app_icon.png"
                      alt="Kindernest"
                      className="h-9 w-9 rounded-xl object-contain"
                    />
                  )}
                </div>
                <div>
                  <h3 className="text-lg font-semibold">{academyInfo.schoolName || schoolName || portalName}</h3>
                  <p className="text-xs text-gemini-muted">
                    {academyInfo.branchName ? `${academyInfo.branchName} · ` : ''}
                    {academyInfo.tagline || schoolTagline}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAcademyModalOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface hover:bg-gemini-hover"
              >
                <Icon name="close" size={18} />
              </button>
            </div>

            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              <div className="rounded-2xl bg-gemini-surface p-3.5">
                <div className="text-[10px] font-medium uppercase tracking-wider text-gemini-muted">Principal / Owner</div>
                <div className="mt-0.5 text-sm font-medium">{academyInfo.ownerName || '—'}</div>
              </div>
              <div className="rounded-2xl bg-gemini-surface p-3.5">
                <div className="text-[10px] font-medium uppercase tracking-wider text-gemini-muted">Academic Year</div>
                <div className="mt-0.5 text-sm font-medium">{academyInfo.academicYear || '—'}</div>
              </div>
              <div className="rounded-2xl bg-gemini-surface p-3.5">
                <div className="text-[10px] font-medium uppercase tracking-wider text-gemini-muted">Official Email</div>
                <div className="mt-0.5 truncate text-sm font-medium">{academyInfo.email || '—'}</div>
              </div>
              <div className="rounded-2xl bg-gemini-surface p-3.5">
                <div className="text-[10px] font-medium uppercase tracking-wider text-gemini-muted">Contact Phone</div>
                <div className="mt-0.5 text-sm font-medium">{academyInfo.phone || '—'}</div>
              </div>
              <div className="rounded-2xl bg-gemini-surface p-3.5 sm:col-span-2">
                <div className="text-[10px] font-medium uppercase tracking-wider text-gemini-muted">Website</div>
                <div className="mt-0.5 truncate text-sm font-medium">{academyInfo.website || '—'}</div>
              </div>
              <div className="rounded-2xl bg-gemini-surface p-3.5 sm:col-span-2">
                <div className="text-[10px] font-medium uppercase tracking-wider text-gemini-muted">Address</div>
                <div className="mt-0.5 text-sm font-medium">{academyInfo.address || '—'}</div>
              </div>
              {academyInfo.ownerSignatureUrl && (
                <div className="rounded-2xl bg-gemini-surface p-3.5 sm:col-span-2">
                  <div className="text-[10px] font-medium uppercase tracking-wider text-gemini-muted">
                    Authorized Signature
                  </div>
                  <img
                    src={academyInfo.ownerSignatureUrl}
                    alt="Owner Signature"
                    className="mt-1.5 max-h-14 w-auto rounded-lg bg-white px-2 py-1 object-contain"
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Floating Hover Tooltip for Collapsed Icon Rails */}
      {railTooltip && (
        <div
          style={{
            top: railTooltip.top,
            ...(railTooltip.side === 'left' ? { left: railTooltip.x } : { right: railTooltip.x }),
          }}
          className="pointer-events-none fixed z-50 -translate-y-1/2 whitespace-nowrap rounded-full border border-gemini-border bg-gemini-elevated px-3 py-1.5 text-xs font-medium text-gemini-text shadow-lg"
        >
          {railTooltip.label}
        </div>
      )}
    </div>
  );
}
