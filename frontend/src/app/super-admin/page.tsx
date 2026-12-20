'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import { Icon } from '../../components/Icon';
import { NotebookShell } from '../../components/NotebookShell';
import { apiFetch, getSession, PortalRole, setSession } from '../../lib/api';

const BroadcastComposer = dynamic(
  () => import('../../components/BroadcastComposer').then((m) => m.BroadcastComposer),
  {
    ssr: false,
    loading: () => (
      <div className="animate-pulse space-y-4">
        <div className="h-8 w-44 rounded-full bg-gemini-surface" />
        <div className="rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-6 space-y-4">
          <div className="flex gap-2">
            <div className="h-8 w-24 rounded-full bg-gemini-surface" />
            <div className="h-8 w-24 rounded-full bg-gemini-surface" />
            <div className="h-8 w-28 rounded-full bg-gemini-surface" />
          </div>
          <div className="h-11 w-full rounded-2xl bg-gemini-surface" />
          <div className="h-28 w-full rounded-2xl bg-gemini-surface" />
          <div className="h-11 w-36 rounded-full bg-gemini-surface" />
        </div>
      </div>
    ),
  },
);

const StaffChatInbox = dynamic(
  () => import('../../components/StaffChatInbox').then((m) => m.StaffChatInbox),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full w-full animate-pulse flex-col sm:flex-row">
        <div className="w-full space-y-3 border-b border-gemini-border p-4 sm:w-72 sm:border-b-0 sm:border-r">
          <div className="h-6 w-32 rounded-full bg-gemini-surface" />
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="flex items-center gap-3 rounded-2xl p-2">
              <div className="h-10 w-10 shrink-0 rounded-full bg-gemini-surface" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 w-28 rounded-full bg-gemini-surface" />
                <div className="h-2.5 w-20 rounded-full bg-gemini-surface" />
              </div>
            </div>
          ))}
        </div>
        <div className="flex flex-1 flex-col justify-between p-5">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-full bg-gemini-surface" />
            <div className="space-y-2">
              <div className="h-4 w-40 rounded-full bg-gemini-surface" />
              <div className="h-3 w-24 rounded-full bg-gemini-surface" />
            </div>
          </div>
          <div className="h-11 w-full rounded-full bg-gemini-surface" />
        </div>
      </div>
    ),
  },
);

type SuperTab = 'overview' | 'schools' | 'subscriptions' | 'messages' | 'broadcast' | 'profile';
type SuperModal = null | 'onboard' | 'branch' | 'user' | 'assign-plan' | 'coupon' | 'plan';

function generateAdminPassword(): string {
  const upper = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const lower = 'abcdefghijklmnopqrstuvwxyz';
  const symbols = '@#$%&*';
  const digits = '0123456789';
  let pwd = upper[Math.floor(Math.random() * upper.length)];
  for (let i = 0; i < 4; i++) {
    pwd += lower[Math.floor(Math.random() * lower.length)];
  }
  pwd += symbols[Math.floor(Math.random() * symbols.length)];
  for (let i = 0; i < 4; i++) {
    pwd += digits[Math.floor(Math.random() * digits.length)];
  }
  return pwd;
}

interface SchoolDataResponse {
  students: Array<{ id: string; school: string; student_code: string | null; name: string; status: string; room: string; parent_count: number }>;
  parents: Array<{ id: string; school: string; name: string; email: string | null; phone: string | null; relation: string; student: string; student_code: string | null; approved: boolean }>;
  rooms: Array<{ id: string; school: string; name: string; class_code: string | null; age_band: string; capacity: number; max_ratio: number; base_fee_minor: number }>;
  invoices: Array<{ id: string; school: string; student: string; status: string; total_minor: number; currency: string; due_date: string }>;
  staff: Array<{ id: string; school: string; name: string; email: string | null; is_qualified: boolean; credentials_count: number }>;
}

interface OverviewResponse {
  kpis: {
    organizations: number;
    branches: number;
    users: number;
    students: number;
    rooms: number;
    invoices: number;
  };
}

interface SchoolItem {
  id: string;
  name: string;
  region_pack: string;
  timezone: string;
  currency: string;
  logo_url?: string;
  branches: Array<{
    id: string;
    name: string;
    room_count: number;
    student_count: number;
    staff_and_member_count: number;
    rooms: Array<{ id: string; name: string; class_code?: string | null; age_band: string; capacity: number; max_ratio: number }>;
  }>;
}

interface UserItem {
  id: string;
  full_name: string;
  email: string | null;
  memberships: Array<{ role: string; organization: string; branch: string }>;
}

export default function SuperAdminPage() {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [authChecked, setAuthChecked] = useState(false);
  const [authorized, setAuthorized] = useState(false);

  useEffect(() => {
    const s = getSession();
    const isSuperAdmin = Boolean(s.token) && s.role === 'HQ_SUPER_ADMIN';
    setAuthorized(isSuperAdmin);
    setAuthChecked(true);
    if (!isSuperAdmin) {
      router.replace('/login');
    }
  }, [router]);

  const [enteringSchoolId, setEnteringSchoolId] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const copyClassCode = (code: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    void navigator.clipboard?.writeText(code);
    setCopiedCode(code);
    notify('ok', `Copied class code ${code}`);
    setTimeout(() => setCopiedCode((prev) => (prev === code ? null : prev)), 2000);
  };
  const [tab, setTab] = useState<SuperTab>('overview');
  const [msgChannel, setMsgChannel] = useState<'parent' | 'staff' | 'parentTeacher' | 'class'>('parent');
  const [selectedSchoolId, setSelectedSchoolId] = useState<string | null>(null);
  const [schoolDetailTab, setSchoolDetailTab] = useState<'rooms' | 'students' | 'parents' | 'staff'>('rooms');
  const [selectedSuperRoomId, setSelectedSuperRoomId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [modal, setModal] = useState<SuperModal>(null);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [issuedCredentials, setIssuedCredentials] = useState<{
    schoolName: string;
    roleTitle: string;
    fullName: string;
    email: string;
    password: string;
  } | null>(null);
  const [adminTitle, setAdminTitle] = useState<'Director' | 'Founder' | 'Principal'>('Director');
  const [brokenLogos, setBrokenLogos] = useState<Record<string, boolean>>({});
  const [schoolMenuOpen, setSchoolMenuOpen] = useState(false);
  const [schoolListMenuId, setSchoolListMenuId] = useState<string | null>(null);
  const [regenModalSchool, setRegenModalSchool] = useState<{ id: string; name: string } | null>(null);
  const [regenConfirmText, setRegenConfirmText] = useState('');
  const [regenBusy, setRegenBusy] = useState(false);

  useEffect(() => {
    if (!schoolMenuOpen && !schoolListMenuId) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && !target.closest('[data-school-menu]')) {
        setSchoolMenuOpen(false);
        setSchoolListMenuId(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSchoolMenuOpen(false);
        setSchoolListMenuId(null);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [schoolMenuOpen, schoolListMenuId]);

  // 3-Step Play School Onboarding State
  const [onboardStep, setOnboardStep] = useState<1 | 2>(1);
  const [onboardForm, setOnboardForm] = useState({
    school_name: '',
    region_pack: 'IN' as 'IN' | 'US' | 'UK' | 'AE',
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    branch_name: 'Main Campus',
    quiet_hours_start: '21:00',
    quiet_hours_end: '07:00',
    rooms: [] as Array<{ name: string; age_band: string; capacity: number; max_ratio: number }>,
    logo_url: '',
    admin_name: '',
    admin_email: '',
    admin_password: generateAdminPassword(),
    plan_id: '',
    cycle: 'MONTHLY' as 'MONTHLY' | 'SIX_MONTH' | 'YEARLY',
    coupon_code: '',
  });

  const [branchTargetOrgId, setBranchTargetOrgId] = useState<string>('');
  const [branchName, setBranchName] = useState('');
  const [userForm, setUserForm] = useState({
    full_name: '',
    email: '',
    password: '',
    organization_id: '',
    branch_id: '',
    role: 'BRANCH_ADMIN' as PortalRole,
    pin: '',
  });

  const [subPage, setSubPage] = useState<'plans' | 'catalog' | 'coupons'>('plans');
  const [catalogPlanForm, setCatalogPlanForm] = useState({
    id: '',
    name: '',
    seat_limit: '100',
    description: '',
    badge: '',
    monthly_price_inr: '2999',
    six_month_price_inr: '15999',
    yearly_price_inr: '29999',
    featuresText: 'Up to 100 combined users\nAttendance & Daily Reports\nFee Collect & Receipts',
  });
  const [savingCatalogPlan, setSavingCatalogPlan] = useState(false);
  const [openCatalogMenuId, setOpenCatalogMenuId] = useState<string | null>(null);

  useEffect(() => {
    if (!openCatalogMenuId) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && !target.closest('[data-catalog-menu]')) {
        setOpenCatalogMenuId(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenCatalogMenuId(null);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openCatalogMenuId]);
  const [planForm, setPlanForm] = useState({
    organization_id: '',
    school_name: '',
    plan_name: 'Up to 100 Users',
    seat_limit: '100',
    cycle: 'MONTHLY' as 'MONTHLY' | 'SIX_MONTH' | 'YEARLY',
    base_price_inr: '2999',
    coupon_code: '',
  });
  const [assigningPlan, setAssigningPlan] = useState(false);

  const [couponForm, setCouponForm] = useState({
    id: '' as string,
    code: '',
    tier: 'FESTIVAL' as 'BRONZE' | 'SILVER' | 'GOLD' | 'FESTIVAL',
    discount_type: 'PERCENT' as 'PERCENT' | 'FLAT_INR',
    discount_value: '20',
    valid_until: '',
    max_uses: '',
  });
  const [creatingCoupon, setCreatingCoupon] = useState(false);
  const [openCouponMenuId, setOpenCouponMenuId] = useState<string | null>(null);

  useEffect(() => {
    if (!openCouponMenuId) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && !target.closest('[data-coupon-menu]')) {
        setOpenCouponMenuId(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenCouponMenuId(null);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openCouponMenuId]);

  const overviewQuery = useQuery({
    queryKey: ['super-admin-overview'],
    queryFn: () => apiFetch<OverviewResponse>('/super-admin/overview', { roleOverride: 'HQ_SUPER_ADMIN' }),
    enabled: authorized,
    retry: false,
  });

  const schoolsQuery = useQuery({
    queryKey: ['super-admin-schools'],
    queryFn: () => apiFetch<{ schools: SchoolItem[] }>('/super-admin/schools', { roleOverride: 'HQ_SUPER_ADMIN' }),
    enabled: authorized,
    retry: false,
  });

  const usersQuery = useQuery({
    queryKey: ['super-admin-users'],
    queryFn: () => apiFetch<{ users: UserItem[] }>('/super-admin/users', { roleOverride: 'HQ_SUPER_ADMIN' }),
    enabled: false,
    retry: false,
  });

  const schoolDataQuery = useQuery({
    queryKey: ['super-admin-school-data', selectedSchoolId],
    queryFn: () =>
      apiFetch<SchoolDataResponse>(
        `/super-admin/school-data${selectedSchoolId ? `?orgId=${selectedSchoolId}` : ''}`,
        { roleOverride: 'HQ_SUPER_ADMIN' },
      ),
    enabled: authorized && Boolean(selectedSchoolId),
    retry: false,
  });

  const subscriptionsQuery = useQuery({
    queryKey: ['super-admin-subscriptions'],
    queryFn: () =>
      apiFetch<{
        subscriptions: Array<{
          organization_id: string;
          school_name: string;
          has_plan: boolean;
          plan_active: boolean;
          read_only: boolean;
          status: 'ACTIVE' | 'EXPIRED' | 'SUSPENDED';
          plan_name?: string | null;
          seat_limit: number;
          seats_used: number;
          students_count: number;
          staff_count: number;
          cycle: 'MONTHLY' | 'SIX_MONTH' | 'YEARLY';
          base_price_inr: number;
          discount_inr: number;
          final_price_inr: number;
          coupon_code: string | null;
          starts_at: string | null;
          expires_at: string | null;
        }>;
        catalog: {
          tiers: number[];
          pricing: Record<number, Record<'MONTHLY' | 'SIX_MONTH' | 'YEARLY', number>>;
        };
      }>('/super-admin/subscriptions', { roleOverride: 'HQ_SUPER_ADMIN' }),
    enabled: authorized,
    retry: false,
  });

  const couponsQuery = useQuery({
    queryKey: ['super-admin-coupons'],
    queryFn: () =>
      apiFetch<{
        coupons: Array<{
          id: string;
          code: string;
          tier: 'BRONZE' | 'SILVER' | 'GOLD' | 'FESTIVAL';
          discount_type: 'PERCENT' | 'FLAT_INR';
          discount_value: number;
          is_active: boolean;
          valid_until: string | null;
          max_uses: number | null;
          used_count: number;
        }>;
      }>('/super-admin/coupons', { roleOverride: 'HQ_SUPER_ADMIN' }),
    enabled: authorized,
    retry: false,
  });

  const plansQuery = useQuery({
    queryKey: ['super-admin-plans'],
    queryFn: () =>
      apiFetch<{
        plans: Array<{
          id: string;
          name: string;
          seat_limit: number;
          description: string;
          badge: string | null;
          features: string[];
          monthly_price_inr: number;
          six_month_price_inr: number;
          yearly_price_inr: number;
          is_active: boolean;
          sort_order: number;
        }>;
      }>('/super-admin/plans', { roleOverride: 'HQ_SUPER_ADMIN' }),
    enabled: authorized,
    retry: false,
  });

  const notify = (type: 'ok' | 'err', text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4000);
  };

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ['super-admin-overview'] });
    queryClient.invalidateQueries({ queryKey: ['super-admin-schools'] });
    queryClient.invalidateQueries({ queryKey: ['super-admin-users'] });
  };

  const schools = schoolsQuery.data?.schools ?? [];
  const users = usersQuery.data?.users ?? [];
  const kpis = overviewQuery.data?.kpis ?? {
    organizations: schools.length,
    branches: 0,
    users: users.length,
    students: 0,
    rooms: 0,
    invoices: 0,
  };

  const handleOnboardSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const submittedSchool = onboardForm.school_name;
    const submittedName = onboardForm.admin_name;
    const submittedEmail = onboardForm.admin_email;
    const submittedPassword = onboardForm.admin_password;
    try {
      await apiFetch('/super-admin/onboard', {
        method: 'POST',
        roleOverride: 'HQ_SUPER_ADMIN',
        body: JSON.stringify({
          ...onboardForm,
          plan_id: onboardForm.plan_id || undefined,
          cycle: onboardForm.plan_id ? onboardForm.cycle : undefined,
          coupon_code: onboardForm.plan_id && onboardForm.coupon_code.trim() ? onboardForm.coupon_code.trim() : undefined,
        }),
      });
      setModal(null);
      setOnboardStep(1);
      setIssuedCredentials({
        schoolName: submittedSchool,
        roleTitle: adminTitle,
        fullName: submittedName,
        email: submittedEmail,
        password: submittedPassword,
      });
      setOnboardForm({
        school_name: '',
        region_pack: 'IN',
        timezone: 'Asia/Kolkata',
        currency: 'INR',
        branch_name: 'Main Campus',
        quiet_hours_start: '21:00',
        quiet_hours_end: '07:00',
        rooms: [],
        logo_url: '',
        admin_name: '',
        admin_email: '',
        admin_password: generateAdminPassword(),
        plan_id: '',
        cycle: 'MONTHLY',
        coupon_code: '',
      });
      refreshAll();
      queryClient.invalidateQueries({ queryKey: ['super-admin-subscriptions'] });
      setTab('schools');
      notify('ok', 'New play school onboarded and credentials generated!');
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Could not onboard play school.');
    }
  };

  const handleAddBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch(`/super-admin/schools/${branchTargetOrgId}/branches`, {
        method: 'POST',
        roleOverride: 'HQ_SUPER_ADMIN',
        body: JSON.stringify({ name: branchName, quick_scan: true }),
      });
      setModal(null);
      setBranchName('');
      refreshAll();
      notify('ok', 'Branch added.');
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Could not add branch.');
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetOrg = schools.find((s) => s.id === (userForm.organization_id || schools[0]?.id));
    try {
      await apiFetch('/super-admin/users', {
        method: 'POST',
        roleOverride: 'HQ_SUPER_ADMIN',
        body: JSON.stringify({
          full_name: userForm.full_name,
          email: userForm.email,
          password: userForm.password,
          organization_id: userForm.organization_id || schools[0]?.id,
          branch_id: userForm.branch_id || undefined,
          role: userForm.role,
          pin: userForm.pin || undefined,
        }),
      });
      if (userForm.email && userForm.password) {
        setIssuedCredentials({
          schoolName: targetOrg?.name ?? 'Play School',
          roleTitle: userForm.role === 'BRANCH_ADMIN' ? 'Director / Principal' : userForm.role,
          fullName: userForm.full_name,
          email: userForm.email,
          password: userForm.password,
        });
      }
      setModal(null);
      setUserForm({
        full_name: '',
        email: '',
        password: '',
        organization_id: '',
        branch_id: '',
        role: 'BRANCH_ADMIN',
        pin: '',
      });
      refreshAll();
      setTab('schools');
      notify('ok', 'User created.');
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Could not create user.');
    }
  };

  const navItems: Array<{ id: SuperTab; label: string; icon: string; count?: number }> = [
    { id: 'overview', label: 'Overview', icon: 'dashboard' },
    { id: 'schools', label: 'Play Schools', icon: 'apartment', count: schools.length },
    { id: 'subscriptions', label: 'Subscriptions', icon: 'workspace_premium' },
    { id: 'messages', label: 'Messaging', icon: 'chat_bubble_outline' },
    { id: 'broadcast', label: 'Broadcast', icon: 'campaign' },
    { id: 'profile', label: 'Profile', icon: 'account_circle' },
  ];

  if (!authChecked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gemini-bg text-sm text-gemini-muted">
        Loading...
      </div>
    );
  }

  if (!authorized) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gemini-bg text-sm text-gemini-muted">
        Redirecting to sign in...
      </div>
    );
  }

  return (
    <NotebookShell
      portalName="Super Admin"
      roleBadge="Super Admin"
      searchPlaceholder="Search schools, students, parents..."
      searchValue={search}
      onSearchChange={setSearch}
      flush={tab === 'messages'}
      leftTitle="Platform"
      leftCollapsedItems={[
        {
          id: 'onboard',
          label: 'Onboard School',
          icon: 'domain_add',
          onClick: () => {
            setOnboardStep(1);
            setModal('onboard');
          },
        },
        ...navItems.map((item) => ({
          id: item.id,
          label: item.label,
          icon: item.icon,
          active: tab === item.id,
          onClick: () => {
            setTab(item.id);
            if (item.id === 'schools') {
              setSelectedSchoolId(null);
              setSelectedSuperRoomId(null);
            }
          },
        })),
      ]}
      leftRail={
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => {
              setOnboardStep(1);
              setModal('onboard');
            }}
            className="mb-3 flex w-full items-center justify-center gap-2 rounded-full bg-gemini-pill px-4 py-2.5 text-sm font-medium text-gemini-pillText transition hover:opacity-90"
          >
            <Icon name="domain_add" size={18} />
            <span>Onboard School</span>
          </button>

          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id);
                if (item.id === 'schools') {
                  setSelectedSchoolId(null);
                  setSelectedSuperRoomId(null);
                }
              }}
              className={`flex w-full items-center justify-between rounded-2xl px-3.5 py-2.5 text-left text-sm transition ${
                tab === item.id
                  ? 'bg-gemini-pill text-gemini-pillText font-medium'
                  : 'text-gemini-text hover:bg-gemini-hover'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon name={item.icon} size={18} />
                <span>{item.label}</span>
              </span>
              {item.count !== undefined && (
                <span className="font-mono text-xs opacity-75">{item.count}</span>
              )}
            </button>
          ))}

        </div>
      }
    >
      {toast && (
        <div
          role={toast.type === 'err' ? 'alert' : 'status'}
          className={`fixed left-1/2 top-4 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center justify-between gap-3 rounded-2xl px-4 py-3 text-sm font-medium text-white shadow-xl ${
            toast.type === 'err' ? 'bg-red-600' : 'bg-emerald-600'
          }`}
        >
          <span className="flex items-center gap-2">
            <Icon name={toast.type === 'err' ? 'warning' : 'check_circle'} size={18} filled />
            <span>{toast.text}</span>
          </span>
          <button type="button" onClick={() => setToast(null)} aria-label="Dismiss notification">
            <Icon name="close" size={16} />
          </button>
        </div>
      )}

      {issuedCredentials && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-emerald-500/40 bg-emerald-500/10 p-4 text-xs">
          <div className="space-y-1">
            <div className="font-medium text-emerald-700 dark:text-emerald-300">
              {issuedCredentials.roleTitle} Credentials Ready · {issuedCredentials.schoolName}
            </div>
            <div className="font-mono">
              Name: {issuedCredentials.fullName} · Email: {issuedCredentials.email} · Password:{' '}
              <strong>{issuedCredentials.password}</strong>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(
                  `Play School: ${issuedCredentials.schoolName}\nRole: ${issuedCredentials.roleTitle}\nEmail: ${issuedCredentials.email}\nPassword: ${issuedCredentials.password}\nLogin: ${window.location.origin}/login`,
                );
                notify('ok', 'Copied credentials to clipboard.');
              }}
              className="inline-flex items-center gap-1 rounded-full bg-gemini-pill px-3.5 py-1.5 font-medium text-gemini-pillText"
            >
              <Icon name="content_copy" size={13} />
              <span>Copy Credentials</span>
            </button>
            <button
              type="button"
              onClick={() => setIssuedCredentials(null)}
              className="rounded-full bg-gemini-surface p-1.5 hover:bg-gemini-hover"
            >
              <Icon name="close" size={14} />
            </button>
          </div>
        </div>
      )}

      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="google-sans-flex text-2xl font-normal">Platform Overview</h1>
              <p className="mt-1 text-sm text-gemini-muted">
                Live numbers across all onboarded play schools.
              </p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {overviewQuery.isLoading
              ? [1, 2, 3, 4, 5].map((i) => (
                  <div key={i} className="animate-pulse rounded-3xl bg-gemini-surface p-5">
                    <div className="flex items-center justify-between">
                      <div className="h-3.5 w-24 rounded-full bg-gemini-border/60" />
                      <div className="h-5 w-5 rounded-full bg-gemini-border/60" />
                    </div>
                    <div className="mt-3 h-8 w-16 rounded-xl bg-gemini-border/60" />
                  </div>
                ))
              : [
                  { label: 'Play Schools', value: kpis.organizations, icon: 'apartment' },
                  { label: 'Classes', value: kpis.rooms, icon: 'meeting_room' },
                  { label: 'Students', value: kpis.students, icon: 'child_care' },
                  { label: 'Total Users', value: kpis.users, icon: 'group' },
                  { label: 'Invoices', value: kpis.invoices, icon: 'receipt_long' },
                ].map((stat) => (
                  <div key={stat.label} className="rounded-3xl bg-gemini-surface p-5">
                    <div className="flex items-center justify-between text-xs text-gemini-muted">
                      <span>{stat.label}</span>
                      <Icon name={stat.icon} size={18} className="text-gemini-primary" />
                    </div>
                    <div className="mt-2 font-mono text-3xl font-medium">{stat.value}</div>
                  </div>
                ))}
          </div>
        </div>
      )}

      {tab === 'schools' && (() => {
        const activeSchool = selectedSchoolId ? schools.find((s) => s.id === selectedSchoolId) : null;
        const sData = schoolDataQuery.data;

        if (activeSchool) {
          return (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setSelectedSchoolId(null)}
                    aria-label="Back to Play Schools"
                    title="Back to Play Schools"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-gemini-border bg-gemini-surface hover:bg-gemini-hover"
                  >
                    <Icon name="arrow_back" size={18} />
                  </button>
                  <label
                    className="group relative flex h-12 w-12 shrink-0 cursor-pointer items-center justify-center rounded-full border border-gemini-border bg-gemini-surface"
                    title={activeSchool.logo_url ? 'Change Logo' : 'Upload Logo'}
                    aria-label={activeSchool.logo_url ? 'Change school logo' : 'Upload school logo'}
                  >
                    <div className="h-full w-full overflow-hidden rounded-full flex items-center justify-center">
                      {activeSchool.logo_url && !brokenLogos[activeSchool.id] ? (
                        <img
                          src={activeSchool.logo_url}
                          alt={activeSchool.name}
                          onError={() =>
                            setBrokenLogos((prev) => ({ ...prev, [activeSchool.id]: true }))
                          }
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <Icon name="apartment" size={20} className="text-gemini-primary" />
                      )}
                    </div>
                    <span className="absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full border border-gemini-border bg-gemini-elevated text-gemini-text shadow-sm transition group-hover:bg-gemini-pill group-hover:text-gemini-pillText">
                      <Icon name="edit" size={11} />
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        e.target.value = '';
                        const reader = new FileReader();
                        reader.onload = async () => {
                          if (typeof reader.result !== 'string') return;
                          try {
                            await apiFetch(`/super-admin/schools/${activeSchool.id}/logo`, {
                              method: 'PATCH',
                              roleOverride: 'HQ_SUPER_ADMIN',
                              body: JSON.stringify({ logo_url: reader.result }),
                            });
                            setBrokenLogos((prev) => ({ ...prev, [activeSchool.id]: false }));
                            refreshAll();
                            notify('ok', 'School logo updated.');
                          } catch (err) {
                            notify(
                              'err',
                              err instanceof Error ? err.message : 'Could not update school logo.',
                            );
                          }
                        };
                        reader.readAsDataURL(file);
                      }}
                    />
                  </label>
                  <div>
                    <h1 className="google-sans-flex text-2xl font-normal">{activeSchool.name}</h1>
                  </div>
                </div>
                <div className="relative" data-school-menu>
                  <button
                    type="button"
                    onClick={() => setSchoolMenuOpen((v) => !v)}
                    aria-label="School actions"
                    title="Actions"
                    className="flex h-9 w-9 items-center justify-center rounded-full border border-gemini-border bg-gemini-surface text-gemini-text transition hover:bg-gemini-hover"
                  >
                    <Icon name="more_vert" size={18} />
                  </button>
                  {schoolMenuOpen && (
                    <div className="absolute right-0 z-20 mt-1.5 w-56 rounded-2xl border border-gemini-border bg-gemini-elevated p-1.5 shadow-lg">
                      <button
                        type="button"
                        disabled={enteringSchoolId === activeSchool.id}
                        onClick={async () => {
                          setSchoolMenuOpen(false);
                          setEnteringSchoolId(activeSchool.id);
                          try {
                            const res = await apiFetch<{
                              access_token: string;
                              org_id: string;
                              branch_id: string;
                              role: PortalRole;
                            }>(`/super-admin/schools/${activeSchool.id}/enter`, {
                              method: 'POST',
                              roleOverride: 'HQ_SUPER_ADMIN',
                              body: JSON.stringify({
                                branch_id: activeSchool.branches[0]?.id,
                              }),
                            });
                            setSession({
                              token: res.access_token,
                              orgId: res.org_id,
                              branchId: res.branch_id,
                              role: res.role,
                            });
                            router.push('/admin');
                          } catch (err) {
                            notify(
                              'err',
                              err instanceof Error ? err.message : 'Could not enter school admin.',
                            );
                          } finally {
                            setEnteringSchoolId(null);
                          }
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-gemini-text hover:bg-gemini-hover disabled:opacity-50"
                      >
                        <Icon name="login" size={16} className="text-gemini-primary" />
                        <span>
                          {enteringSchoolId === activeSchool.id ? 'Entering...' : 'Enter Admin'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSchoolMenuOpen(false);
                          setUserForm((f) => ({
                            ...f,
                            organization_id: activeSchool.id,
                            branch_id: activeSchool.branches[0]?.id ?? '',
                            role: 'BRANCH_ADMIN',
                          }));
                          setModal('user');
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-gemini-text hover:bg-gemini-hover"
                      >
                        <Icon name="person_add" size={16} />
                        <span>+ Add Owner / Admin</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSchoolMenuOpen(false);
                          setRegenConfirmText('');
                          setRegenModalSchool({ id: activeSchool.id, name: activeSchool.name });
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-gemini-text hover:bg-gemini-hover"
                      >
                        <Icon name="key" size={16} />
                        <span>Regenerate Password</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap gap-2 border-b border-gemini-border pb-3">
                {[
                  {
                    id: 'rooms' as const,
                    label: 'Classes',
                    count: activeSchool.branches.reduce((acc, b) => acc + b.rooms.length, 0),
                  },
                  { id: 'students' as const, label: 'Students', count: sData?.students.length },
                  { id: 'parents' as const, label: 'Parents', count: sData?.parents.length },
                  { id: 'staff' as const, label: 'Teachers', count: sData?.staff.length },
                ].map((sec) => (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => {
                      setSchoolDetailTab(sec.id);
                      setSelectedSuperRoomId(null);
                    }}
                    className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-medium transition ${
                      schoolDetailTab === sec.id
                        ? 'bg-gemini-pill text-gemini-pillText'
                        : 'bg-gemini-surface text-gemini-text hover:bg-gemini-hover'
                    }`}
                  >
                    <span>{sec.label}</span>
                    {sec.count !== undefined && (
                      <span className="font-mono text-[11px] opacity-80">{sec.count}</span>
                    )}
                  </button>
                ))}
              </div>

              {schoolDataQuery.isLoading && schoolDetailTab !== 'rooms' ? (
                schoolDetailTab === 'staff' ? (
                  <div className="grid animate-pulse gap-3 sm:grid-cols-2">
                    {[1, 2, 3, 4].map((i) => (
                      <div
                        key={i}
                        className="flex items-center gap-3.5 rounded-3xl border border-gemini-border bg-gemini-elevated p-4 shadow-[var(--card-shadow)]"
                      >
                        <div className="h-11 w-11 shrink-0 rounded-2xl bg-gemini-surface" />
                        <div className="min-w-0 flex-1 space-y-2">
                          <div className="h-4 w-36 rounded-full bg-gemini-surface" />
                          <div className="h-3 w-48 rounded-full bg-gemini-surface" />
                          <div className="h-5 w-28 rounded-full bg-gemini-surface" />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="animate-pulse overflow-hidden rounded-3xl border border-gemini-border bg-gemini-elevated shadow-[var(--card-shadow)]">
                    <div className="grid grid-cols-4 gap-4 border-b border-gemini-border bg-gemini-surface px-4 py-3">
                      <div className="h-3 w-16 rounded-full bg-gemini-border/70" />
                      <div className="h-3 w-14 rounded-full bg-gemini-border/70" />
                      <div className="h-3 w-20 rounded-full bg-gemini-border/70" />
                      <div className="h-3 w-14 rounded-full bg-gemini-border/70" />
                    </div>
                    <div className="divide-y divide-gemini-border">
                      {[1, 2, 3, 4, 5, 6].map((i) => (
                        <div key={i} className="grid grid-cols-4 items-center gap-4 px-4 py-3.5">
                          <div className="flex items-center gap-2.5">
                            <div className="h-8 w-8 shrink-0 rounded-full bg-gemini-surface" />
                            <div className="h-3.5 w-28 rounded-full bg-gemini-surface" />
                          </div>
                          <div className="h-5 w-20 rounded-full bg-gemini-surface" />
                          <div className="h-3.5 w-24 rounded-full bg-gemini-surface" />
                          <div className="h-5 w-10 rounded-full bg-gemini-surface" />
                        </div>
                      ))}
                    </div>
                  </div>
                )
              ) : (
                <>
                  {schoolDetailTab === 'rooms' && (() => {
                    const q = search.trim().toLowerCase();
                    const allRooms = activeSchool.branches
                      .flatMap((b) => b.rooms)
                      .filter(
                        (r) =>
                          !q ||
                          r.name.toLowerCase().includes(q) ||
                          (r.class_code ?? '').toLowerCase().includes(q),
                      );
                    const activeRoom = selectedSuperRoomId
                      ? activeSchool.branches.flatMap((b) => b.rooms).find((r) => r.id === selectedSuperRoomId) ?? null
                      : null;

                    if (activeRoom) {
                      const roomStudents = (sData?.students ?? []).filter(
                        (st) =>
                          st.room === activeRoom.name &&
                          (!q ||
                            st.name.toLowerCase().includes(q) ||
                            (st.student_code ?? '').toLowerCase().includes(q)),
                      );
                      return (
                        <div className="space-y-4">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-center gap-3">
                              <button
                                type="button"
                                onClick={() => setSelectedSuperRoomId(null)}
                                aria-label="Back to Classes"
                                title="Back to Classes"
                                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-gemini-border bg-gemini-surface hover:bg-gemini-hover"
                              >
                                <Icon name="arrow_back" size={18} />
                              </button>
                              <div>
                                <div className="flex items-center gap-2">
                                  <h2 className="text-lg font-semibold text-gemini-text">{activeRoom.name}</h2>
                                  {activeRoom.class_code && (
                                    <button
                                      type="button"
                                      onClick={() => copyClassCode(activeRoom.class_code!)}
                                      title="Click to copy class code"
                                      className="inline-flex items-center gap-1 rounded-full bg-gemini-surface px-2.5 py-0.5 font-mono text-xs text-gemini-primary transition hover:bg-gemini-hover"
                                    >
                                      <span>{copiedCode === activeRoom.class_code ? 'Copied!' : activeRoom.class_code}</span>
                                      <Icon name={copiedCode === activeRoom.class_code ? 'check' : 'content_copy'} size={12} />
                                    </button>
                                  )}
                                </div>
                                <p className="text-xs text-gemini-muted">
                                  Age {activeRoom.age_band} · Capacity {activeRoom.capacity} · {roomStudents.length} students
                                </p>
                              </div>
                            </div>
                          </div>

                          <div className="overflow-x-auto rounded-3xl border border-gemini-border bg-gemini-elevated shadow-[var(--card-shadow)]">
                            <table className="w-full min-w-[540px] text-left text-sm">
                              <thead className="border-b border-gemini-border bg-gemini-surface text-xs text-gemini-muted">
                                <tr>
                                  <th className="px-4 py-3 font-semibold">Name</th>
                                  <th className="px-4 py-3 font-semibold">Code</th>
                                  <th className="px-4 py-3 font-semibold">Parents</th>
                                  <th className="px-4 py-3 font-semibold">Status</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-gemini-border">
                                {roomStudents.map((st) => (
                                  <tr key={st.id} className="transition hover:bg-gemini-hover/40">
                                    <td className="px-4 py-3 font-medium text-gemini-text">{st.name}</td>
                                    <td className="px-4 py-3">
                                      <span className="inline-flex rounded-full bg-gemini-surface px-2.5 py-0.5 font-mono text-xs font-medium text-gemini-primary">
                                        {st.student_code ?? '—'}
                                      </span>
                                    </td>
                                    <td className="px-4 py-3">
                                      <span className="inline-flex items-center gap-1 rounded-full bg-gemini-surface px-2.5 py-0.5 font-mono text-xs text-gemini-text">
                                        {st.parent_count}
                                      </span>
                                    </td>
                                    <td className="px-4 py-3 text-xs text-gemini-muted">{st.status}</td>
                                  </tr>
                                ))}
                                {roomStudents.length === 0 && (
                                  <tr>
                                    <td colSpan={4} className="px-4 py-8 text-center text-xs text-gemini-muted">
                                      No students assigned to {activeRoom.name} yet.
                                    </td>
                                  </tr>
                                )}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div className="grid gap-3 sm:grid-cols-2">
                        {allRooms.map((r) => {
                          const roomCount = (sData?.students ?? []).filter((st) => st.room === r.name).length;
                          return (
                            <div
                              key={r.id}
                              onClick={() => setSelectedSuperRoomId(r.id)}
                              className="cursor-pointer rounded-3xl border border-gemini-border bg-gemini-elevated p-4 shadow-[var(--card-shadow)] transition hover:border-gemini-primary hover:bg-gemini-surfaceAlt"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2.5">
                                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gemini-surface text-gemini-primary">
                                    <Icon name="meeting_room" size={20} />
                                  </div>
                                  <div>
                                    <span className="font-semibold text-gemini-text">{r.name}</span>
                                    <div className="text-xs text-gemini-muted">
                                      Age {r.age_band} · Capacity {r.capacity}
                                    </div>
                                  </div>
                                </div>
                                {r.class_code && (
                                  <button
                                    type="button"
                                    onClick={(e) => copyClassCode(r.class_code!, e)}
                                    title="Click to copy class code"
                                    className="inline-flex items-center gap-1 rounded-full bg-gemini-surface px-2.5 py-1 font-mono text-xs text-gemini-primary transition hover:bg-gemini-hover"
                                  >
                                    <span>{copiedCode === r.class_code ? 'Copied!' : r.class_code}</span>
                                    <Icon name={copiedCode === r.class_code ? 'check' : 'content_copy'} size={12} />
                                  </button>
                                )}
                              </div>
                              <div className="mt-3 flex items-center justify-between border-t border-gemini-border/60 pt-2.5 text-xs text-gemini-muted">
                                <span className="inline-flex items-center gap-1 font-medium text-gemini-text">
                                  <Icon name="child_care" size={14} className="text-gemini-primary" />
                                  {roomCount} students
                                </span>
                                <span className="inline-flex items-center gap-0.5 text-gemini-primary">
                                  View roster
                                  <Icon name="chevron_right" size={16} />
                                </span>
                              </div>
                            </div>
                          );
                        })}
                        {allRooms.length === 0 && (
                          <div className="rounded-3xl border border-gemini-border bg-gemini-elevated p-6 text-xs text-gemini-muted sm:col-span-2">
                            No classes created for {activeSchool.name} yet.
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {schoolDetailTab === 'students' && (() => {
                    const q = search.trim().toLowerCase();
                    const filteredStudents = (sData?.students ?? []).filter(
                      (st) =>
                        !q ||
                        st.name.toLowerCase().includes(q) ||
                        (st.student_code ?? '').toLowerCase().includes(q) ||
                        st.room.toLowerCase().includes(q),
                    );
                    return (
                      <div className="overflow-x-auto rounded-3xl border border-gemini-border bg-gemini-elevated shadow-[var(--card-shadow)]">
                        <table className="w-full min-w-[540px] text-left text-sm">
                          <thead className="border-b border-gemini-border bg-gemini-surface text-xs text-gemini-muted">
                            <tr>
                              <th className="px-4 py-3 font-semibold">Name</th>
                              <th className="px-4 py-3 font-semibold">Code</th>
                              <th className="px-4 py-3 font-semibold">Class</th>
                              <th className="px-4 py-3 font-semibold">Parents</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gemini-border">
                            {filteredStudents.map((st) => {
                              const initials = st.name
                                .split(/\s+/)
                                .filter(Boolean)
                                .slice(0, 2)
                                .map((w) => w[0]?.toUpperCase() ?? '')
                                .join('');
                              return (
                                <tr key={st.id} className="transition hover:bg-gemini-hover/40">
                                  <td className="px-4 py-3">
                                    <div className="flex items-center gap-2.5">
                                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gemini-surface text-xs font-semibold text-gemini-primary">
                                        {initials || 'ST'}
                                      </span>
                                      <span className="font-medium text-gemini-text">{st.name}</span>
                                    </div>
                                  </td>
                                  <td className="px-4 py-3">
                                    <span className="inline-flex rounded-full bg-gemini-surface px-2.5 py-0.5 font-mono text-xs font-medium text-gemini-primary">
                                      {st.student_code ?? '—'}
                                    </span>
                                  </td>
                                  <td className="px-4 py-3 text-xs font-medium text-gemini-text">{st.room}</td>
                                  <td className="px-4 py-3">
                                    <span className="inline-flex items-center gap-1 rounded-full bg-gemini-surface px-2.5 py-0.5 font-mono text-xs text-gemini-text">
                                      <Icon name="family_restroom" size={13} className="text-gemini-muted" />
                                      {st.parent_count}
                                    </span>
                                  </td>
                                </tr>
                              );
                            })}
                            {filteredStudents.length === 0 && (
                              <tr>
                                <td colSpan={4} className="px-4 py-8 text-center text-xs text-gemini-muted">
                                  {q
                                    ? `No students matching "${search}" in ${activeSchool.name}.`
                                    : `No students enrolled in ${activeSchool.name} yet.`}
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    );
                  })()}

                  {schoolDetailTab === 'parents' && (() => {
                    const q = search.trim().toLowerCase();
                    const formatRel = (rel: string) =>
                      rel ? rel.charAt(0).toUpperCase() + rel.slice(1).toLowerCase() : 'Parent';
                    const relRank = (rel: string) =>
                      rel.toUpperCase() === 'FATHER' ? 0 : rel.toUpperCase() === 'MOTHER' ? 1 : 2;
                    const roomByStudentKey = new Map(
                      (sData?.students ?? []).map((st) => [
                        `${st.student_code ?? ''}::${st.name}`,
                        st.room,
                      ]),
                    );

                    type ParentItem = NonNullable<typeof sData>['parents'][number];
                    const groupedMap = new Map<
                      string,
                      {
                        key: string;
                        student: string;
                        student_code: string | null;
                        room: string | null;
                        parents: ParentItem[];
                      }
                    >();

                    for (const p of sData?.parents ?? []) {
                      const key = `${p.student_code ?? ''}::${p.student}`;
                      const existing = groupedMap.get(key);
                      if (existing) {
                        existing.parents.push(p);
                      } else {
                        groupedMap.set(key, {
                          key,
                          student: p.student,
                          student_code: p.student_code,
                          room: roomByStudentKey.get(key) ?? null,
                          parents: [p],
                        });
                      }
                    }

                    const groupedParents = Array.from(groupedMap.values())
                      .map((g) => ({
                        ...g,
                        parents: [...g.parents].sort(
                          (a, b) => relRank(a.relation) - relRank(b.relation),
                        ),
                      }))
                      .filter((row) => {
                        if (!q) return true;
                        return (
                          row.student.toLowerCase().includes(q) ||
                          (row.student_code ?? '').toLowerCase().includes(q) ||
                          row.parents.some(
                            (p) =>
                              p.name.toLowerCase().includes(q) ||
                              (p.email ?? '').toLowerCase().includes(q) ||
                              (p.phone ?? '').toLowerCase().includes(q) ||
                              p.relation.toLowerCase().includes(q),
                          )
                        );
                      });

                    return (
                      <div className="overflow-x-auto rounded-3xl border border-gemini-border bg-gemini-elevated shadow-[var(--card-shadow)]">
                        <table className="w-full min-w-[540px] text-left text-sm">
                          <thead className="border-b border-gemini-border bg-gemini-surface text-xs text-gemini-muted">
                            <tr>
                              <th className="px-4 py-3 font-semibold">Parent</th>
                              <th className="px-4 py-3 font-semibold">Student</th>
                              <th className="px-4 py-3 font-semibold">Contact</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gemini-border">
                            {groupedParents.map((row) => (
                              <tr key={row.key} className="transition hover:bg-gemini-hover/40">
                                <td className="px-4 py-3.5 whitespace-nowrap">
                                  <div className="space-y-1.5">
                                    {row.parents.map((p) => (
                                      <div key={p.id}>
                                        <div className="font-medium text-gemini-text">{p.name}</div>
                                        <div className="text-xs text-gemini-muted">
                                          {formatRel(p.relation)}
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                </td>
                                <td className="px-4 py-3.5 text-xs whitespace-nowrap">
                                  <div className="font-medium text-gemini-text">{row.student}</div>
                                  {(row.student_code || row.room) && (
                                    <div className="mt-0.5 text-gemini-muted">
                                      {[row.student_code, row.room].filter(Boolean).join(' · ')}
                                    </div>
                                  )}
                                </td>
                                <td className="px-4 py-3.5 text-xs text-gemini-muted">
                                  <div className="space-y-1.5">
                                    {row.parents.map((p) => (
                                      <div key={p.id}>
                                        <div>
                                          {row.parents.length > 1 ? `${formatRel(p.relation)}: ` : ''}
                                          {p.email ?? 'No email'}
                                        </div>
                                        {p.phone && <div className="font-mono">{p.phone}</div>}
                                      </div>
                                    ))}
                                  </div>
                                </td>
                              </tr>
                            ))}
                            {groupedParents.length === 0 && (
                              <tr>
                                <td colSpan={3} className="px-4 py-8 text-center text-xs text-gemini-muted">
                                  {q
                                    ? `No parents matching "${search}" in ${activeSchool.name}.`
                                    : `No parents linked in ${activeSchool.name} yet.`}
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    );
                  })()}

                  {schoolDetailTab === 'staff' && (() => {
                    const q = search.trim().toLowerCase();
                    const filteredStaff = (sData?.staff ?? []).filter(
                      (st) =>
                        !q ||
                        st.name.toLowerCase().includes(q) ||
                        (st.email ?? '').toLowerCase().includes(q),
                    );
                    return (
                      <div className="grid gap-3 sm:grid-cols-2">
                        {filteredStaff.map((st) => {
                          const initials = st.name
                            .split(/\s+/)
                            .filter(Boolean)
                            .slice(0, 2)
                            .map((w) => w[0]?.toUpperCase() ?? '')
                            .join('');
                          return (
                            <div
                              key={st.id}
                              className="flex items-start gap-3.5 rounded-3xl border border-gemini-border bg-gemini-elevated p-4 shadow-[var(--card-shadow)]"
                            >
                              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gemini-surface text-sm font-semibold text-gemini-primary">
                                {initials || 'TR'}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="truncate font-semibold text-gemini-text">{st.name}</div>
                                <div className="truncate text-xs text-gemini-muted">{st.email ?? 'No email'}</div>
                                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                                      st.is_qualified
                                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                        : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                    }`}
                                  >
                                    <Icon name={st.is_qualified ? 'verified' : 'pending'} size={12} />
                                    {st.is_qualified ? 'Qualified' : 'Pending Review'}
                                  </span>
                                  <span className="inline-flex rounded-full bg-gemini-surface px-2.5 py-0.5 font-mono text-[11px] text-gemini-muted">
                                    {st.credentials_count} credentials
                                  </span>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                        {filteredStaff.length === 0 && (
                          <div className="rounded-3xl border border-gemini-border bg-gemini-elevated p-6 text-xs text-gemini-muted sm:col-span-2">
                            {q
                              ? `No teachers matching "${search}" in ${activeSchool.name}.`
                              : `No teachers recorded for ${activeSchool.name} yet.`}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </>
              )}
            </div>
          );
        }

        return (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="google-sans-flex text-2xl font-normal">Play Schools</h1>
            <button
              type="button"
              onClick={() => {
                setOnboardStep(1);
                setModal('onboard');
              }}
              className="inline-flex items-center gap-1.5 rounded-full bg-gemini-pill px-4 py-2 text-sm font-medium text-gemini-pillText"
            >
              <Icon name="domain_add" size={18} />
              <span>Onboard School</span>
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {schoolsQuery.isLoading
              ? [1, 2, 3, 4].map((i) => (
                  <div
                    key={i}
                    className="flex animate-pulse items-center justify-between gap-3 rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-5"
                  >
                    <div className="space-y-2.5">
                      <div className="h-5 w-40 rounded-full bg-gemini-surface" />
                      <div className="h-3 w-52 rounded-full bg-gemini-surface" />
                    </div>
                    <div className="h-5 w-5 rounded-full bg-gemini-surface" />
                  </div>
                ))
              : schools
                  .filter((s) => s.name.toLowerCase().includes(search.toLowerCase()))
                  .map((school) => {
                    const roomCount = school.branches.reduce((acc, b) => acc + b.room_count, 0);
                    const studentCount = school.branches.reduce((acc, b) => acc + b.student_count, 0);
                    const memberCount = school.branches.reduce((acc, b) => acc + b.staff_and_member_count, 0);
                    return (
                      <div
                        key={school.id}
                        onClick={() => {
                          setSelectedSchoolId(school.id);
                          setSchoolDetailTab('rooms');
                        }}
                        className="flex cursor-pointer items-center justify-between gap-3 rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-5 transition hover:border-gemini-primary"
                      >
                        <div className="flex items-center gap-3">
                          <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full border border-gemini-border bg-gemini-surface">
                            {school.logo_url && !brokenLogos[school.id] ? (
                              <img
                                src={school.logo_url}
                                alt={school.name}
                                onError={() =>
                                  setBrokenLogos((prev) => ({ ...prev, [school.id]: true }))
                                }
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <Icon name="apartment" size={20} className="text-gemini-primary" />
                            )}
                          </div>
                          <div>
                            <div className="text-lg font-medium">{school.name}</div>
                            <div className="mt-0.5 text-xs text-gemini-muted">
                              {roomCount} classes · {studentCount} students · {memberCount} members
                            </div>
                          </div>
                        </div>
                        <div
                          className="relative shrink-0"
                          data-school-menu
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setSchoolListMenuId((cur) => (cur === school.id ? null : school.id))
                            }
                            aria-label={`Actions for ${school.name}`}
                            title="Actions"
                            className="flex h-9 w-9 items-center justify-center rounded-full text-gemini-muted transition hover:bg-gemini-hover hover:text-gemini-text"
                          >
                            <Icon name="more_vert" size={20} />
                          </button>
                          {schoolListMenuId === school.id && (
                            <div className="absolute right-0 z-20 mt-1.5 w-56 rounded-2xl border border-gemini-border bg-gemini-elevated p-1.5 shadow-lg">
                              <button
                                type="button"
                                onClick={() => {
                                  setSchoolListMenuId(null);
                                  setSelectedSchoolId(school.id);
                                  setSchoolDetailTab('rooms');
                                }}
                                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-gemini-text hover:bg-gemini-hover"
                              >
                                <Icon name="info" size={16} className="text-gemini-primary" />
                                <span>Show Details</span>
                              </button>
                              <button
                                type="button"
                                disabled={enteringSchoolId === school.id}
                                onClick={async () => {
                                  setSchoolListMenuId(null);
                                  setEnteringSchoolId(school.id);
                                  try {
                                    const res = await apiFetch<{
                                      access_token: string;
                                      org_id: string;
                                      branch_id: string;
                                      role: PortalRole;
                                    }>(`/super-admin/schools/${school.id}/enter`, {
                                      method: 'POST',
                                      roleOverride: 'HQ_SUPER_ADMIN',
                                      body: JSON.stringify({
                                        branch_id: school.branches[0]?.id,
                                      }),
                                    });
                                    setSession({
                                      token: res.access_token,
                                      orgId: res.org_id,
                                      branchId: res.branch_id,
                                      role: res.role,
                                    });
                                    router.push('/admin');
                                  } catch (err) {
                                    notify(
                                      'err',
                                      err instanceof Error
                                        ? err.message
                                        : 'Could not enter school admin.',
                                    );
                                  } finally {
                                    setEnteringSchoolId(null);
                                  }
                                }}
                                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-gemini-text hover:bg-gemini-hover disabled:opacity-50"
                              >
                                <Icon name="login" size={16} className="text-gemini-primary" />
                                <span>
                                  {enteringSchoolId === school.id ? 'Entering...' : 'Enter Admin'}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setSchoolListMenuId(null);
                                  setUserForm((f) => ({
                                    ...f,
                                    organization_id: school.id,
                                    branch_id: school.branches[0]?.id ?? '',
                                    role: 'BRANCH_ADMIN',
                                  }));
                                  setModal('user');
                                }}
                                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-gemini-text hover:bg-gemini-hover"
                              >
                                <Icon name="person_add" size={16} />
                                <span>+ Add Owner / Admin</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setSchoolListMenuId(null);
                                  setRegenConfirmText('');
                                  setRegenModalSchool({ id: school.id, name: school.name });
                                }}
                                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-gemini-text hover:bg-gemini-hover"
                              >
                                <Icon name="key" size={16} />
                                <span>Regenerate Password</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
          </div>
        </div>
        );
      })()}

      {tab === 'subscriptions' && (() => {
        const subs = subscriptionsQuery.data?.subscriptions ?? [];
        const coupons = couponsQuery.data?.coupons ?? [];
        const catalogPlans = plansQuery.data?.plans ?? [];
        const cycleLabel: Record<'MONTHLY' | 'SIX_MONTH' | 'YEARLY', string> = {
          MONTHLY: 'Monthly',
          SIX_MONTH: '6 Months',
          YEARLY: 'Yearly',
        };

        return (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="google-sans-flex text-2xl font-normal">
                  {subPage === 'plans'
                    ? 'Subscriptions'
                    : subPage === 'catalog'
                      ? 'Plan Catalog'
                      : 'Coupons'}
                </h1>
                <p className="mt-1 text-xs text-gemini-muted">
                  {subPage === 'plans'
                    ? 'Manage active Play School subscriptions, seat usage, and read-only status.'
                    : subPage === 'catalog'
                      ? 'Create and edit centralized subscription plans shown during onboarding and school upgrades.'
                      : 'Manage discount coupons for school plans.'}
                </p>
              </div>
              {subPage === 'catalog' && (
                <button
                  type="button"
                  onClick={() => {
                    setCatalogPlanForm({
                      id: '',
                      name: '',
                      seat_limit: '100',
                      description: '',
                      badge: '',
                      monthly_price_inr: '2999',
                      six_month_price_inr: '15999',
                      yearly_price_inr: '29999',
                      featuresText:
                        'Up to 100 combined users\nAttendance & Daily Reports\nFee Collect & Receipts',
                    });
                    setModal('plan');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full bg-gemini-pill px-4 py-2 text-sm font-medium text-gemini-pillText"
                >
                  <Icon name="add" size={16} />
                  <span>+ Create Plan</span>
                </button>
              )}
              {subPage === 'coupons' && (
                <button
                  type="button"
                  onClick={() => {
                    setCouponForm({
                      id: '',
                      code: '',
                      tier: 'FESTIVAL',
                      discount_type: 'PERCENT',
                      discount_value: '20',
                      valid_until: '',
                      max_uses: '',
                    });
                    setModal('coupon');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full bg-gemini-pill px-4 py-2 text-sm font-medium text-gemini-pillText"
                >
                  <Icon name="local_offer" size={16} />
                  <span>+ Create Coupon</span>
                </button>
              )}
            </div>

            {/* Sub-page Switcher: Play School Plans vs Plan Catalog vs Coupons */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setSubPage('plans')}
                className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-medium transition ${
                  subPage === 'plans'
                    ? 'bg-gemini-pill text-gemini-pillText'
                    : 'bg-gemini-surface text-gemini-text hover:bg-gemini-hover'
                }`}
              >
                <Icon name="apartment" size={16} />
                <span>Play School Plans</span>
                <span className="font-mono text-[11px] opacity-80">{subs.length}</span>
              </button>
              <button
                type="button"
                onClick={() => setSubPage('catalog')}
                className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-medium transition ${
                  subPage === 'catalog'
                    ? 'bg-gemini-pill text-gemini-pillText'
                    : 'bg-gemini-surface text-gemini-text hover:bg-gemini-hover'
                }`}
              >
                <Icon name="workspace_premium" size={16} />
                <span>Plan Catalog</span>
                <span className="font-mono text-[11px] opacity-80">{catalogPlans.length}</span>
              </button>
              <button
                type="button"
                onClick={() => setSubPage('coupons')}
                className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-medium transition ${
                  subPage === 'coupons'
                    ? 'bg-gemini-pill text-gemini-pillText'
                    : 'bg-gemini-surface text-gemini-text hover:bg-gemini-hover'
                }`}
              >
                <Icon name="local_offer" size={16} />
                <span>Coupons</span>
                <span className="font-mono text-[11px] opacity-80">{coupons.length}</span>
              </button>
            </div>

            {/* School Subscriptions Page */}
            {subPage === 'plans' && (
            <div className="space-y-3">
              <div className="grid gap-3 md:grid-cols-2">
                {subs.map((sub) => {
                  const pct = Math.min(100, Math.round((sub.seats_used / Math.max(1, sub.seat_limit)) * 100));
                  const schoolObj = schools.find((s) => s.id === sub.organization_id);
                  return (
                    <div
                      key={sub.organization_id}
                      className="flex flex-col justify-between gap-3 rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-5"
                    >
                      <div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="font-medium text-gemini-text">{sub.school_name}</div>
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                                !sub.has_plan
                                  ? 'bg-gemini-surface text-gemini-muted'
                                  : sub.read_only
                                    ? 'bg-red-500/15 text-red-700 dark:text-red-300'
                                    : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              }`}
                            >
                              {!sub.has_plan
                                ? 'No Plan'
                                : sub.read_only
                                  ? `${sub.status === 'SUSPENDED' ? 'Suspended' : 'Expired'} · Read-Only`
                                  : 'Active'}
                            </span>
                            {schoolObj && (
                              <button
                                type="button"
                                disabled={enteringSchoolId === schoolObj.id}
                                onClick={async () => {
                                  setEnteringSchoolId(schoolObj.id);
                                  try {
                                    const res = await apiFetch<{
                                      access_token: string;
                                      org_id: string;
                                      branch_id: string;
                                      role: PortalRole;
                                    }>(`/super-admin/schools/${schoolObj.id}/enter`, {
                                      method: 'POST',
                                      roleOverride: 'HQ_SUPER_ADMIN',
                                      body: JSON.stringify({ branch_id: schoolObj.branches[0]?.id }),
                                    });
                                    setSession({
                                      token: res.access_token,
                                      orgId: res.org_id,
                                      branchId: res.branch_id,
                                      role: res.role,
                                    });
                                    router.push('/admin');
                                  } catch (err) {
                                    notify('err', err instanceof Error ? err.message : 'Could not enter school.');
                                  } finally {
                                    setEnteringSchoolId(null);
                                  }
                                }}
                                aria-label={`Enter ${sub.school_name} Admin`}
                                title={`Enter ${sub.school_name} Admin`}
                                className="flex h-7 w-7 items-center justify-center rounded-full text-gemini-muted transition hover:bg-gemini-hover hover:text-gemini-text disabled:opacity-40"
                              >
                                <Icon name="chevron_right" size={18} />
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-gemini-muted">
                          <span className="rounded-full bg-gemini-surface px-2.5 py-0.5 font-mono text-gemini-text">
                            {sub.plan_name || `Up to ${sub.seat_limit} users`}
                          </span>
                          <span className="font-mono text-[11px]">({sub.seat_limit} seats)</span>
                          {sub.has_plan && (
                            <>
                              <span>· {cycleLabel[sub.cycle]}</span>
                              <span>· ₹{sub.final_price_inr.toLocaleString('en-IN')}</span>
                              {sub.coupon_code && (
                                <span className="rounded-full bg-gemini-pill px-2 py-0.5 font-mono text-[11px] text-gemini-pillText">
                                  {sub.coupon_code}
                                </span>
                              )}
                            </>
                          )}
                        </div>

                        <div className="mt-3">
                          <div className="flex items-center justify-between text-xs text-gemini-muted">
                            <span>
                              Combined Seats: <strong className="text-gemini-text">{sub.seats_used}</strong> / {sub.seat_limit}
                            </span>
                            <span className="text-[11px]">
                              {sub.students_count} students + {sub.staff_count} staff/admins
                            </span>
                          </div>
                          <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-gemini-surface">
                            <div
                              className={`h-full rounded-full transition-all ${
                                pct >= 90 ? 'bg-red-500' : 'bg-gemini-primary'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>

                        {sub.expires_at && (
                          <div className="mt-2 text-[11px] text-gemini-muted">
                            Expires: {new Date(sub.expires_at).toLocaleDateString('en-IN')}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            const pricing = subscriptionsQuery.data?.catalog?.pricing;
                            const seatNum = sub.seat_limit || 100;
                            const cycle = sub.cycle ?? 'MONTHLY';
                            const defaultPrice =
                              sub.has_plan && sub.base_price_inr > 0
                                ? sub.base_price_inr
                                : (pricing?.[seatNum]?.[cycle] ?? 2999);
                            setPlanForm({
                              organization_id: sub.organization_id,
                              school_name: sub.school_name,
                              plan_name: sub.plan_name || `Up to ${seatNum} Users`,
                              seat_limit: String(seatNum),
                              cycle,
                              base_price_inr: String(defaultPrice),
                              coupon_code: '',
                            });
                            setModal('assign-plan');
                          }}
                          className="inline-flex items-center gap-1 rounded-full bg-gemini-pill px-3.5 py-1.5 text-xs font-medium text-gemini-pillText hover:opacity-90"
                        >
                          <Icon name="upgrade" size={15} />
                          <span>{sub.has_plan ? 'Renew / Change Plan' : 'Assign Plan'}</span>
                        </button>

                        {sub.has_plan && (
                          <button
                            type="button"
                            onClick={async () => {
                              const nextStatus = sub.read_only ? 'ACTIVE' : 'EXPIRED';
                              try {
                                await apiFetch(`/super-admin/subscriptions/${sub.organization_id}/status`, {
                                  method: 'PATCH',
                                  roleOverride: 'HQ_SUPER_ADMIN',
                                  body: JSON.stringify({ status: nextStatus }),
                                });
                                await subscriptionsQuery.refetch();
                                notify(
                                  'ok',
                                  nextStatus === 'EXPIRED'
                                    ? `${sub.school_name} is now Expired (Read-Only for school users).`
                                    : `Reactivated ${sub.school_name}.`,
                                );
                              } catch (err) {
                                notify('err', err instanceof Error ? err.message : 'Could not update plan status.');
                              }
                            }}
                            className={`inline-flex items-center gap-1 rounded-full border border-gemini-border px-3 py-1.5 text-xs font-medium hover:bg-gemini-hover ${
                              sub.read_only
                                ? 'text-emerald-700 dark:text-emerald-300'
                                : 'text-amber-700 dark:text-amber-300'
                            }`}
                          >
                            <Icon name={sub.read_only ? 'lock_open' : 'lock'} size={14} />
                            <span>{sub.read_only ? 'Reactivate' : 'Set Read-Only'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            )}

            {/* Plan Catalog Page */}
            {subPage === 'catalog' && (
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {catalogPlans.map((p) => (
                  <div
                    key={p.id}
                    className="flex flex-col justify-between rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-5"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-base font-semibold text-gemini-text">{p.name}</span>
                          {p.badge && (
                            <span className="rounded-full bg-gemini-pill px-2.5 py-0.5 text-[10px] font-semibold uppercase text-gemini-pillText">
                              {p.badge}
                            </span>
                          )}
                          {!p.is_active && (
                            <span className="rounded-full bg-gemini-surface px-2 py-0.5 text-[10px] text-gemini-muted">
                              Inactive
                            </span>
                          )}
                        </div>
                        <div className="relative shrink-0" data-catalog-menu>
                          <button
                            type="button"
                            onClick={() =>
                              setOpenCatalogMenuId((cur) => (cur === p.id ? null : p.id))
                            }
                            aria-label={`More actions for ${p.name}`}
                            className="flex h-8 w-8 items-center justify-center rounded-full text-gemini-muted hover:bg-gemini-hover"
                          >
                            <Icon name="more_vert" size={18} />
                          </button>
                          {openCatalogMenuId === p.id && (
                            <div className="absolute right-0 z-30 mt-1 w-44 rounded-2xl border border-gemini-border bg-gemini-elevated p-1.5 text-gemini-text shadow-lg">
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenCatalogMenuId(null);
                                  setCatalogPlanForm({
                                    id: p.id,
                                    name: p.name,
                                    seat_limit: String(p.seat_limit),
                                    description: p.description,
                                    badge: p.badge ?? '',
                                    monthly_price_inr: String(p.monthly_price_inr),
                                    six_month_price_inr: String(p.six_month_price_inr),
                                    yearly_price_inr: String(p.yearly_price_inr),
                                    featuresText: p.features.join('\n'),
                                  });
                                  setModal('plan');
                                }}
                                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs hover:bg-gemini-hover"
                              >
                                <Icon name="edit" size={15} />
                                <span>Edit Plan</span>
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  setOpenCatalogMenuId(null);
                                  try {
                                    await apiFetch(`/super-admin/plans/${p.id}`, {
                                      method: 'PATCH',
                                      roleOverride: 'HQ_SUPER_ADMIN',
                                      body: JSON.stringify({ is_active: !p.is_active }),
                                    });
                                    await plansQuery.refetch();
                                    notify('ok', `${p.name} is now ${!p.is_active ? 'Active' : 'Inactive'}.`);
                                  } catch (err) {
                                    notify('err', err instanceof Error ? err.message : 'Could not update plan.');
                                  }
                                }}
                                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs hover:bg-gemini-hover"
                              >
                                <Icon name={p.is_active ? 'pause_circle' : 'check_circle'} size={15} />
                                <span>{p.is_active ? 'Deactivate' : 'Activate'}</span>
                              </button>
                              <div className="my-1 border-t border-gemini-border" />
                              <button
                                type="button"
                                onClick={async () => {
                                  setOpenCatalogMenuId(null);
                                  try {
                                    await apiFetch(`/super-admin/plans/${p.id}`, {
                                      method: 'DELETE',
                                      roleOverride: 'HQ_SUPER_ADMIN',
                                    });
                                    await plansQuery.refetch();
                                    notify('ok', `Deleted plan ${p.name}.`);
                                  } catch (err) {
                                    notify('err', err instanceof Error ? err.message : 'Could not delete plan.');
                                  }
                                }}
                                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs text-red-600 hover:bg-red-500/10 dark:text-red-400"
                              >
                                <Icon name="delete" size={15} />
                                <span>Delete Plan</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </div>

                      {p.description && (
                        <p className="mt-1 text-xs text-gemini-muted">{p.description}</p>
                      )}

                      <div className="mt-3 flex items-baseline gap-1">
                        <span className="font-mono text-2xl font-bold text-gemini-text">
                          ₹{p.monthly_price_inr.toLocaleString('en-IN')}
                        </span>
                        <span className="text-xs text-gemini-muted">/ month</span>
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-gemini-muted">
                        6 Mo: ₹{p.six_month_price_inr.toLocaleString('en-IN')} · Yr: ₹{p.yearly_price_inr.toLocaleString('en-IN')}
                      </div>

                      <div className="mt-3 space-y-1.5 border-t border-gemini-border pt-3">
                        {p.features.map((feat, idx) => (
                          <div key={idx} className="flex items-start gap-2 text-xs text-gemini-text">
                            <Icon name="check_circle" size={14} className="mt-0.5 shrink-0 text-gemini-primary" />
                            <span>{feat}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Coupons Page */}
            {subPage === 'coupons' && (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {coupons.map((c) => (
                  <div
                    key={c.id}
                    className="flex flex-col justify-between gap-3 rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-4"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-bold text-gemini-text">{c.code}</span>
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                              c.is_active
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'bg-gemini-surface text-gemini-muted'
                            }`}
                          >
                            {c.is_active ? 'Active' : 'Inactive'}
                          </span>
                        </div>

                        <div className="relative shrink-0" data-coupon-menu>
                          <button
                            type="button"
                            onClick={() =>
                              setOpenCouponMenuId((cur) => (cur === c.id ? null : c.id))
                            }
                            aria-label={`More actions for ${c.code}`}
                            className="flex h-8 w-8 items-center justify-center rounded-full text-gemini-muted hover:bg-gemini-hover"
                          >
                            <Icon name="more_vert" size={18} />
                          </button>
                          {openCouponMenuId === c.id && (
                            <div className="absolute right-0 z-30 mt-1 w-44 rounded-2xl border border-gemini-border bg-gemini-elevated p-1.5 text-gemini-text shadow-lg">
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenCouponMenuId(null);
                                  setCouponForm({
                                    id: c.id,
                                    code: c.code,
                                    tier: c.tier,
                                    discount_type: c.discount_type,
                                    discount_value: String(c.discount_value),
                                    valid_until: c.valid_until ? c.valid_until.slice(0, 10) : '',
                                    max_uses: c.max_uses !== null ? String(c.max_uses) : '',
                                  });
                                  setModal('coupon');
                                }}
                                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs hover:bg-gemini-hover"
                              >
                                <Icon name="edit" size={15} />
                                <span>Edit Coupon</span>
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  setOpenCouponMenuId(null);
                                  try {
                                    await apiFetch(`/super-admin/coupons/${c.id}`, {
                                      method: 'PATCH',
                                      roleOverride: 'HQ_SUPER_ADMIN',
                                      body: JSON.stringify({ is_active: !c.is_active }),
                                    });
                                    await couponsQuery.refetch();
                                    notify('ok', `${c.code} is now ${!c.is_active ? 'Active' : 'Inactive'}.`);
                                  } catch (err) {
                                    notify('err', err instanceof Error ? err.message : 'Could not update coupon.');
                                  }
                                }}
                                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs hover:bg-gemini-hover"
                              >
                                <Icon name={c.is_active ? 'pause_circle' : 'check_circle'} size={15} />
                                <span>{c.is_active ? 'Deactivate' : 'Activate'}</span>
                              </button>
                              <div className="my-1 border-t border-gemini-border" />
                              <button
                                type="button"
                                onClick={async () => {
                                  setOpenCouponMenuId(null);
                                  try {
                                    await apiFetch(`/super-admin/coupons/${c.id}`, {
                                      method: 'DELETE',
                                      roleOverride: 'HQ_SUPER_ADMIN',
                                    });
                                    await couponsQuery.refetch();
                                    notify('ok', `Deleted coupon ${c.code}.`);
                                  } catch (err) {
                                    notify('err', err instanceof Error ? err.message : 'Could not delete coupon.');
                                  }
                                }}
                                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs text-red-600 hover:bg-red-500/10 dark:text-red-400"
                              >
                                <Icon name="delete" size={15} />
                                <span>Delete Coupon</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="mt-1.5 text-xs font-medium text-gemini-primary">
                        {c.discount_type === 'PERCENT'
                          ? `${c.discount_value}% OFF`
                          : `₹${c.discount_value.toLocaleString('en-IN')} OFF`}
                      </div>
                      <div className="mt-1 text-[11px] text-gemini-muted">
                        Used: {c.used_count}
                        {c.max_uses !== null ? ` / ${c.max_uses}` : ' (unlimited)'}
                        {c.valid_until
                          ? ` · Valid until ${new Date(c.valid_until).toLocaleDateString('en-IN')}`
                          : ''}
                      </div>
                    </div>
                  </div>
                ))}
                {coupons.length === 0 && (
                  <div className="rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-6 text-xs text-gemini-muted sm:col-span-2 lg:col-span-3">
                    No coupons created yet. Click &quot;+ Create Coupon&quot; to add Bronze, Silver, Gold, or Festival discount codes.
                  </div>
                )}
              </div>
            </div>
            )}
          </div>
        );
      })()}

      {tab === 'messages' && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
            <div>
              <h1 className="google-sans-flex text-2xl font-normal">Messaging</h1>
              <p className="text-xs text-gemini-muted">
                Chat one to one with parents and teachers, follow parent ↔ teacher chats, or message a whole class.
              </p>
            </div>
            <div className="flex gap-1.5 rounded-full bg-gemini-surface p-1">
              <button
                type="button"
                onClick={() => setMsgChannel('parent')}
                className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                  msgChannel === 'parent'
                    ? 'bg-gemini-pill text-gemini-pillText shadow-sm'
                    : 'text-gemini-muted hover:text-gemini-text'
                }`}
              >
                Parent
              </button>
              <button
                type="button"
                onClick={() => setMsgChannel('staff')}
                className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                  msgChannel === 'staff'
                    ? 'bg-gemini-pill text-gemini-pillText shadow-sm'
                    : 'text-gemini-muted hover:text-gemini-text'
                }`}
              >
                Teacher
              </button>
              <button
                type="button"
                onClick={() => setMsgChannel('parentTeacher')}
                className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                  msgChannel === 'parentTeacher'
                    ? 'bg-gemini-pill text-gemini-pillText shadow-sm'
                    : 'text-gemini-muted hover:text-gemini-text'
                }`}
              >
                Parent ↔ Teacher
              </button>
              <button
                type="button"
                onClick={() => setMsgChannel('class')}
                className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                  msgChannel === 'class'
                    ? 'bg-gemini-pill text-gemini-pillText shadow-sm'
                    : 'text-gemini-muted hover:text-gemini-text'
                }`}
              >
                Class Groups
              </button>
            </div>
          </div>

          <div className="flex min-h-0 flex-1 overflow-hidden border-t border-gemini-border">
            <StaffChatInbox
              mode="ADMIN"
              channel={
                msgChannel === 'parent'
                  ? 'PARENT'
                  : msgChannel === 'staff'
                    ? 'STAFF'
                    : msgChannel === 'parentTeacher'
                      ? 'PARENT_TEACHER'
                      : 'CLASS'
              }
              searchQuery={search}
            />
          </div>
        </div>
      )}

      {tab === 'broadcast' && (
        <BroadcastComposer roleScope="SUPER_ADMIN" onSent={(msg) => notify('ok', msg)} />
      )}

      {tab === 'profile' && (() => {
        const session = getSession();
        return (
          <div className="space-y-5">
            <h1 className="google-sans-flex text-2xl font-normal">Super Admin Profile</h1>
            <div className="rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  <div className="flex h-14 w-14 items-center justify-center rounded-full bg-gemini-pill text-lg font-semibold text-gemini-pillText">
                    {(session.fullName || 'SA')
                      .split(/\s+/)
                      .slice(0, 2)
                      .map((w) => w[0]?.toUpperCase() ?? '')
                      .join('')}
                  </div>
                  <div>
                    <div className="text-lg font-medium">{session.fullName || 'Platform Super Admin'}</div>
                    <div className="text-xs text-gemini-muted">
                      Role: HQ Super Admin · SaaS Platform Operator
                    </div>
                  </div>
                </div>
                <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-medium text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200">
                  Active Platform Session
                </span>
              </div>
              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                <div className="rounded-2xl bg-gemini-elevated p-4">
                  <div className="text-xs text-gemini-muted">Onboarded Schools</div>
                  <div className="mt-1 font-mono text-2xl font-medium">{kpis.organizations}</div>
                </div>
                <div className="rounded-2xl bg-gemini-elevated p-4">
                  <div className="text-xs text-gemini-muted">Platform Users</div>
                  <div className="mt-1 font-mono text-2xl font-medium">{kpis.users}</div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Dynamic 4-Step Play School Onboarding Wizard */}
      {regenModalSchool && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => !regenBusy && setRegenModalSchool(null)}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (regenConfirmText.trim().toUpperCase() !== 'CONFIRM' || regenBusy) return;
              setRegenBusy(true);
              try {
                const res = await apiFetch<{
                  school_name: string;
                  full_name: string;
                  email: string;
                  temporary_password: string;
                }>(`/super-admin/schools/${regenModalSchool.id}/regenerate-admin-password`, {
                  method: 'POST',
                  roleOverride: 'HQ_SUPER_ADMIN',
                });
                setRegenModalSchool(null);
                setRegenConfirmText('');
                setIssuedCredentials({
                  schoolName: res.school_name,
                  roleTitle: 'Admin',
                  fullName: res.full_name,
                  email: res.email,
                  password: res.temporary_password,
                });
                refreshAll();
                notify('ok', `Admin password regenerated for ${res.school_name}.`);
              } catch (err) {
                notify(
                  'err',
                  err instanceof Error ? err.message : 'Could not regenerate admin password.',
                );
              } finally {
                setRegenBusy(false);
              }
            }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-3xl border border-gemini-border bg-gemini-elevated p-6 shadow-xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-gemini-text">
                  Regenerate Admin Password
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-gemini-muted">
                  This will replace the current Admin login password for{' '}
                  <span className="font-semibold text-gemini-text">{regenModalSchool.name}</span>.
                  Type <span className="font-mono font-bold text-gemini-text">CONFIRM</span> below
                  to proceed.
                </p>
              </div>
              <button
                type="button"
                disabled={regenBusy}
                onClick={() => setRegenModalSchool(null)}
                aria-label="Close"
                className="flex h-8 w-8 items-center justify-center rounded-full text-gemini-muted hover:bg-gemini-hover"
              >
                <Icon name="close" size={18} />
              </button>
            </div>

            <input
              type="text"
              autoFocus
              placeholder="Type CONFIRM"
              value={regenConfirmText}
              onChange={(e) => setRegenConfirmText(e.target.value)}
              className="mt-4 w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 font-mono text-sm focus:border-gemini-primary focus:outline-none"
            />

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={regenBusy}
                onClick={() => setRegenModalSchool(null)}
                className="rounded-full border border-gemini-border bg-gemini-surface px-4 py-2 text-xs font-medium text-gemini-text hover:bg-gemini-hover"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={regenConfirmText.trim().toUpperCase() !== 'CONFIRM' || regenBusy}
                className="rounded-full bg-gemini-pill px-4 py-2 text-xs font-semibold text-gemini-pillText transition hover:opacity-90 disabled:opacity-50"
              >
                {regenBusy ? 'Regenerating...' : 'Regenerate Password'}
              </button>
            </div>
          </form>
        </div>
      )}

      {modal === 'onboard' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form
            onSubmit={handleOnboardSubmit}
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-4xl bg-gemini-elevated p-6 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-medium">Onboard Play School</h3>
                <p className="text-xs text-gemini-muted">Step {onboardStep} of 2</p>
              </div>
              <button
                type="button"
                onClick={() => setModal(null)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface"
              >
                <Icon name="close" size={18} />
              </button>
            </div>

            {/* Step Indicator */}
            <div className="mt-4 grid grid-cols-2 gap-1.5">
              {[1, 2].map((step) => (
                <div
                  key={step}
                  className={`h-1.5 rounded-full ${
                    step <= onboardStep ? 'bg-gemini-primary' : 'bg-gemini-surface'
                  }`}
                />
              ))}
            </div>

            {onboardStep === 1 && (
              <div className="mt-5 space-y-3">
                <div className="text-sm font-medium">1. Play School Details</div>
                <input
                  required
                  placeholder="Play School Name (e.g. Little Stars)"
                  value={onboardForm.school_name}
                  onChange={(e) => setOnboardForm({ ...onboardForm, school_name: e.target.value })}
                  className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
                />
                <div className="flex items-center gap-3 rounded-2xl border border-gemini-border bg-gemini-surfaceAlt p-3">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full border border-gemini-border bg-gemini-surface">
                    {onboardForm.logo_url ? (
                      <img
                        src={onboardForm.logo_url}
                        alt="School logo preview"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <Icon name="school" size={22} className="text-gemini-primary" />
                    )}
                  </div>
                  <div className="flex flex-1 flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-medium text-gemini-text">
                        School / Academy Logo (optional)
                      </div>
                      <div className="text-[11px] text-gemini-muted">
                        Can also be changed later in Academy Settings
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-gemini-surface px-3 py-1.5 text-xs font-medium text-gemini-text hover:bg-gemini-hover">
                        <Icon name="upload" size={14} />
                        <span>{onboardForm.logo_url ? 'Change' : 'Upload'}</span>
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            e.target.value = '';
                            const reader = new FileReader();
                            reader.onload = () => {
                              if (typeof reader.result === 'string') {
                                setOnboardForm((prev) => ({
                                  ...prev,
                                  logo_url: reader.result as string,
                                }));
                              }
                            };
                            reader.readAsDataURL(file);
                          }}
                        />
                      </label>
                      {onboardForm.logo_url && (
                        <button
                          type="button"
                          onClick={() => setOnboardForm((prev) => ({ ...prev, logo_url: '' }))}
                          className="text-xs font-medium text-allergy hover:underline"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {onboardStep === 2 && (
              <div className="mt-5 space-y-3">
                <div className="text-sm font-medium">2. Director / Founder / Principal Account</div>
                <div className="grid grid-cols-3 gap-2">
                  {(['Director', 'Founder', 'Principal'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setAdminTitle(t)}
                      className={`rounded-2xl py-2 text-xs font-medium transition ${
                        adminTitle === t
                          ? 'bg-gemini-pill text-gemini-pillText'
                          : 'border border-gemini-border bg-gemini-surfaceAlt text-gemini-muted'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
                <input
                  required
                  placeholder={`${adminTitle} Full Name`}
                  value={onboardForm.admin_name}
                  onChange={(e) => setOnboardForm({ ...onboardForm, admin_name: e.target.value })}
                  className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
                />
                <input
                  required
                  type="email"
                  placeholder={`${adminTitle} Email`}
                  value={onboardForm.admin_email}
                  onChange={(e) => setOnboardForm({ ...onboardForm, admin_email: e.target.value })}
                  className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
                />
                <div className="flex gap-2">
                  <input
                    required
                    type="text"
                    minLength={6}
                    placeholder="Auto-generated password"
                    value={onboardForm.admin_password}
                    onChange={(e) =>
                      setOnboardForm({ ...onboardForm, admin_password: e.target.value })
                    }
                    className="min-w-0 flex-1 rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 font-mono text-sm focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setOnboardForm({
                        ...onboardForm,
                        admin_password: generateAdminPassword(),
                      })
                    }
                    className="shrink-0 rounded-2xl bg-gemini-surface px-3.5 py-2.5 text-xs font-medium hover:bg-gemini-hover"
                  >
                    Generate
                  </button>
                </div>

                <div className="pt-2 border-t border-gemini-border space-y-2">
                  <label className="block text-xs font-medium text-gemini-muted">
                    Choose Subscription Plan (Optional)
                  </label>
                  <select
                    value={onboardForm.plan_id}
                    onChange={(e) => setOnboardForm({ ...onboardForm, plan_id: e.target.value })}
                    className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
                  >
                    <option value="">No Plan (Assign Later)</option>
                    {(plansQuery.data?.plans ?? [])
                      .filter((p) => p.is_active)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.seat_limit} users · ₹{p.monthly_price_inr.toLocaleString('en-IN')}/mo)
                        </option>
                      ))}
                  </select>
                  {onboardForm.plan_id && (
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={onboardForm.cycle}
                        onChange={(e) =>
                          setOnboardForm({
                            ...onboardForm,
                            cycle: e.target.value as 'MONTHLY' | 'SIX_MONTH' | 'YEARLY',
                          })
                        }
                        className="rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3 py-2 text-xs focus:outline-none"
                      >
                        <option value="MONTHLY">Monthly</option>
                        <option value="SIX_MONTH">6 Months</option>
                        <option value="YEARLY">Yearly</option>
                      </select>
                      <input
                        placeholder="Coupon Code"
                        value={onboardForm.coupon_code}
                        onChange={(e) =>
                          setOnboardForm({ ...onboardForm, coupon_code: e.target.value.toUpperCase() })
                        }
                        className="rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3 py-2 font-mono text-xs uppercase focus:outline-none"
                      />
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="mt-6 flex gap-2">
              {onboardStep > 1 ? (
                <button
                  type="button"
                  onClick={() => setOnboardStep(1)}
                  className="min-h-[44px] flex-1 rounded-full bg-gemini-surface text-sm font-medium"
                >
                  Back
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setModal(null)}
                  className="min-h-[44px] flex-1 rounded-full bg-gemini-surface text-sm font-medium"
                >
                  Cancel
                </button>
              )}

              {onboardStep < 2 ? (
                <button
                  type="button"
                  onClick={() => {
                    if (!onboardForm.admin_password) {
                      setOnboardForm((f) => ({ ...f, admin_password: generateAdminPassword() }));
                    }
                    setOnboardStep(2);
                  }}
                  className="min-h-[44px] flex-1 rounded-full bg-gemini-pill text-sm font-medium text-gemini-pillText"
                >
                  Next
                </button>
              ) : (
                <button
                  type="submit"
                  className="min-h-[44px] flex-1 rounded-full bg-gemini-primary text-sm font-medium text-white dark:text-black"
                >
                  Launch School
                </button>
              )}
            </div>
          </form>
        </div>
      )}

      {/* Modal: Add Branch */}
      {modal === 'branch' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form
            onSubmit={handleAddBranch}
            className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-4xl bg-gemini-elevated p-6 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium">Add Branch</h3>
              <button
                type="button"
                onClick={() => setModal(null)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <select
                required
                value={branchTargetOrgId}
                onChange={(e) => setBranchTargetOrgId(e.target.value)}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              >
                {schools.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <input
                required
                placeholder="Branch Name"
                value={branchName}
                onChange={(e) => setBranchName(e.target.value)}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              />
            </div>
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={() => setModal(null)}
                className="min-h-[44px] flex-1 rounded-full bg-gemini-surface text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[44px] flex-1 rounded-full bg-gemini-pill text-sm font-medium text-gemini-pillText"
              >
                Save Branch
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Create User */}
      {modal === 'user' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form
            onSubmit={handleCreateUser}
            className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-4xl bg-gemini-elevated p-6 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium">Create User</h3>
              <button
                type="button"
                onClick={() => setModal(null)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <input
                required
                placeholder="Full Name"
                value={userForm.full_name}
                onChange={(e) => setUserForm({ ...userForm, full_name: e.target.value })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              />
              <input
                required
                type="email"
                placeholder="Email"
                value={userForm.email}
                onChange={(e) => setUserForm({ ...userForm, email: e.target.value })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              />
              <input
                required
                type="password"
                minLength={6}
                placeholder="Password"
                value={userForm.password}
                onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              />
              {selectedSchoolId ? (
                <div className="flex items-center justify-between rounded-2xl border border-gemini-border bg-gemini-surface px-4 py-2.5 text-sm">
                  <span className="text-xs text-gemini-muted">Play School</span>
                  <span className="font-medium text-gemini-text">
                    {schools.find((s) => s.id === selectedSchoolId)?.name ?? 'Selected School'}
                  </span>
                </div>
              ) : (
                <select
                  value={userForm.organization_id}
                  onChange={(e) => setUserForm({ ...userForm, organization_id: e.target.value })}
                  className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
                >
                  {schools.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              )}
              <select
                value={userForm.role}
                onChange={(e) => setUserForm({ ...userForm, role: e.target.value as PortalRole })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              >
                <option value="BRANCH_ADMIN">School Admin</option>
                <option value="TEACHER">Teacher</option>
                <option value="PARENT">Parent</option>
                <option value="HQ_SUPER_ADMIN">Super Admin</option>
              </select>
            </div>
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={() => setModal(null)}
                className="min-h-[44px] flex-1 rounded-full bg-gemini-surface text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[44px] flex-1 rounded-full bg-gemini-pill text-sm font-medium text-gemini-pillText"
              >
                Create
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Assign / Renew School Subscription */}
      {modal === 'assign-plan' && (() => {
        const pricing = subscriptionsQuery.data?.catalog?.pricing;
        const basePrice = Math.max(0, Number(planForm.base_price_inr) || 0);
        const matchedCoupon = (couponsQuery.data?.coupons ?? []).find(
          (c) => c.is_active && c.code === planForm.coupon_code.trim().toUpperCase(),
        );
        const discount = matchedCoupon
          ? matchedCoupon.discount_type === 'PERCENT'
            ? Math.round((basePrice * Math.min(100, matchedCoupon.discount_value)) / 100)
            : Math.min(basePrice, matchedCoupon.discount_value)
          : 0;
        const finalPrice = Math.max(0, basePrice - discount);

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setAssigningPlan(true);
                try {
                  const seatNum = Math.max(1, Number(planForm.seat_limit) || 100);
                  await apiFetch('/super-admin/subscriptions/assign', {
                    method: 'POST',
                    roleOverride: 'HQ_SUPER_ADMIN',
                    body: JSON.stringify({
                      organization_id: planForm.organization_id,
                      plan_name: planForm.plan_name.trim() || `Up to ${seatNum} Users`,
                      seat_limit: seatNum,
                      cycle: planForm.cycle,
                      base_price_inr: basePrice,
                      coupon_code: planForm.coupon_code.trim() || undefined,
                    }),
                  });
                  await Promise.all([subscriptionsQuery.refetch(), couponsQuery.refetch()]);
                  setModal(null);
                  notify('ok', `Assigned ${planForm.plan_name || `${seatNum}-user plan`} to ${planForm.school_name}.`);
                } catch (err) {
                  notify('err', err instanceof Error ? err.message : 'Could not assign plan.');
                } finally {
                  setAssigningPlan(false);
                }
              }}
              className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-4xl bg-gemini-elevated p-6 shadow-xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-medium">Assign / Edit Plan</h3>
                <button
                  type="button"
                  onClick={() => setModal(null)}
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface"
                >
                  <Icon name="close" size={18} />
                </button>
              </div>
              <p className="mt-1 text-xs text-gemini-muted">
                School: <strong className="text-gemini-text">{planForm.school_name}</strong>
              </p>

              <div className="mt-4 space-y-3">
                <div>
                  <label className="mb-1 block text-xs text-gemini-muted">Plan Name</label>
                  <input
                    required
                    placeholder="e.g. Starter 100, Gold Academy"
                    value={planForm.plan_name}
                    onChange={(e) => setPlanForm({ ...planForm, plan_name: e.target.value })}
                    className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs text-gemini-muted">
                    Combined User Limit (Admins + Teachers + Students)
                  </label>
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {[100, 150, 200, 250, 300, 350, 400].map((tier) => (
                      <button
                        key={tier}
                        type="button"
                        onClick={() => {
                          const nextPrice = pricing?.[tier]?.[planForm.cycle] ?? basePrice;
                          setPlanForm({
                            ...planForm,
                            seat_limit: String(tier),
                            plan_name: `Up to ${tier} Users`,
                            base_price_inr: String(nextPrice),
                          });
                        }}
                        className={`rounded-full px-2.5 py-1 font-mono text-xs transition ${
                          Number(planForm.seat_limit) === tier
                            ? 'bg-gemini-pill text-gemini-pillText font-medium'
                            : 'border border-gemini-border bg-gemini-surface text-gemini-muted hover:bg-gemini-hover'
                        }`}
                      >
                        {tier}
                      </button>
                    ))}
                  </div>
                  <input
                    required
                    type="number"
                    min={1}
                    max={10000}
                    value={planForm.seat_limit}
                    onChange={(e) => setPlanForm({ ...planForm, seat_limit: e.target.value })}
                    className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 font-mono text-sm focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-xs text-gemini-muted">Billing Cycle</label>
                    <select
                      value={planForm.cycle}
                      onChange={(e) => {
                        const nextCycle = e.target.value as 'MONTHLY' | 'SIX_MONTH' | 'YEARLY';
                        const seatNum = Number(planForm.seat_limit);
                        const tierPrice = pricing?.[seatNum]?.[nextCycle];
                        setPlanForm({
                          ...planForm,
                          cycle: nextCycle,
                          ...(tierPrice !== undefined ? { base_price_inr: String(tierPrice) } : {}),
                        });
                      }}
                      className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3 py-2.5 text-sm focus:outline-none"
                    >
                      <option value="MONTHLY">Monthly (1 Mo)</option>
                      <option value="SIX_MONTH">6 Months</option>
                      <option value="YEARLY">Yearly (12 Mo)</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-gemini-muted">Plan Price (₹)</label>
                    <input
                      required
                      type="number"
                      min={0}
                      value={planForm.base_price_inr}
                      onChange={(e) => setPlanForm({ ...planForm, base_price_inr: e.target.value })}
                      className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3 py-2.5 font-mono text-sm focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs text-gemini-muted">
                    Coupon Code (Optional)
                  </label>
                  <input
                    placeholder="Optional coupon code (e.g. NEWYEAR100)"
                    value={planForm.coupon_code}
                    onChange={(e) => setPlanForm({ ...planForm, coupon_code: e.target.value.toUpperCase() })}
                    className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 font-mono text-sm uppercase focus:outline-none"
                  />
                  {(couponsQuery.data?.coupons ?? []).filter((c) => c.is_active).length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {(couponsQuery.data?.coupons ?? [])
                        .filter((c) => c.is_active)
                        .map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => setPlanForm({ ...planForm, coupon_code: c.code })}
                            className="rounded-full border border-gemini-border bg-gemini-surface px-2.5 py-0.5 font-mono text-[11px] hover:bg-gemini-hover"
                          >
                            {c.code}
                          </button>
                        ))}
                    </div>
                  )}
                </div>

                <div className="rounded-2xl border border-gemini-border bg-gemini-surface p-3.5 text-xs space-y-1">
                  <div className="flex justify-between">
                    <span className="text-gemini-muted">Base Price</span>
                    <span className="font-mono">₹{basePrice.toLocaleString('en-IN')}</span>
                  </div>
                  {discount > 0 && (
                    <div className="flex justify-between text-emerald-700 dark:text-emerald-300">
                      <span>Coupon Discount ({matchedCoupon?.code})</span>
                      <span className="font-mono">-₹{discount.toLocaleString('en-IN')}</span>
                    </div>
                  )}
                  <div className="flex justify-between border-t border-gemini-border pt-1.5 text-sm font-semibold">
                    <span>Final Payable</span>
                    <span className="font-mono">₹{finalPrice.toLocaleString('en-IN')}</span>
                  </div>
                </div>
              </div>

              <div className="mt-5 flex gap-2">
                <button
                  type="button"
                  disabled={assigningPlan}
                  onClick={() => setModal(null)}
                  className="min-h-[44px] flex-1 rounded-full bg-gemini-surface text-sm font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={assigningPlan}
                  className="min-h-[44px] flex-1 rounded-full bg-gemini-pill text-sm font-medium text-gemini-pillText disabled:opacity-50"
                >
                  {assigningPlan ? 'Saving...' : 'Activate Plan'}
                </button>
              </div>
            </form>
          </div>
        );
      })()}

      {/* Modal: Create / Edit Coupon */}
      {modal === 'coupon' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setCreatingCoupon(true);
              const isEdit = Boolean(couponForm.id);
              try {
                await apiFetch(
                  isEdit ? `/super-admin/coupons/${couponForm.id}` : '/super-admin/coupons',
                  {
                    method: isEdit ? 'PATCH' : 'POST',
                    roleOverride: 'HQ_SUPER_ADMIN',
                    body: JSON.stringify({
                      code: couponForm.code.trim().toUpperCase(),
                      tier: couponForm.tier,
                      discount_type: couponForm.discount_type,
                      discount_value: Number(couponForm.discount_value) || 0,
                      valid_until: couponForm.valid_until || (isEdit ? null : undefined),
                      max_uses: couponForm.max_uses
                        ? Number(couponForm.max_uses)
                        : isEdit
                          ? null
                          : undefined,
                    }),
                  },
                );
                await couponsQuery.refetch();
                setModal(null);
                notify(
                  'ok',
                  `${isEdit ? 'Updated' : 'Created'} coupon ${couponForm.code.trim().toUpperCase()}.`,
                );
              } catch (err) {
                notify(
                  'err',
                  err instanceof Error
                    ? err.message
                    : `Could not ${isEdit ? 'update' : 'create'} coupon.`,
                );
              } finally {
                setCreatingCoupon(false);
              }
            }}
            className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-4xl bg-gemini-elevated p-6 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium">
                {couponForm.id ? 'Edit Coupon' : 'Create Coupon'}
              </h3>
              <button
                type="button"
                onClick={() => setModal(null)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <input
                required
                placeholder="Coupon Code (e.g. WELCOME20, NEWYEAR100)"
                value={couponForm.code}
                onChange={(e) => setCouponForm({ ...couponForm, code: e.target.value.toUpperCase() })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 font-mono text-sm uppercase focus:outline-none"
              />
              <select
                value={couponForm.discount_type}
                onChange={(e) =>
                  setCouponForm({
                    ...couponForm,
                    discount_type: e.target.value as 'PERCENT' | 'FLAT_INR',
                  })
                }
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              >
                <option value="PERCENT">% Discount</option>
                <option value="FLAT_INR">Flat ₹ Discount</option>
              </select>
              <input
                required
                type="number"
                min={1}
                placeholder={couponForm.discount_type === 'PERCENT' ? 'Discount % (e.g. 20)' : 'Discount ₹ (e.g. 2000)'}
                value={couponForm.discount_value}
                onChange={(e) => setCouponForm({ ...couponForm, discount_value: e.target.value })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="date"
                  value={couponForm.valid_until}
                  onChange={(e) => setCouponForm({ ...couponForm, valid_until: e.target.value })}
                  className="rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
                />
                <input
                  type="number"
                  min={1}
                  placeholder="Max Uses (Optional)"
                  value={couponForm.max_uses}
                  onChange={(e) => setCouponForm({ ...couponForm, max_uses: e.target.value })}
                  className="rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
                />
              </div>
            </div>
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                disabled={creatingCoupon}
                onClick={() => setModal(null)}
                className="min-h-[44px] flex-1 rounded-full bg-gemini-surface text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingCoupon}
                className="min-h-[44px] flex-1 rounded-full bg-gemini-pill text-sm font-medium text-gemini-pillText disabled:opacity-50"
              >
                {creatingCoupon
                  ? 'Saving...'
                  : couponForm.id
                    ? 'Save Changes'
                    : 'Create Coupon'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Create / Edit Subscription Plan */}
      {modal === 'plan' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setSavingCatalogPlan(true);
              const isEdit = Boolean(catalogPlanForm.id);
              const payload = {
                name: catalogPlanForm.name.trim(),
                seat_limit: Math.max(1, Number(catalogPlanForm.seat_limit) || 100),
                description: catalogPlanForm.description.trim(),
                badge: catalogPlanForm.badge.trim() || null,
                monthly_price_inr: Math.max(0, Number(catalogPlanForm.monthly_price_inr) || 0),
                six_month_price_inr: Math.max(0, Number(catalogPlanForm.six_month_price_inr) || 0),
                yearly_price_inr: Math.max(0, Number(catalogPlanForm.yearly_price_inr) || 0),
                features: catalogPlanForm.featuresText
                  .split('\n')
                  .map((s) => s.trim())
                  .filter(Boolean),
              };
              try {
                await apiFetch(
                  isEdit ? `/super-admin/plans/${catalogPlanForm.id}` : '/super-admin/plans',
                  {
                    method: isEdit ? 'PATCH' : 'POST',
                    roleOverride: 'HQ_SUPER_ADMIN',
                    body: JSON.stringify(payload),
                  },
                );
                await plansQuery.refetch();
                setModal(null);
                notify('ok', `${isEdit ? 'Updated' : 'Created'} plan ${payload.name}.`);
              } catch (err) {
                notify('err', err instanceof Error ? err.message : 'Could not save plan.');
              } finally {
                setSavingCatalogPlan(false);
              }
            }}
            className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-4xl bg-gemini-elevated p-6 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium">
                {catalogPlanForm.id ? 'Edit Plan' : 'Create Plan'}
              </h3>
              <button
                type="button"
                onClick={() => setModal(null)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <input
                  required
                  placeholder="Plan Name (e.g. Plus 200)"
                  value={catalogPlanForm.name}
                  onChange={(e) => setCatalogPlanForm({ ...catalogPlanForm, name: e.target.value })}
                  className="rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
                />
                <input
                  required
                  type="number"
                  min={1}
                  placeholder="Max Users"
                  value={catalogPlanForm.seat_limit}
                  onChange={(e) => setCatalogPlanForm({ ...catalogPlanForm, seat_limit: e.target.value })}
                  className="rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 font-mono text-sm focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  placeholder="Description / Tagline"
                  value={catalogPlanForm.description}
                  onChange={(e) => setCatalogPlanForm({ ...catalogPlanForm, description: e.target.value })}
                  className="rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
                />
                <input
                  placeholder="Badge (e.g. POPULAR)"
                  value={catalogPlanForm.badge}
                  onChange={(e) => setCatalogPlanForm({ ...catalogPlanForm, badge: e.target.value })}
                  className="rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="mb-1 block text-[11px] text-gemini-muted">Monthly ₹</label>
                  <input
                    required
                    type="number"
                    min={0}
                    value={catalogPlanForm.monthly_price_inr}
                    onChange={(e) =>
                      setCatalogPlanForm({ ...catalogPlanForm, monthly_price_inr: e.target.value })
                    }
                    className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3 py-2 font-mono text-sm focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-gemini-muted">6 Months ₹</label>
                  <input
                    required
                    type="number"
                    min={0}
                    value={catalogPlanForm.six_month_price_inr}
                    onChange={(e) =>
                      setCatalogPlanForm({ ...catalogPlanForm, six_month_price_inr: e.target.value })
                    }
                    className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3 py-2 font-mono text-sm focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-gemini-muted">Yearly ₹</label>
                  <input
                    required
                    type="number"
                    min={0}
                    value={catalogPlanForm.yearly_price_inr}
                    onChange={(e) =>
                      setCatalogPlanForm({ ...catalogPlanForm, yearly_price_inr: e.target.value })
                    }
                    className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3 py-2 font-mono text-sm focus:outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-gemini-muted">
                  Features (one per line)
                </label>
                <textarea
                  rows={4}
                  value={catalogPlanForm.featuresText}
                  onChange={(e) => setCatalogPlanForm({ ...catalogPlanForm, featuresText: e.target.value })}
                  className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
                />
              </div>
            </div>
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                disabled={savingCatalogPlan}
                onClick={() => setModal(null)}
                className="min-h-[44px] flex-1 rounded-full bg-gemini-surface text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingCatalogPlan}
                className="min-h-[44px] flex-1 rounded-full bg-gemini-pill text-sm font-medium text-gemini-pillText disabled:opacity-50"
              >
                {savingCatalogPlan ? 'Saving...' : catalogPlanForm.id ? 'Save Changes' : 'Create Plan'}
              </button>
            </div>
          </form>
        </div>
      )}
    </NotebookShell>
  );
}
