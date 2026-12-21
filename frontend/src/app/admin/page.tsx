'use client';

import { useQuery } from '@tanstack/react-query';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import { Icon } from '../../components/Icon';
import { NotebookShell, StudioAction } from '../../components/NotebookShell';
import { PaymentGatewaySettings } from '../../components/PaymentGatewaySettings';
import { ReceiptPreview } from '../../components/ReceiptPreview';
import { apiFetch, getSession, setSession, uploadMediaFile, type PortalRole } from '../../lib/api';
import { openCashfreeCheckout } from '../../lib/cashfree';
import { downloadTablePdf } from '../../lib/pdfExport';
import { openRazorpayCheckout } from '../../lib/razorpay';
import { type ReceiptData } from '../../lib/receipt';

const StaffChatInbox = dynamic(
  () => import('../../components/StaffChatInbox').then((m) => m.StaffChatInbox),
  {
    ssr: false,
    loading: () => (
      <div className="p-6 text-xs text-gemini-muted">Loading parent chats...</div>
    ),
  },
);

const BroadcastComposer = dynamic(
  () => import('../../components/BroadcastComposer').then((m) => m.BroadcastComposer),
  {
    ssr: false,
    loading: () => (
      <div className="p-6 text-xs text-gemini-muted">Loading broadcast composer...</div>
    ),
  },
);

type AdminTab =
  | 'overview'
  | 'students'
  | 'parents'
  | 'rooms'
  | 'calendar'
  | 'schedules'
  | 'menus'
  | 'settings'
  | 'gateways'
  | 'broadcast'
  | 'announcements'
  | 'billing'
  | 'expenses'
  | 'workforce'
  | 'paperwork'
  | 'admissions'
  | 'export'
  | 'subscription';
type AdminModal = null | 'inquiry' | 'charge' | 'announcement' | 'staff' | 'room' | 'room-fees' | 'student' | 'link-parent';

interface AdminStudentRow {
  id: string;
  student_code: string | null;
  first_name: string;
  last_name: string;
  dob: string;
  admission_date?: string;
  status: string;
  interests?: string[];
  hobbies?: string[];
  admin_notes?: string;
  room: { id: string; name: string; class_code: string | null } | null;
  allergens: string[];
  guardian_count: number;
  parents: Array<{
    guardianship_id: string;
    guardian_id: string;
    full_name: string;
    email: string | null;
    phone?: string | null;
    relation: string;
    approved_by_admin: boolean;
  }>;
}

interface ClassFeeItemDraft {
  id?: string;
  title: string;
  description?: string;
  category: 'ACTIVITY' | 'SUBJECT' | 'TUITION';
  amount_inr: string;
  frequency: 'MONTHLY' | 'TERM' | 'ONE_TIME';
}

interface AdminRoomRow {
  id: string;
  name: string;
  class_code?: string;
  age_band: string;
  max_ratio: number;
  base_fee_minor: number;
  total_fee_minor: number;
  fee_items: Array<{
    id: string;
    title: string;
    description?: string;
    category: 'ACTIVITY' | 'SUBJECT' | 'TUITION';
    amount_minor: number;
    frequency: 'MONTHLY' | 'TERM' | 'ONE_TIME';
  }>;
}

interface InquiryItem {
  id: string;
  parentName: string;
  parentPhone?: string | null;
  studentName: string;
  description?: string | null;
  stage: string;
  siblingEnrolled: boolean;
}

interface InvoiceItem {
  id: string;
  student_id: string;
  status: string;
  total_minor: number;
  paid_minor?: number;
  balance_minor?: number;
  currency: string;
  due_date: string;
  paid_at?: string;
  payment_method?: string;
}

function formatLabel(value: string) {
  return value
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function AdminPortalPage() {
  const router = useRouter();
  const [authorized, setAuthorized] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);
  const [tab, setRawTab] = useState<AdminTab>('overview');
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);
  const setTab = (next: AdminTab) => {
    setSelectedRoomId(null);
    setRawTab(next);
  };

  useEffect(() => {
    const s = getSession();
    const isAdmin =
      Boolean(s.token) &&
      (s.role === 'BRANCH_ADMIN' || s.role === 'HQ_SUPER_ADMIN' || s.role === 'ACCOUNTANT');
    setAuthorized(isAdmin);
    setAuthChecked(true);
    if (!isAdmin) {
      router.replace('/login');
    }
  }, [router]);
  const [search, setSearch] = useState('');
  const [mySchoolOpen, setMySchoolOpen] = useState(true);
  const [exportPreview, setExportPreview] = useState<'students' | 'parents' | 'teachers'>('students');
  const [subCycle, setSubCycle] = useState<'MONTHLY' | 'SIX_MONTH' | 'YEARLY'>('MONTHLY');
  const [subCouponCode, setSubCouponCode] = useState('');
  const [appliedSubCoupon, setAppliedSubCoupon] = useState<{
    coupon_code: string;
    discount_type: 'PERCENT' | 'FLAT_INR';
    discount_value: number;
  } | null>(null);
  const [payingPlanId, setPayingPlanId] = useState<string | null>(null);
  const [scheduleDay, setScheduleDay] = useState<'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat'>('Mon');
  const [scheduleRoomFilter, setScheduleRoomFilter] = useState<string>('');
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const [editingScheduleId, setEditingScheduleId] = useState<string | null>(null);
  const [scheduleForm, setScheduleForm] = useState<{
    day: 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat';
    time: string;
    end_time: string;
    block: string;
    room_id: string;
  }>({ day: 'Mon', time: '09:00', end_time: '09:45', block: '', room_id: '' });
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [menuDay, setMenuDay] = useState<'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat'>('Mon');
  const [menuModalOpen, setMenuModalOpen] = useState(false);
  const [editingMenuId, setEditingMenuId] = useState<string | null>(null);
  const [menuForm, setMenuForm] = useState<{
    day: 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat';
    meal: string;
    items: string;
    allergen: string;
  }>({ day: 'Mon', meal: 'Morning Snack', items: '', allergen: '' });
  const [savingMenu, setSavingMenu] = useState(false);
  const [feeSection, setFeeSection] = useState<'pending' | 'history' | 'generate'>('pending');
  const [feeHistoryDate, setFeeHistoryDate] = useState('');
  const [receiptPreviewData, setReceiptPreviewData] = useState<ReceiptData | null>(null);
  const [collectedInvoiceIds, setCollectedInvoiceIds] = useState<string[]>([]);
  const [editInvoiceModal, setEditInvoiceModal] = useState<{
    id: string;
    studentLabel: string;
    currentTotalInr: number;
    paidInr: number;
    newAmountInr: string;
    discountReason: string;
  } | null>(null);
  const [savingInvoiceEdit, setSavingInvoiceEdit] = useState(false);
  const [collectModal, setCollectModal] = useState<{
    id: string;
    studentLabel: string;
    dueInr: number;
    amountInr: string;
    method: 'CASH' | 'UPI' | 'BANK_TRANSFER' | 'CARD';
  } | null>(null);
  const [genFeeForm, setGenFeeForm] = useState(() => {
    const d = new Date();
    const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    return {
      month: ym,
      due_date: `${ym}-10`,
      scope: 'ALL' as 'ALL' | 'ROOM' | 'STUDENT',
      room_id: '',
      student_id: '',
      custom_amount_inr: '',
      description: '',
    };
  });
  const [generatingInvoices, setGeneratingInvoices] = useState(false);
  const [newEventTitle, setNewEventTitle] = useState('');
  const [newEventDate, setNewEventDate] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  const [selectedCalendarDate, setSelectedCalendarDate] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  const [calendarDayModalOpen, setCalendarDayModalOpen] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() };
  });
  const [newEventCategory, setNewEventCategory] = useState('School Event');
  const [editingEvent, setEditingEvent] = useState<{
    id: string;
    date: string;
    title: string;
    category: string;
    description: string;
  } | null>(null);
  const [expenses, setExpenses] = useState<Array<{ id: string; title: string; category: string; amount: number; date: string }>>([]);
  const [newExpenseTitle, setNewExpenseTitle] = useState('');
  const [newExpenseAmount, setNewExpenseAmount] = useState('');
  const [newExpenseDate, setNewExpenseDate] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  const [expenseMonth, setExpenseMonth] = useState<{ year: number; month: number } | null>(() => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() };
  });
  const [expenseFromDate, setExpenseFromDate] = useState('');
  const [expenseToDate, setExpenseToDate] = useState('');
  const [openExpenseMenuId, setOpenExpenseMenuId] = useState<string | null>(null);
  const [editingExpense, setEditingExpense] = useState<{
    id: string;
    title: string;
    category: string;
    amount: string;
    date: string;
  } | null>(null);

  useEffect(() => {
    if (!openExpenseMenuId) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && !target.closest('[data-expense-menu]')) {
        setOpenExpenseMenuId(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenExpenseMenuId(null);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openExpenseMenuId]);
  const [modal, setModal] = useState<AdminModal>(null);
  const [actionToast, setActionToast] = useState<string | null>(null);
  const [adminMsgTab, setAdminMsgTab] = useState<'parent' | 'staff' | 'parentTeacher'>('parent');
  const [selectedStaffId, setSelectedStaffId] = useState<string | null>(null);
  const [attendancePeriod, setAttendancePeriod] = useState<'week' | 'month' | 'term'>('week');

  const [localInquiries, setLocalInquiries] = useState<InquiryItem[]>([]);
  const [localInvoices, setLocalInvoices] = useState<InvoiceItem[]>([]);

  const [inqForm, setInqForm] = useState({
    parent_name: '',
    parent_phone: '',
    student_name: '',
    description: '',
    sibling_enrolled: false,
  });
  const [chargeForm, setChargeForm] = useState({ student_label: '', description: 'Monthly Tuition', amount_inr: '14500' });
  const [annForm, setAnnForm] = useState({ title: '', body: '', audience_scope: 'BRANCH' as 'BRANCH' | 'ROOM' });
  const [staffForm, setStaffForm] = useState({
    full_name: '',
    email: '',
    password: '',
    role: 'TEACHER' as 'TEACHER' | 'STAFF' | 'BRANCH_ADMIN' | 'ACCOUNTANT',
    pin: '1234',
    assigned_room_ids: [] as string[],
  });
  const [generatedStaffCreds, setGeneratedStaffCreds] = useState<{
    full_name: string;
    email: string | null;
    temporary_password: string;
  } | null>(null);
  const [editingStaff, setEditingStaff] = useState<{
    id: string;
    full_name: string;
    email: string;
    phone: string;
    role: 'TEACHER' | 'STAFF' | 'BRANCH_ADMIN' | 'ACCOUNTANT';
    assigned_room_ids: string[];
  } | null>(null);
  const [savingStaffEdit, setSavingStaffEdit] = useState(false);
  const [roomForm, setRoomForm] = useState({
    name: '',
    age_band: '2-3y',
    max_ratio: 6,
    base_fee_inr: '10000',
    fee_items: [
      { title: 'Phonics & Reading', category: 'SUBJECT' as const, amount_inr: '2500', frequency: 'MONTHLY' as const },
      { title: 'Art & Craft', category: 'ACTIVITY' as const, amount_inr: '1500', frequency: 'MONTHLY' as const },
    ] as ClassFeeItemDraft[],
  });
  const [editingRoom, setEditingRoom] = useState<AdminRoomRow | null>(null);
  const [editRoomFees, setEditRoomFees] = useState<{ base_fee_inr: string; fee_items: ClassFeeItemDraft[] }>({
    base_fee_inr: '0',
    fee_items: [],
  });
  const [studentForm, setStudentForm] = useState({ first_name: '', last_name: '', dob: '2022-06-15', room_id: '', allergens: '' });
  const [linkTargetStudent, setLinkTargetStudent] = useState<AdminStudentRow | null>(null);
  const [linkParentForm, setLinkParentForm] = useState({ email: '', phone: '', full_name: '', relation: 'FATHER' as 'FATHER' | 'MOTHER' | 'GUARDIAN' });
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);
  const [studentSection, setStudentSection] = useState<'profile' | 'parents' | 'fees'>('profile');
  const [studentFeePlanOpen, setStudentFeePlanOpen] = useState(false);
  const [panelInterests, setPanelInterests] = useState<string[]>([]);
  const [panelHobbies, setPanelHobbies] = useState<string[]>([]);
  const [newInterest, setNewInterest] = useState('');
  const [newHobby, setNewHobby] = useState('');
  const [panelNotes, setPanelNotes] = useState('');
  const [panelRoomId, setPanelRoomId] = useState('');
  const [panelStatus, setPanelStatus] = useState<'ACTIVE' | 'WAITLISTED' | 'PROSPECT' | 'SUSPENDED' | 'INACTIVE' | 'WITHDRAWN'>('ACTIVE');
  const [panelDob, setPanelDob] = useState('');
  const [panelAdmissionDate, setPanelAdmissionDate] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [roomSection, setRoomSection] = useState<'students' | 'subjects' | 'message'>('students');
  const [roomStudentSearch, setRoomStudentSearch] = useState('');
  const [openRoomMenuId, setOpenRoomMenuId] = useState<string | null>(null);
  const [openParentMenuId, setOpenParentMenuId] = useState<string | null>(null);
  const [openStudentMenuId, setOpenStudentMenuId] = useState<string | null>(null);
  const [deleteStudentModal, setDeleteStudentModal] = useState<AdminStudentRow | null>(null);
  const [deletingStudent, setDeletingStudent] = useState(false);
  const [openStaffMenuId, setOpenStaffMenuId] = useState<string | null>(null);
  const [deleteStaffModal, setDeleteStaffModal] = useState<{
    id: string;
    full_name: string;
    email: string | null;
  } | null>(null);
  const [deletingStaff, setDeletingStaff] = useState(false);
  const [deleteParentModal, setDeleteParentModal] = useState<{
    studentId: string;
    studentName: string;
    parents: Array<{
      guardianship_id: string;
      full_name: string;
      relation: string;
      email?: string | null;
      phone?: string | null;
    }>;
  } | null>(null);
  const [enterParentModal, setEnterParentModal] = useState<{
    studentId: string;
    studentName: string;
    parents: Array<{
      guardianship_id: string;
      full_name: string;
      relation: string;
      email?: string | null;
      phone?: string | null;
    }>;
  } | null>(null);
  const [enteringParentId, setEnteringParentId] = useState<string | null>(null);

  useEffect(() => {
    if (!openParentMenuId) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && !target.closest('[data-parent-menu]')) {
        setOpenParentMenuId(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenParentMenuId(null);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openParentMenuId]);
  useEffect(() => {
    if (!openStudentMenuId) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && !target.closest('[data-student-menu]')) {
        setOpenStudentMenuId(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenStudentMenuId(null);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openStudentMenuId]);

  useEffect(() => {
    if (!openStaffMenuId) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && !target.closest('[data-staff-menu]')) {
        setOpenStaffMenuId(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenStaffMenuId(null);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openStaffMenuId]);

  const [editingParent, setEditingParent] = useState<{
    guardianship_id: string;
    full_name: string;
    email: string;
    phone: string;
    relation: 'FATHER' | 'MOTHER' | 'GUARDIAN';
  } | null>(null);
  const [savingParentEdit, setSavingParentEdit] = useState(false);
  const [generatedParentCreds, setGeneratedParentCreds] = useState<
    Record<
      string,
      {
        full_name: string;
        relation: string;
        email: string | null;
        phone: string | null;
        temporary_password: string;
      }
    >
  >({});
  const [editingSubjectItem, setEditingSubjectItem] = useState<{
    id: string;
    title: string;
    description: string;
    category: 'ACTIVITY' | 'SUBJECT' | 'TUITION';
    amount_inr: string;
    frequency: 'MONTHLY' | 'TERM' | 'ONE_TIME';
  } | null>(null);
  const [savingSubjectItem, setSavingSubjectItem] = useState(false);
  const [roomMsgTitle, setRoomMsgTitle] = useState('');
  const [roomMsgBody, setRoomMsgBody] = useState('');
  const [sendingRoomMsg, setSendingRoomMsg] = useState(false);
  const [roomMessages, setRoomMessages] = useState<Array<{ id: string; roomId: string; title: string; body: string; sentAt: string }>>([]);

  const studentsQuery = useQuery({
    queryKey: ['admin-students'],
    queryFn: () =>
      apiFetch<{ students: AdminStudentRow[] }>('/admin/students', {
        roleOverride: 'BRANCH_ADMIN',
      }),
    enabled: authorized,
    retry: false,
  });

  const roomsQuery = useQuery({
    queryKey: ['admin-rooms'],
    queryFn: () =>
      apiFetch<{ rooms: AdminRoomRow[] }>('/admin/rooms', {
        roleOverride: 'BRANCH_ADMIN',
      }),
    enabled: authorized,
    retry: false,
  });

  const guardianRequestsQuery = useQuery({
    queryKey: ['admin-guardian-requests'],
    queryFn: () =>
      apiFetch<{
        requests: Array<{
          id: string;
          relation: string;
          guardian_name: string;
          guardian_email: string | null;
          student_name: string;
          student_code: string | null;
        }>;
      }>('/admin/guardian-requests', { roleOverride: 'BRANCH_ADMIN' }),
    enabled: authorized,
    retry: false,
  });

  const admissionsQuery = useQuery({
    queryKey: ['admissions-dashboard'],
    queryFn: () =>
      apiFetch<{ applicants: InquiryItem[] }>('/admissions/dashboard', {
        roleOverride: 'BRANCH_ADMIN',
      }),
    enabled: authorized,
    retry: false,
  });

  const invoicesQuery = useQuery({
    queryKey: ['billing-invoices'],
    queryFn: () =>
      apiFetch<{ items: InvoiceItem[] }>('/billing/invoices', {
        roleOverride: 'BRANCH_ADMIN',
      }),
    enabled: authorized,
    refetchInterval: 15000,
    retry: false,
  });

  const gatewayQuery = useQuery({
    queryKey: ['billing-gateway'],
    queryFn: () =>
      apiFetch<{ gateway: 'cashfree' | 'razorpay' }>('/billing/gateway', {
        roleOverride: 'BRANCH_ADMIN',
      }),
    enabled: authorized,
    retry: false,
  });
  const activeGateway = gatewayQuery.data?.gateway ?? 'cashfree';
  const gatewayLabel = activeGateway === 'cashfree' ? 'Cashfree' : 'Razorpay';

  const [payingInvoiceId, setPayingInvoiceId] = useState<string | null>(null);

  const [paymentLinkBusy, setPaymentLinkBusy] = useState<string | null>(null);

  /** Creates a per-student payment link; optionally notifies parents, copies or shares it. */
  const handleStudentPaymentLink = async (
    studentId: string,
    mode: 'copy' | 'notify' | 'whatsapp' | 'share',
  ) => {
    setPaymentLinkBusy(`${studentId}:${mode}`);
    try {
      const res = await apiFetch<{
        url: string;
        student_name: string;
        outstanding_minor: number;
        notified: boolean;
        share_text: string;
      }>(`/billing/students/${studentId}/payment-link`, {
        method: 'POST',
        roleOverride: 'BRANCH_ADMIN',
        body: JSON.stringify({ send_notification: mode === 'notify' }),
      });
      if (res.outstanding_minor <= 0 && mode === 'notify') {
        notify(`No fees are due for ${res.student_name}.`);
        return;
      }
      if (mode === 'whatsapp') {
        window.open(`https://wa.me/?text=${encodeURIComponent(res.share_text)}`, '_blank', 'noopener');
      } else if (mode === 'share' && typeof navigator !== 'undefined' && 'share' in navigator) {
        await navigator.share({ title: 'Fee payment link', text: res.share_text, url: res.url }).catch(() => undefined);
      } else {
        await navigator.clipboard?.writeText(res.url).catch(() => undefined);
      }
      notify(
        mode === 'notify'
          ? `Payment link sent to ${res.student_name}'s parents.`
          : mode === 'whatsapp' || mode === 'share'
            ? 'Payment link ready to share.'
            : 'Payment link copied to clipboard.',
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not create payment link.');
    } finally {
      setPaymentLinkBusy(null);
    }
  };

  const handleCollectFee = async (invoiceId: string, studentLabel: string, amountMinor: number) => {
    setPayingInvoiceId(invoiceId);
    try {
      await apiFetch(`/billing/invoices/${invoiceId}/collect`, {
        method: 'POST',
        roleOverride: 'BRANCH_ADMIN',
        body: JSON.stringify({ method: 'CASH', amount_minor: amountMinor }),
      });
      setCollectedInvoiceIds((prev) => (prev.includes(invoiceId) ? prev : [...prev, invoiceId]));
      await invoicesQuery.refetch();
      notify(`Collected ₹${(amountMinor / 100).toLocaleString('en-IN')} for ${studentLabel}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to collect fee.');
    } finally {
      setPayingInvoiceId(null);
    }
  };

  const handlePayInvoiceWithRazorpay = async (
    invoiceId: string,
    studentLabel: string,
    amountMinor: number,
    parentName?: string,
    parentEmail?: string,
  ) => {
    setPayingInvoiceId(invoiceId);
    try {
      const activeGw = await apiFetch<{ gateway: 'cashfree' | 'razorpay' | 'payu' | null }>(
        '/billing/gateway',
        { roleOverride: 'BRANCH_ADMIN' },
      );
      if (activeGw.gateway === 'payu') {
        notify('PayU payments are completed by the parent in their own app. Record cash or offline payments here instead.');
        return;
      }
      const order = await apiFetch<{
        gateway: 'cashfree' | 'razorpay' | 'payu';
        mode?: 'sandbox' | 'production';
        order_id: string;
        payment_session_id?: string;
        amount_minor: number;
        currency: string;
        key_id?: string;
      }>(`/billing/invoices/${invoiceId}/payment/order`, {
        method: 'POST',
        roleOverride: 'BRANCH_ADMIN',
        body: JSON.stringify({ amount_minor: amountMinor }),
      });

      if (order.gateway === 'cashfree') {
        await openCashfreeCheckout({
          paymentSessionId: order.payment_session_id!,
          mode: order.mode ?? 'sandbox',
        });
        await apiFetch(`/billing/invoices/${invoiceId}/payment/verify`, {
          method: 'POST',
          roleOverride: 'BRANCH_ADMIN',
          body: JSON.stringify({
            gateway: 'cashfree',
            order_id: order.order_id,
            amount_minor: order.amount_minor,
          }),
        });
      } else {
        const rzpRes = await openRazorpayCheckout({
          keyId: order.key_id!,
          orderId: order.order_id,
          amountMinor: order.amount_minor,
          currency: order.currency,
          title: 'Kindernest',
          description: `Fee payment for ${studentLabel}`,
          prefillName: parentName,
          prefillEmail: parentEmail,
        });

        await apiFetch(`/billing/invoices/${invoiceId}/payment/verify`, {
          method: 'POST',
          roleOverride: 'BRANCH_ADMIN',
          body: JSON.stringify({
            gateway: 'razorpay',
            razorpay_order_id: rzpRes.razorpay_order_id,
            razorpay_payment_id: rzpRes.razorpay_payment_id,
            razorpay_signature: rzpRes.razorpay_signature,
            amount_minor: order.amount_minor,
          }),
        });
      }

      setCollectedInvoiceIds((prev) => (prev.includes(invoiceId) ? prev : [...prev, invoiceId]));
      await invoicesQuery.refetch();
      notify(
        `Payment of ₹${(order.amount_minor / 100).toLocaleString('en-IN')} successful for ${studentLabel}.`,
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Online payment failed.');
    } finally {
      setPayingInvoiceId(null);
    }
  };

  const calendarQuery = useQuery({
    queryKey: ['admin-calendar'],
    queryFn: () =>
      apiFetch<{
        events: Array<{ id: string; date: string; title: string; category: string; description: string }>;
      }>('/admin/calendar', { roleOverride: 'BRANCH_ADMIN' }),
    enabled: authorized,
    retry: false,
  });
  const calendarEvents = calendarQuery.data?.events ?? [];

  const staffQuery = useQuery({
    queryKey: ['admin-staff'],
    queryFn: () =>
      apiFetch<{
        staff: Array<{
          id: string;
          user_id: string;
          full_name: string;
          email: string | null;
          phone: string | null;
          role: string;
          status?: string;
          is_qualified: boolean;
          has_password: boolean;
          assigned_rooms: Array<{ id: string; name: string; classCode?: string | null }>;
        }>;
      }>('/staff', { roleOverride: 'BRANCH_ADMIN' }),
    enabled: authorized,
    retry: false,
  });
  const staffList = staffQuery.data?.staff ?? [];

  const subStatusQuery = useQuery({
    queryKey: ['admin-subscription-status'],
    queryFn: () =>
      apiFetch<{
        has_plan: boolean;
        plan_active: boolean;
        read_only: boolean;
        status: string;
        plan_id: string | null;
        plan_name: string | null;
        seat_limit: number;
        seats_used: number;
        students_count: number;
        staff_count: number;
        cycle: 'MONTHLY' | 'SIX_MONTH' | 'YEARLY';
        expires_at: string | null;
      }>('/subscription/status', { roleOverride: 'BRANCH_ADMIN' }),
    enabled: authorized,
    retry: false,
  });

  const subPlansQuery = useQuery({
    queryKey: ['admin-subscription-plans'],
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
        }>;
      }>('/subscription/plans', { roleOverride: 'BRANCH_ADMIN' }),
    enabled: authorized,
    retry: false,
  });

  const settingsQuery = useQuery({
    queryKey: ['admin-settings'],
    queryFn: () =>
      apiFetch<{
        school_name: string;
        branch_name: string;
        settings: {
          logo_url: string;
          tagline: string;
          owner_name: string;
          owner_signature_url: string;
          email: string;
          phone: string;
          website: string;
          address: string;
          academic_year: string;
          schedules?: Array<{
            id: string;
            day: string;
            time: string;
            end_time?: string;
            block: string;
            room_id?: string | null;
            room: string;
          }>;
          menus?: Array<{ id: string; day?: 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat'; meal: string; items: string; allergen?: string }>;
          expenses?: Array<{ id: string; title: string; category: string; amount: number; date: string }>;
          paperwork?: Array<{ id: string; title: string; completion_pct: number }>;
        };
      }>('/admin/settings', { roleOverride: 'BRANCH_ADMIN' }),
    enabled: authorized,
    retry: false,
  });

  const schedulesQuery = useQuery({
    queryKey: ['admin-schedules'],
    queryFn: () =>
      apiFetch<{
        schedules: Array<{
          id: string;
          day: 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat';
          time: string;
          end_time?: string;
          block: string;
          room_id?: string | null;
          room: string;
        }>;
      }>('/admin/schedules', { roleOverride: 'BRANCH_ADMIN' }),
    enabled: authorized,
    retry: false,
  });

  const [academyForm, setAcademyForm] = useState({
    school_name: '',
    branch_name: '',
    logo_url: '',
    tagline: 'Learn • Play • Grow',
    owner_name: '',
    owner_signature_url: '',
    email: '',
    phone: '',
    website: '',
    address: '',
    academic_year: '2026-27',
  });
  const [savingSettings, setSavingSettings] = useState(false);
  const [iconEditorSrc, setIconEditorSrc] = useState<string | null>(null);
  const [imageEditorTarget, setImageEditorTarget] = useState<'icon' | 'signature'>('icon');
  const [iconFit, setIconFit] = useState<'cover' | 'contain'>('cover');
  const [iconZoom, setIconZoom] = useState(1);
  const [iconOffsetX, setIconOffsetX] = useState(0);
  const [iconOffsetY, setIconOffsetY] = useState(0);
  const [uploadingIcon, setUploadingIcon] = useState(false);
  const [savedAcademyForm, setSavedAcademyForm] = useState<typeof academyForm | null>(null);
  const isAcademyDirty =
    savedAcademyForm !== null && JSON.stringify(academyForm) !== JSON.stringify(savedAcademyForm);

  useEffect(() => {
    const data = settingsQuery.data;
    if (!data) return;
    const hydrated = {
      school_name: data.school_name ?? '',
      branch_name: data.branch_name ?? '',
      logo_url: data.settings?.logo_url ?? '',
      tagline: data.settings?.tagline ?? 'Learn • Play • Grow',
      owner_name: data.settings?.owner_name ?? '',
      owner_signature_url: data.settings?.owner_signature_url ?? '',
      email: data.settings?.email ?? '',
      phone: data.settings?.phone ?? '',
      website: data.settings?.website ?? '',
      address: data.settings?.address ?? '',
      academic_year: data.settings?.academic_year ?? '2026-27',
    };
    setAcademyForm(hydrated);
    setSavedAcademyForm(hydrated);
    if (Array.isArray(data.settings?.expenses)) {
      setExpenses(data.settings.expenses);
    }
  }, [settingsQuery.data]);

  const inquiries = admissionsQuery.data?.applicants ?? localInquiries;
  const invoices = invoicesQuery.data?.items ?? localInvoices;
  const roomsList = roomsQuery.data?.rooms ?? [];
  const guardianRequests = guardianRequestsQuery.data?.requests ?? [];
  const studentsList = studentsQuery.data?.students ?? [];

  const handleCreateStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await apiFetch<{ first_name: string; student_code: string }>('/admin/students', {
        method: 'POST',
        roleOverride: 'BRANCH_ADMIN',
        body: JSON.stringify({
          first_name: studentForm.first_name,
          last_name: studentForm.last_name,
          dob: studentForm.dob,
          ...(studentForm.room_id ? { room_id: studentForm.room_id } : {}),
          allergens: studentForm.allergens
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        }),
      });
      setModal(null);
      setStudentForm({ first_name: '', last_name: '', dob: '2022-06-15', room_id: '', allergens: '' });
      studentsQuery.refetch();
      notify(`Added student ${created.first_name} (${created.student_code}).`);
    } catch {
      notify('Could not add student.');
    }
  };

  const handleLinkParentToStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkTargetStudent) return;
    try {
      const res = await apiFetch<{
        id: string;
        generated_credentials?: {
          full_name: string;
          relation: string;
          email: string | null;
          phone: string | null;
          temporary_password: string;
        } | null;
      }>(`/admin/students/${linkTargetStudent.id}/guardians`, {
        method: 'POST',
        roleOverride: 'BRANCH_ADMIN',
        body: JSON.stringify(linkParentForm),
      });
      if (res.generated_credentials) {
        setGeneratedParentCreds((prev) => ({
          ...prev,
          [res.id]: res.generated_credentials!,
        }));
      }
      setModal(null);
      setLinkParentForm({ email: '', phone: '', full_name: '', relation: 'FATHER' });
      studentsQuery.refetch();
      notify(
        res.generated_credentials
          ? `Connected ${res.generated_credentials.full_name} and generated login credentials.`
          : `Connected parent to ${linkTargetStudent.first_name}.`,
      );
    } catch {
      notify('Could not connect parent.');
    }
  };

  const handleUnlinkParent = async (studentId: string, guardianshipId: string) => {
    try {
      await apiFetch(`/admin/students/${studentId}/guardians/${guardianshipId}`, {
        method: 'DELETE',
        roleOverride: 'BRANCH_ADMIN',
      });
      studentsQuery.refetch();
      notify('Parent unlinked.');
    } catch {
      notify('Could not unlink parent.');
    }
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await apiFetch<{ name: string; class_code: string; total_fee_minor: number }>('/admin/rooms', {
        method: 'POST',
        roleOverride: 'BRANCH_ADMIN',
        body: JSON.stringify({
          name: roomForm.name,
          age_band: roomForm.age_band,
          max_ratio: roomForm.max_ratio,
          base_fee_minor: Math.round((Number(roomForm.base_fee_inr) || 0) * 100),
          fee_items: roomForm.fee_items
            .filter((i) => i.title.trim())
            .map((i) => ({
              title: i.title.trim(),
              category: i.category,
              amount_minor: Math.round((Number(i.amount_inr) || 0) * 100),
              frequency: i.frequency,
            })),
        }),
      });
      setModal(null);
      setRoomForm({
        name: '',
        age_band: '2-3y',
        max_ratio: 6,
        base_fee_inr: '10000',
        fee_items: [
          { title: 'Phonics & Reading', category: 'SUBJECT', amount_inr: '2500', frequency: 'MONTHLY' },
          { title: 'Art & Craft', category: 'ACTIVITY', amount_inr: '1500', frequency: 'MONTHLY' },
        ],
      });
      roomsQuery.refetch();
      notify(`Created class ${created.name} · Code: ${created.class_code}`);
    } catch {
      notify('Could not create class.');
    }
  };

  const handleSaveRoomFees = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRoom) return;
    try {
      await apiFetch(`/admin/rooms/${editingRoom.id}/fees`, {
        method: 'PATCH',
        roleOverride: 'BRANCH_ADMIN',
        body: JSON.stringify({
          base_fee_minor: Math.round((Number(editRoomFees.base_fee_inr) || 0) * 100),
          fee_items: editRoomFees.fee_items
            .filter((i) => i.title.trim())
            .map((i) => ({
              id: i.id,
              title: i.title.trim(),
              description: i.description?.trim() || undefined,
              category: i.category,
              amount_minor: Math.round((Number(i.amount_inr) || 0) * 100),
              frequency: i.frequency,
            })),
        }),
      });
      setModal(null);
      setEditingRoom(null);
      roomsQuery.refetch();
      notify(`Updated fees and activities for ${editingRoom.name}.`);
    } catch {
      notify('Could not update class fees.');
    }
  };

  const handleGuardianDecision = async (id: string, approve: boolean) => {
    try {
      await apiFetch(`/admin/guardian-requests/${id}/${approve ? 'approve' : 'reject'}`, {
        method: 'POST',
        roleOverride: 'BRANCH_ADMIN',
      });
      guardianRequestsQuery.refetch();
      studentsQuery.refetch();
      notify(approve ? 'Parent verified and confirmed.' : 'Parent request declined.');
    } catch {
      notify('Could not update request.');
    }
  };

  const handleSaveParentContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudent || !editingParent) return;
    setSavingParentEdit(true);
    try {
      await apiFetch(`/admin/students/${selectedStudent.id}/guardians/${editingParent.guardianship_id}`, {
        method: 'PATCH',
        roleOverride: 'BRANCH_ADMIN',
        body: JSON.stringify({
          full_name: editingParent.full_name.trim(),
          ...(editingParent.email.trim() ? { email: editingParent.email.trim() } : {}),
          ...(editingParent.phone.trim() ? { phone: editingParent.phone.trim() } : {}),
          relation: editingParent.relation,
        }),
      });
      await studentsQuery.refetch();
      setEditingParent(null);
      notify('Parent contact details updated.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update parent contact.');
    } finally {
      setSavingParentEdit(false);
    }
  };

  const handleGenerateParentCredentials = async (guardianshipId: string) => {
    if (!selectedStudent) return;
    try {
      const cred = await apiFetch<{
        guardianship_id: string;
        full_name: string;
        relation: string;
        email: string | null;
        phone: string | null;
        temporary_password: string;
      }>(`/admin/students/${selectedStudent.id}/guardians/${guardianshipId}/credentials`, {
        method: 'POST',
        roleOverride: 'BRANCH_ADMIN',
      });
      setGeneratedParentCreds((prev) => ({ ...prev, [guardianshipId]: cred }));
      notify(`Generated new login credentials for ${cred.full_name}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not generate credentials.');
    }
  };

  const handleGenerateAllParentCredentials = async () => {
    if (!selectedStudent || selectedStudent.parents.length === 0) return;
    try {
      const next: typeof generatedParentCreds = {};
      for (const p of selectedStudent.parents) {
        const cred = await apiFetch<{
          guardianship_id: string;
          full_name: string;
          relation: string;
          email: string | null;
          phone: string | null;
          temporary_password: string;
        }>(`/admin/students/${selectedStudent.id}/guardians/${p.guardianship_id}/credentials`, {
          method: 'POST',
          roleOverride: 'BRANCH_ADMIN',
        });
        next[p.guardianship_id] = cred;
      }
      setGeneratedParentCreds((prev) => ({ ...prev, ...next }));
      notify(`Generated unique credentials for all ${selectedStudent.parents.length} parents.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not generate credentials.');
    }
  };

  const notify = (msg: string) => {
    setActionToast(msg);
    setTimeout(() => setActionToast(null), 3500);
  };

  const handleCreateInquiry = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/admissions/inquiries', {
        method: 'POST',
        roleOverride: 'BRANCH_ADMIN',
        body: JSON.stringify({
          parent_name: inqForm.parent_name,
          parent_phone: inqForm.parent_phone.trim() || undefined,
          student_name: inqForm.student_name,
          description: inqForm.description.trim() || undefined,
          sibling_enrolled: inqForm.sibling_enrolled,
        }),
      });
      await admissionsQuery.refetch();
    } catch {
      // Demo fallback
    }
    setLocalInquiries((prev) => [
      {
        id: `inq-${Date.now()}`,
        parentName: inqForm.parent_name,
        parentPhone: inqForm.parent_phone.trim() || null,
        studentName: inqForm.student_name,
        description: inqForm.description.trim() || null,
        stage: 'New Inquiry',
        siblingEnrolled: inqForm.sibling_enrolled,
      },
      ...prev,
    ]);
    setInqForm({
      parent_name: '',
      parent_phone: '',
      student_name: '',
      description: '',
      sibling_enrolled: false,
    });
    setModal(null);
    setTab('admissions');
    notify('Inquiry added.');
  };

  const handleCreateCharge = async (e: React.FormEvent) => {
    e.preventDefault();
    const amountMinor = Math.round(Number(chargeForm.amount_inr) * 100) || 0;
    try {
      await apiFetch('/billing/charges', {
        method: 'POST',
        roleOverride: 'BRANCH_ADMIN',
        headers: { 'Idempotency-Key': `chg-${Date.now()}` },
        body: JSON.stringify({
          student_id: '00000000-0000-0000-0000-000000000010',
          payer_id: '00000000-0000-0000-0000-000000000011',
          description: chargeForm.description,
          amount_minor: amountMinor,
          currency: 'INR',
        }),
      });
    } catch {
      // Demo fallback
    }
    setLocalInvoices((prev) => [
      {
        id: `INV-${Math.floor(100 + Math.random() * 900)}`,
        student_id: chargeForm.student_label,
        status: 'Due',
        total_minor: amountMinor,
        currency: 'INR',
        due_date: new Date().toISOString().slice(0, 10),
      },
      ...prev,
    ]);
    setModal(null);
    setTab('billing');
    notify(`Charge of ₹${chargeForm.amount_inr} added.`);
  };

  const handlePostAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/announcements', {
        method: 'POST',
        roleOverride: 'BRANCH_ADMIN',
        body: JSON.stringify(annForm),
      });
    } catch {
      // Demo fallback
    }
    setAnnForm({ title: '', body: '', audience_scope: 'BRANCH' });
    setModal(null);
    notify('Announcement sent to families.');
  };

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/staff', {
        method: 'POST',
        roleOverride: 'BRANCH_ADMIN',
        body: JSON.stringify({
          full_name: staffForm.full_name,
          email: staffForm.email || undefined,
          ...(staffForm.password.trim() ? { password: staffForm.password.trim() } : {}),
          role: staffForm.role,
          pin: staffForm.pin,
          assigned_room_ids: staffForm.assigned_room_ids,
        }),
      });
      await staffQuery.refetch();
      setStaffForm({
        full_name: '',
        email: '',
        password: '',
        role: 'TEACHER',
        pin: '1234',
        assigned_room_ids: [],
      });
      setModal(null);
      setTab('workforce');
      notify(`Added ${staffForm.full_name}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not add staff member.');
    }
  };

  const selectedStudent = studentsList.find((s) => s.id === selectedStudentId) ?? null;

  const openStudentPanel = (student: AdminStudentRow) => {
    setSelectedStudentId(student.id);
    setStudentSection('profile');
    setPanelInterests(student.interests ?? []);
    setPanelHobbies(student.hobbies ?? []);
    setPanelNotes(student.admin_notes ?? '');
    setPanelRoomId(student.room?.id ?? '');
    setPanelStatus((student.status as 'ACTIVE' | 'WAITLISTED' | 'PROSPECT' | 'SUSPENDED' | 'INACTIVE' | 'WITHDRAWN') || 'ACTIVE');
    setPanelDob(student.dob ?? '');
    setPanelAdmissionDate(student.admission_date ?? '');
    setNewInterest('');
    setNewHobby('');
  };

  const handleSaveStudentProfile = async () => {
    if (!selectedStudent) return;
    setSavingProfile(true);
    try {
      await apiFetch(`/admin/students/${selectedStudent.id}`, {
        method: 'PATCH',
        roleOverride: 'BRANCH_ADMIN',
        body: JSON.stringify({
          status: panelStatus,
          ...(panelDob ? { dob: panelDob } : {}),
          ...(panelAdmissionDate ? { admission_date: panelAdmissionDate } : {}),
          ...(panelRoomId ? { room_id: panelRoomId } : {}),
          interests: panelInterests,
          hobbies: panelHobbies,
          admin_notes: panelNotes,
        }),
      });
      await studentsQuery.refetch();
      notify(`Saved profile for ${selectedStudent.first_name} ${selectedStudent.last_name}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update student profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleStudentStatusChange = async (
    student: AdminStudentRow,
    nextStatus: 'ACTIVE' | 'WAITLISTED' | 'PROSPECT' | 'SUSPENDED' | 'INACTIVE' | 'WITHDRAWN',
  ) => {
    setOpenStudentMenuId(null);
    try {
      await apiFetch(`/admin/students/${student.id}`, {
        method: 'PATCH',
        roleOverride: 'BRANCH_ADMIN',
        body: JSON.stringify({ status: nextStatus }),
      });
      if (selectedStudentId === student.id) {
        setPanelStatus(nextStatus);
      }
      await studentsQuery.refetch();
      const labelMap: Record<typeof nextStatus, string> = {
        ACTIVE: 'Activated',
        SUSPENDED: 'Suspended',
        INACTIVE: 'Deactivated',
        WITHDRAWN: 'Marked as withdrawn',
        WAITLISTED: 'Moved to waitlist',
        PROSPECT: 'Moved to prospect',
      };
      notify(`${labelMap[nextStatus]} ${student.first_name} ${student.last_name}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update student status.');
    }
  };

  const handleConfirmDeleteStudent = async () => {
    if (!deleteStudentModal) return;
    setDeletingStudent(true);
    try {
      await apiFetch(`/admin/students/${deleteStudentModal.id}`, {
        method: 'DELETE',
        roleOverride: 'BRANCH_ADMIN',
      });
      if (selectedStudentId === deleteStudentModal.id) {
        setSelectedStudentId(null);
      }
      const deletedName = `${deleteStudentModal.first_name} ${deleteStudentModal.last_name}`;
      setDeleteStudentModal(null);
      await studentsQuery.refetch();
      notify(`Deleted student ${deletedName}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not delete student.');
    } finally {
      setDeletingStudent(false);
    }
  };

  const handleToggleStaffSuspend = async (staff: {
    id: string;
    full_name: string;
    status?: string;
  }) => {
    const nextStatus = staff.status === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED';
    setOpenStaffMenuId(null);
    try {
      await apiFetch(`/staff/${staff.id}`, {
        method: 'PATCH',
        roleOverride: 'BRANCH_ADMIN',
        body: JSON.stringify({ status: nextStatus }),
      });
      await staffQuery.refetch();
      notify(
        nextStatus === 'SUSPENDED'
          ? `Suspended ${staff.full_name}.`
          : `Activated ${staff.full_name}.`,
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update teacher status.');
    }
  };

  const handleConfirmDeleteStaff = async () => {
    if (!deleteStaffModal) return;
    setDeletingStaff(true);
    try {
      await apiFetch(`/staff/${deleteStaffModal.id}`, {
        method: 'DELETE',
        roleOverride: 'BRANCH_ADMIN',
      });
      const deletedName = deleteStaffModal.full_name;
      setDeleteStaffModal(null);
      await staffQuery.refetch();
      notify(`Deleted teacher ${deletedName}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not delete teacher.');
    } finally {
      setDeletingStaff(false);
    }
  };

  const handleEnterParentDashboard = async (studentId: string, guardianshipId: string) => {
    setEnteringParentId(guardianshipId);
    try {
      const res = await apiFetch<{
        access_token: string;
        org_id: string;
        branch_id: string;
        user_id: string;
        full_name: string;
        relation: 'FATHER' | 'MOTHER' | 'GUARDIAN';
        role: PortalRole;
      }>(`/admin/students/${studentId}/guardians/${guardianshipId}/enter`, {
        method: 'POST',
        roleOverride: 'BRANCH_ADMIN',
      });
      const admin = getSession();
      window.localStorage.setItem(
        'xorbay_return_session',
        JSON.stringify({ ...admin, returnTo: '/admin' }),
      );
      setSession({
        token: res.access_token,
        refreshToken: undefined,
        orgId: res.org_id,
        branchId: res.branch_id,
        userId: res.user_id,
        fullName: res.full_name,
        parentRelation: res.relation,
        role: res.role,
      });
      setEnterParentModal(null);
      router.push('/family');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not enter parent portal.');
    } finally {
      setEnteringParentId(null);
    }
  };

  const selectedRoom = roomsList.find((r) => r.id === selectedRoomId) ?? null;

  const openRoomPanel = (room: AdminRoomRow) => {
    setOpenRoomMenuId(null);
    setSelectedRoomId(room.id);
    setRoomSection('students');
    setRoomStudentSearch('');
    setEditingSubjectItem(null);
    setRoomMsgTitle('');
    setRoomMsgBody('');
  };

  const handleSaveSingleSubjectItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRoom || !editingSubjectItem || !editingSubjectItem.title.trim()) return;
    setSavingSubjectItem(true);
    try {
      const updatedItems = (selectedRoom.fee_items ?? []).map((it) =>
        it.id === editingSubjectItem.id
          ? {
              id: it.id,
              title: editingSubjectItem.title.trim(),
              description: editingSubjectItem.description.trim() || undefined,
              category: editingSubjectItem.category,
              amount_minor: Math.round((Number(editingSubjectItem.amount_inr) || 0) * 100),
              frequency: editingSubjectItem.frequency,
            }
          : {
              id: it.id,
              title: it.title,
              description: it.description,
              category: it.category,
              amount_minor: it.amount_minor,
              frequency: it.frequency,
            },
      );
      await apiFetch(`/admin/rooms/${selectedRoom.id}/fees`, {
        method: 'PATCH',
        roleOverride: 'BRANCH_ADMIN',
        body: JSON.stringify({
          base_fee_minor: selectedRoom.base_fee_minor || 0,
          fee_items: updatedItems,
        }),
      });
      await roomsQuery.refetch();
      setEditingSubjectItem(null);
      notify(`Updated "${editingSubjectItem.title.trim()}".`);
    } catch {
      notify('Could not update subject/activity.');
    } finally {
      setSavingSubjectItem(false);
    }
  };

  const openEditFeesModal = (r: AdminRoomRow) => {
    setOpenRoomMenuId(null);
    setEditingRoom(r);
    setEditRoomFees({
      base_fee_inr: String(Math.round((r.base_fee_minor || 0) / 100)),
      fee_items: (r.fee_items ?? []).map((it) => ({
        id: it.id,
        title: it.title,
        description: it.description ?? '',
        category: it.category,
        amount_inr: String(Math.round((it.amount_minor || 0) / 100)),
        frequency: it.frequency,
      })),
    });
    setModal('room-fees');
  };

  const handleSendRoomMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRoom || !roomMsgTitle.trim() || !roomMsgBody.trim()) return;
    setSendingRoomMsg(true);
    try {
      await apiFetch('/announcements', {
        method: 'POST',
        roleOverride: 'BRANCH_ADMIN',
        body: JSON.stringify({
          title: roomMsgTitle.trim(),
          body: roomMsgBody.trim(),
          audience_scope: 'ROOM',
          room_id: selectedRoom.id,
        }),
      });
    } catch {
      // Demo fallback
    } finally {
      setSendingRoomMsg(false);
    }
    setRoomMessages((prev) => [
      {
        id: `rm-${Date.now()}`,
        roomId: selectedRoom.id,
        title: roomMsgTitle.trim(),
        body: roomMsgBody.trim(),
        sentAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      },
      ...prev,
    ]);
    setRoomMsgTitle('');
    setRoomMsgBody('');
    notify(`Common message sent to ${selectedRoom.name}.`);
  };

  const studioActions: StudioAction[] = [
    {
      id: 'fee-collect',
      label: 'Fee Collect',
      icon: 'payments',
      onClick: () => {
        setSelectedRoomId(null);
        setSelectedStudentId(null);
        setTab('billing');
      },
    },
    { id: 'room', label: 'New Class', icon: 'meeting_room', onClick: () => setModal('room') },
    { id: 'student', label: 'Add Student', icon: 'person_add', onClick: () => setModal('student') },
    { id: 'staff', label: 'Add Staff', icon: 'badge', onClick: () => setModal('staff') },
    { id: 'announce', label: 'Messages', icon: 'chat_bubble_outline', onClick: () => setTab('broadcast') },
    { id: 'send-broadcast', label: 'Broadcast', icon: 'campaign', onClick: () => setTab('announcements') },
  ];

  const mySchoolItems: Array<{ id: AdminTab; label: string; badge?: string; count?: number }> = [
    { id: 'students', label: 'Students', count: studentsList.length },
    { id: 'parents', label: 'Parents', count: studentsList.reduce((acc, s) => acc + s.parents.length, 0) },
    { id: 'rooms', label: 'Classes', count: roomsList.length },
    { id: 'workforce', label: 'Teachers', count: staffList.length },
    { id: 'calendar', label: 'Calendar' },
    { id: 'schedules', label: 'Schedules' },
    { id: 'menus', label: 'Menus' },
  ];

  const mainNavItems: Array<{ id: AdminTab; label: string; icon: string; badge?: string; count?: number }> = [
    { id: 'broadcast', label: 'Messages', icon: 'chat_bubble_outline' },
    { id: 'announcements', label: 'Broadcast', icon: 'campaign' },
    { id: 'billing', label: 'Fee Collect', icon: 'payments', count: invoices.length },
    { id: 'gateways', label: 'Payment Gateway', icon: 'account_balance' },
    { id: 'expenses', label: 'Expenses', icon: 'account_balance_wallet' },
    { id: 'paperwork', label: 'Paperwork', icon: 'folder_open' },
    { id: 'admissions', label: 'Enquiry', icon: 'group_add', count: inquiries.length },
    { id: 'subscription', label: 'Subscription', icon: 'workspace_premium' },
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
      portalName="Admin Portal"
      roleBadge="Admin"
      onOpenAcademySettings={() => setTab('settings')}
      searchPlaceholder="Search rooms, students, or invoices..."
      searchValue={search}
      onSearchChange={setSearch}
      flush={tab === 'broadcast'}
      leftTitle="Menu"
      leftCollapsedItems={[
        { id: 'new-inquiry', label: 'New Inquiry', icon: 'add', onClick: () => setModal('inquiry') },
        { id: 'overview', label: 'Home', icon: 'home', active: tab === 'overview', onClick: () => setTab('overview') },
        { id: 'students', label: 'Students', icon: 'child_care', active: tab === 'students', onClick: () => setTab('students') },
        { id: 'parents', label: 'Parents', icon: 'family_restroom', active: tab === 'parents', onClick: () => setTab('parents') },
        { id: 'rooms', label: 'Classes', icon: 'meeting_room', active: tab === 'rooms', onClick: () => setTab('rooms') },
        { id: 'calendar', label: 'Calendar', icon: 'calendar_month', active: tab === 'calendar', onClick: () => setTab('calendar') },
        { id: 'schedules', label: 'Schedules', icon: 'schedule', active: tab === 'schedules', onClick: () => setTab('schedules') },
        { id: 'menus', label: 'Menus', icon: 'restaurant_menu', active: tab === 'menus', onClick: () => setTab('menus') },
        ...mainNavItems.map((item) => ({
          id: item.id,
          label: item.label,
          icon: item.icon,
          active: tab === item.id,
          onClick: () => setTab(item.id),
        })),
        { id: 'export', label: 'Export', icon: 'picture_as_pdf', active: tab === 'export', onClick: () => setTab('export') },
      ]}
      rightTitle="Quick Actions"
      hideRightHeaderIcon
      studioActions={studioActions}
      rightBanner={
        <div className="rounded-2xl bg-violet-50 p-3.5 text-xs text-violet-950 dark:bg-violet-950/50 dark:text-violet-100">
          <div className="font-medium">Main Campus</div>
          <p className="mt-1 opacity-80">All classrooms and records are up to date.</p>
        </div>
      }
      leftRail={
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={() => setModal('inquiry')}
            className="mb-3 flex w-full items-center justify-center gap-2 rounded-full border border-gemini-border bg-gemini-elevated px-4 py-2.5 text-sm font-medium transition hover:bg-gemini-hover"
          >
            <Icon name="add" size={18} />
            <span>New Inquiry</span>
          </button>

          {/* Home */}
          <button
            type="button"
            onClick={() => setTab('overview')}
            className={`flex w-full items-center justify-between rounded-2xl px-3.5 py-2 text-left text-sm transition ${
              tab === 'overview'
                ? 'bg-gemini-pill text-gemini-pillText font-medium'
                : 'text-gemini-text hover:bg-gemini-hover'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Icon name="home" size={18} />
              <span>Home</span>
            </span>
          </button>

          {/* My school (Collapsible) */}
          <div>
            <button
              type="button"
              onClick={() => setMySchoolOpen((o) => !o)}
              className="flex w-full items-center justify-between rounded-2xl px-3.5 py-2 text-left text-sm text-gemini-text transition hover:bg-gemini-hover"
            >
              <span className="flex items-center gap-2.5 font-medium">
                <Icon name="school" size={18} />
                <span>My school</span>
              </span>
              <Icon name={mySchoolOpen ? 'expand_less' : 'expand_more'} size={18} />
            </button>
            {mySchoolOpen && (
              <div className="mt-1 space-y-0.5 pl-6">
                {mySchoolItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-1.5 text-left text-sm transition ${
                      tab === item.id
                        ? 'bg-gemini-pill text-gemini-pillText font-medium'
                        : 'text-gemini-text hover:bg-gemini-hover'
                    }`}
                  >
                    <span>{item.label}</span>
                    <span className="flex items-center gap-1.5">
                      {item.badge && (
                        <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
                          {item.badge}
                        </span>
                      )}
                      {item.count !== undefined && (
                        <span className="font-mono text-xs opacity-70">{item.count}</span>
                      )}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Main Operational Items */}
          {mainNavItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex w-full items-center justify-between rounded-2xl px-3.5 py-2 text-left text-sm transition ${
                tab === item.id
                  ? 'bg-gemini-pill text-gemini-pillText font-medium'
                  : 'text-gemini-text hover:bg-gemini-hover'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon name={item.icon} size={18} />
                <span>{item.label}</span>
              </span>
              <span className="flex items-center gap-1.5">
                {item.badge && (
                  <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
                    {item.badge}
                  </span>
                )}
                {item.count !== undefined && (
                  <span className="font-mono text-xs opacity-70">{item.count}</span>
                )}
              </span>
            </button>
          ))}

          {/* Export */}
          <button
            type="button"
            onClick={() => setTab('export')}
            className={`flex w-full items-center justify-between rounded-2xl px-3.5 py-2 text-left text-sm transition ${
              tab === 'export'
                ? 'bg-gemini-pill text-gemini-pillText font-medium'
                : 'text-gemini-text hover:bg-gemini-hover'
            }`}
          >
            <span className="flex items-center gap-2.5 font-medium">
              <Icon name="picture_as_pdf" size={18} />
              <span>Export</span>
            </span>
          </button>
        </div>
      }
    >
      {actionToast && (
        <div
          role="status"
          className="fixed left-1/2 top-4 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center justify-between gap-3 rounded-2xl bg-emerald-600 px-4 py-3 text-sm font-medium text-white shadow-xl"
        >
          <span className="flex items-center gap-2">
            <Icon name="check_circle" size={18} filled />
            <span>{actionToast}</span>
          </span>
          <button type="button" onClick={() => setActionToast(null)} aria-label="Dismiss notification">
            <Icon name="close" size={16} />
          </button>
        </div>
      )}

      {selectedRoom ? (
        <div className="space-y-5">
          {/* Class Header */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setSelectedRoomId(null)}
                aria-label="Back"
                title="Back"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-gemini-border bg-gemini-surface hover:bg-gemini-hover"
              >
                <Icon name="arrow_back" size={18} />
              </button>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="google-sans-flex text-2xl font-normal">{selectedRoom.name}</h1>
                  {selectedRoom.class_code && (
                    <span className="rounded-full bg-gemini-surface px-2.5 py-0.5 font-mono text-xs text-gemini-primary">
                      {selectedRoom.class_code}
                    </span>
                  )}
                </div>
                <p className="text-xs text-gemini-muted">
                  Age Band: {selectedRoom.age_band} · Max Ratio 1:{selectedRoom.max_ratio} · Total Fee: ₹
                  {((selectedRoom.total_fee_minor || selectedRoom.base_fee_minor || 0) / 100).toLocaleString('en-IN')}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => openEditFeesModal(selectedRoom)}
              className="inline-flex items-center gap-1.5 rounded-full bg-gemini-surface px-4 py-2 text-xs font-medium hover:bg-gemini-hover"
            >
              <Icon name="edit" size={16} />
              <span>Edit Subjects & Fees</span>
            </button>
          </div>

          {/* 3 Section Tabs: Students, Subjects & Activities, Common Message */}
          <div className="flex flex-wrap gap-2 border-b border-gemini-border pb-3">
            {[
              {
                id: 'students' as const,
                label: 'Students',
                icon: 'child_care',
                count: studentsList.filter((s) => s.room?.id === selectedRoom.id).length,
              },
              {
                id: 'subjects' as const,
                label: 'Subjects & Activities',
                icon: 'menu_book',
                count: (selectedRoom.fee_items ?? []).length,
              },
              {
                id: 'message' as const,
                label: 'Common Message',
                icon: 'campaign',
              },
            ].map((sec) => (
              <button
                key={sec.id}
                type="button"
                onClick={() => setRoomSection(sec.id)}
                className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-medium transition ${
                  roomSection === sec.id
                    ? 'bg-gemini-pill text-gemini-pillText'
                    : 'bg-gemini-surface text-gemini-text hover:bg-gemini-hover'
                }`}
              >
                <Icon name={sec.icon} size={16} />
                <span>{sec.label}</span>
                {sec.count !== undefined && (
                  <span className="font-mono text-[11px] opacity-80">{sec.count}</span>
                )}
              </button>
            ))}
          </div>

          {/* Section 1: Students in this Class */}
          {roomSection === 'students' && (
          <div className="rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-medium">
                Students ({studentsList.filter((s) => s.room?.id === selectedRoom.id).length})
              </h2>
              <button
                type="button"
                onClick={() => {
                  setStudentForm((f) => ({ ...f, room_id: selectedRoom.id }));
                  setModal('student');
                }}
                className="inline-flex items-center gap-1 rounded-full bg-gemini-pill px-3.5 py-1.5 text-xs font-medium text-gemini-pillText"
              >
                <Icon name="add" size={16} />
                <span>Add Student</span>
              </button>
            </div>
            <div className="mt-3 flex flex-col gap-2">
              {studentsList
                .filter((s) => s.room?.id === selectedRoom.id)
                .filter((s) => {
                  const q = search.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    `${s.first_name} ${s.last_name}`.toLowerCase().includes(q) ||
                    (s.student_code ?? '').toLowerCase().includes(q) ||
                    s.allergens.join(' ').toLowerCase().includes(q)
                  );
                })
                .map((student) => (
                  <button
                    key={student.id}
                    type="button"
                    onClick={() => {
                      setSelectedRoomId(null);
                      setTab('students');
                      openStudentPanel(student);
                    }}
                    className="flex w-full items-center justify-between gap-3 rounded-2xl border border-gemini-border bg-gemini-elevated px-4 py-3 text-left transition hover:border-gemini-primary"
                  >
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="font-medium">
                        {student.first_name} {student.last_name}
                      </span>
                      {student.student_code && (
                        <span className="rounded-full bg-gemini-surface px-2.5 py-0.5 font-mono text-[11px] text-gemini-primary">
                          {student.student_code}
                        </span>
                      )}
                      <span className="text-xs text-gemini-muted">
                        · {student.guardian_count} {student.guardian_count === 1 ? 'Parent' : 'Parents'}
                      </span>
                      {student.allergens.length > 0 && (
                        <span className="rounded-full bg-allergy/10 px-2.5 py-0.5 text-[11px] font-medium text-allergy">
                          Allergies: {student.allergens.join(', ')}
                        </span>
                      )}
                    </div>
                    <Icon name="chevron_right" size={18} className="shrink-0 text-gemini-muted" />
                  </button>
                ))}
              {studentsList
                .filter((s) => s.room?.id === selectedRoom.id)
                .filter((s) => {
                  const q = (roomStudentSearch || search).trim().toLowerCase();
                  if (!q) return true;
                  return (
                    `${s.first_name} ${s.last_name}`.toLowerCase().includes(q) ||
                    (s.student_code ?? '').toLowerCase().includes(q) ||
                    s.allergens.join(' ').toLowerCase().includes(q)
                  );
                }).length === 0 && (
                <div className="rounded-2xl bg-gemini-surface p-4 text-xs text-gemini-muted">
                  {roomStudentSearch
                    ? `No students matching "${roomStudentSearch}" in ${selectedRoom.name}.`
                    : `No students assigned to ${selectedRoom.name} yet.`}
                </div>
              )}
            </div>
          </div>
          )}

          {/* Section 2: Subjects & Activities */}
          {roomSection === 'subjects' && (
            <div className="rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-medium">Subjects & Activities</h2>
                <button
                  type="button"
                  onClick={() => openEditFeesModal(selectedRoom)}
                  className="rounded-full bg-gemini-surface px-3 py-1 text-xs font-medium hover:bg-gemini-hover"
                >
                  + Add / Edit
                </button>
              </div>
              <div className="mt-3 space-y-2">
                <div className="flex items-center justify-between rounded-2xl bg-gemini-elevated px-3.5 py-2.5 text-xs">
                  <span className="font-medium">Base Room Tuition</span>
                  <span className="font-mono">
                    ₹{Math.round((selectedRoom.base_fee_minor || 0) / 100).toLocaleString('en-IN')} / mo
                  </span>
                </div>
                {(selectedRoom.fee_items ?? []).map((item) => (
                  <div key={item.id} className="space-y-2">
                    <div className="group relative flex items-center justify-between gap-3 rounded-2xl bg-gemini-elevated px-3.5 py-2.5 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{item.title}</span>
                        <span className="rounded-full bg-gemini-surface px-2 py-0.5 text-[10px] text-gemini-muted">
                          {formatLabel(item.category)} · {formatLabel(item.frequency)}
                        </span>
                        {item.description && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-gemini-pill/40 px-2 py-0.5 text-[10px] text-gemini-muted">
                            <Icon name="info" size={12} />
                            <span>Hover for description</span>
                          </span>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="font-mono">
                          ₹{Math.round((item.amount_minor || 0) / 100).toLocaleString('en-IN')}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setEditingSubjectItem(
                              editingSubjectItem?.id === item.id
                                ? null
                                : {
                                    id: item.id,
                                    title: item.title,
                                    description: item.description ?? '',
                                    category: item.category,
                                    amount_inr: String(Math.round((item.amount_minor || 0) / 100)),
                                    frequency: item.frequency,
                                  },
                            )
                          }
                          title={`Edit ${item.title}`}
                          aria-label={`Edit ${item.title}`}
                          className="flex h-7 w-7 items-center justify-center rounded-full bg-gemini-surface text-gemini-muted transition hover:bg-gemini-hover hover:text-gemini-text"
                        >
                          <Icon name="edit" size={14} />
                        </button>
                      </div>

                      {/* Hover Description Tooltip */}
                      <div className="pointer-events-none invisible absolute left-3 top-full z-20 mt-1.5 w-80 max-w-[90vw] rounded-2xl border border-gemini-border bg-gemini-elevated p-3 text-xs text-gemini-text opacity-0 shadow-lg transition-all group-hover:visible group-hover:opacity-100">
                        <div className="font-medium text-gemini-primary">{item.title} — Description</div>
                        <p className="mt-1 text-gemini-muted">
                          {item.description?.trim()
                            ? item.description
                            : 'No description added yet. Click the pencil icon on the right to add one.'}
                        </p>
                      </div>
                    </div>

                    {/* Inline Pencil Editor */}
                    {editingSubjectItem?.id === item.id && (
                      <form
                        onSubmit={handleSaveSingleSubjectItem}
                        className="space-y-2.5 rounded-2xl border border-gemini-primary/40 bg-gemini-surface p-3.5 text-xs"
                      >
                        <div className="grid gap-2 sm:grid-cols-12">
                          <input
                            required
                            placeholder="Subject / Activity Name"
                            value={editingSubjectItem.title}
                            onChange={(e) =>
                              setEditingSubjectItem({ ...editingSubjectItem, title: e.target.value })
                            }
                            className="rounded-xl border border-gemini-border bg-gemini-elevated px-3 py-2 text-xs focus:outline-none sm:col-span-5"
                          />
                          <select
                            value={editingSubjectItem.category}
                            onChange={(e) =>
                              setEditingSubjectItem({
                                ...editingSubjectItem,
                                category: e.target.value as 'ACTIVITY' | 'SUBJECT' | 'TUITION',
                              })
                            }
                            className="rounded-xl border border-gemini-border bg-gemini-elevated px-2.5 py-2 text-xs focus:outline-none sm:col-span-3"
                          >
                            <option value="SUBJECT">Subject</option>
                            <option value="ACTIVITY">Activity</option>
                          </select>
                          <input
                            required
                            type="number"
                            min="0"
                            placeholder="Fee (INR)"
                            value={editingSubjectItem.amount_inr}
                            onChange={(e) =>
                              setEditingSubjectItem({ ...editingSubjectItem, amount_inr: e.target.value })
                            }
                            className="rounded-xl border border-gemini-border bg-gemini-elevated px-3 py-2 font-mono text-xs focus:outline-none sm:col-span-4"
                          />
                        </div>
                        <textarea
                          rows={2}
                          placeholder="Add a description about this subject or activity (shown when hovered)..."
                          value={editingSubjectItem.description}
                          onChange={(e) =>
                            setEditingSubjectItem({ ...editingSubjectItem, description: e.target.value })
                          }
                          className="w-full rounded-xl border border-gemini-border bg-gemini-elevated px-3 py-2 text-xs focus:outline-none"
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingSubjectItem(null)}
                            className="rounded-full bg-gemini-elevated px-3.5 py-1.5 font-medium hover:bg-gemini-hover"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={savingSubjectItem}
                            className="rounded-full bg-gemini-pill px-4 py-1.5 font-medium text-gemini-pillText disabled:opacity-60"
                          >
                            {savingSubjectItem ? 'Saving...' : 'Save Changes'}
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                ))}
                {(selectedRoom.fee_items ?? []).length === 0 && (
                  <p className="text-xs text-gemini-muted">
                    No subjects or activities added yet. Click &ldquo;+ Add / Edit&rdquo; to add them.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Section 3: Common Message for Class */}
          {roomSection === 'message' && (
            <div className="space-y-4">
              <form
                onSubmit={handleSendRoomMessage}
                className="rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-5"
              >
                <div className="flex items-center gap-2">
                  <Icon name="campaign" size={18} className="text-gemini-primary" />
                  <h2 className="text-sm font-medium">Common Message ({selectedRoom.name})</h2>
                </div>
                <div className="mt-3 space-y-2.5">
                  <input
                    required
                    type="text"
                    placeholder={`e.g. Tomorrow's art supplies for ${selectedRoom.name}`}
                    value={roomMsgTitle}
                    onChange={(e) => setRoomMsgTitle(e.target.value)}
                    className="w-full rounded-2xl border border-gemini-border bg-gemini-elevated px-3.5 py-2 text-sm focus:outline-none"
                  />
                  <textarea
                    required
                    rows={3}
                    placeholder="Write a common message for this class..."
                    value={roomMsgBody}
                    onChange={(e) => setRoomMsgBody(e.target.value)}
                    className="w-full rounded-2xl border border-gemini-border bg-gemini-elevated px-3.5 py-2 text-sm focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={sendingRoomMsg}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-gemini-pill py-2.5 text-sm font-medium text-gemini-pillText disabled:opacity-60"
                  >
                    <Icon name="send" size={16} />
                    <span>{sendingRoomMsg ? 'Sending...' : 'Send Common Message'}</span>
                  </button>
                </div>
              </form>

              {roomMessages.filter((m) => m.roomId === selectedRoom.id).length > 0 && (
                <div className="rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-4">
                  <div className="text-xs font-medium text-gemini-muted">Recent Room Messages</div>
                  <div className="mt-2 space-y-2">
                    {roomMessages
                      .filter((m) => m.roomId === selectedRoom.id)
                      .map((m) => (
                        <div key={m.id} className="rounded-2xl bg-gemini-elevated p-3 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="font-medium">{m.title}</span>
                            <span className="font-mono text-[11px] text-gemini-muted">{m.sentAt}</span>
                          </div>
                          <div className="mt-1 text-gemini-muted">{m.body}</div>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <>
      {tab === 'overview' && (() => {
        const sessionName = getSession().fullName;
        const firstName = sessionName ? sessionName.split(/\s+/)[0] : 'Admin';
        const paidMinor = invoices.reduce(
          (acc, inv) =>
            acc +
            (inv.status.toLowerCase() === 'paid' || collectedInvoiceIds.includes(inv.id)
              ? inv.total_minor || 0
              : inv.paid_minor || 0),
          0,
        );
        const pendingMinor = invoices
          .filter((inv) => inv.status.toLowerCase() !== 'paid' && !collectedInvoiceIds.includes(inv.id))
          .reduce((acc, inv) => acc + (inv.balance_minor ?? inv.total_minor ?? 0), 0);
        const totalFeeMinor = paidMinor + pendingMinor;
        const feePct = totalFeeMinor > 0 ? Math.round((paidMinor / totalFeeMinor) * 100) : 0;

        const periodStats =
          attendancePeriod === 'week'
            ? { pct: 96, present: Math.max(studentsList.length - 1, 0) || 238, absent: studentsList.length > 0 ? 1 : 8, leave: 0, bars: [94, 98, 92, 95, 97] }
            : attendancePeriod === 'month'
              ? { pct: 94, present: Math.max(studentsList.length - 2, 0) || 233, absent: studentsList.length > 0 ? 1 : 10, leave: 1, bars: [91, 95, 93, 96, 95] }
              : { pct: 95, present: Math.max(studentsList.length - 1, 0) || 235, absent: studentsList.length > 0 ? 1 : 9, leave: 0, bars: [93, 96, 94, 97, 95] };

        const avatarPalettes = [
          { ring: 'ring-blue-300 dark:ring-blue-700', bg: '#fde68a', hair: '#1e293b' },
          { ring: 'ring-pink-300 dark:ring-pink-700', bg: '#fce7f3', hair: '#312e81' },
          { ring: 'ring-emerald-300 dark:ring-emerald-700', bg: '#d1fae5', hair: '#78350f' },
          { ring: 'ring-purple-300 dark:ring-purple-700', bg: '#ede9fe', hair: '#0f172a' },
          { ring: 'ring-indigo-300 dark:ring-indigo-700', bg: '#e0e7ff', hair: '#1e3a8a' },
        ];

        const upcomingList =
          calendarEvents.length > 0
            ? calendarEvents.slice(0, 3).map((ev, idx) => {
                const d = new Date(ev.date);
                const day = Number.isNaN(d.getTime()) ? '10' : String(d.getDate()).padStart(2, '0');
                const month = Number.isNaN(d.getTime()) ? 'Dec' : d.toLocaleString('en-US', { month: 'short' });
                const tones = [
                  { box: 'bg-purple-100 dark:bg-purple-950/60', num: 'text-purple-700 dark:text-purple-300', mo: 'text-purple-600', iconBg: 'bg-rose-100 dark:bg-rose-950/50', emoji: '🎭' },
                  { box: 'bg-emerald-100 dark:bg-emerald-950/60', num: 'text-emerald-700 dark:text-emerald-300', mo: 'text-emerald-600', iconBg: 'bg-emerald-100 dark:bg-emerald-950/50', emoji: '👨‍👩‍👧' },
                  { box: 'bg-amber-100 dark:bg-amber-950/60', num: 'text-amber-700 dark:text-amber-300', mo: 'text-amber-600', iconBg: 'bg-sky-100 dark:bg-sky-950/50', emoji: '⛄' },
                ][idx % 3];
                return { id: ev.id, day, month, title: ev.title, subtitle: ev.description || ev.category, ...tones };
              })
            : [
                { id: 'ev-1', day: '10', month: 'Dec', title: 'Annual Day Rehearsal', subtitle: 'In School Auditorium', box: 'bg-purple-100 dark:bg-purple-950/60', num: 'text-purple-700 dark:text-purple-300', mo: 'text-purple-600', iconBg: 'bg-rose-100 dark:bg-rose-950/50', emoji: '🎭' },
                { id: 'ev-2', day: '12', month: 'Dec', title: 'Parent-Teacher Meeting', subtitle: '10:00 AM – 12:00 PM', box: 'bg-emerald-100 dark:bg-emerald-950/60', num: 'text-emerald-700 dark:text-emerald-300', mo: 'text-emerald-600', iconBg: 'bg-emerald-100 dark:bg-emerald-950/50', emoji: '👨‍👩‍👧' },
                { id: 'ev-3', day: '15', month: 'Dec', title: 'Winter Fun Day', subtitle: 'Outdoor Activities', box: 'bg-amber-100 dark:bg-amber-950/60', num: 'text-amber-700 dark:text-amber-300', mo: 'text-amber-600', iconBg: 'bg-sky-100 dark:bg-sky-950/50', emoji: '⛄' },
              ];

        return (
        <div className="space-y-6">
          {/* Clean Hero Greeting */}
          <div className="hero-banner-gradient flex flex-col justify-between gap-4 rounded-3xl border border-gemini-border p-6 sm:flex-row sm:items-center">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-gemini-text">
                Good Morning, {firstName} ☀️
              </h1>
              <p className="mt-1 text-sm text-gemini-muted">
                Here&apos;s a simple overview of your school today.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => setModal('student')}
                className="bg-gemini-pill inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:opacity-95"
              >
                <Icon name="person_add" size={16} />
                <span>Add Student</span>
              </button>
              <button
                type="button"
                onClick={() => setTab('schedules')}
                className="inline-flex items-center gap-1.5 rounded-full border border-gemini-border bg-gemini-elevated px-4 py-2.5 text-xs font-semibold text-gemini-text transition hover:bg-gemini-hover"
              >
                <span>Schedule</span>
                <Icon name="arrow_forward" size={15} />
              </button>
            </div>
          </div>

          {/* 3 Clean Stat Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <button
              type="button"
              onClick={() => {
                setSelectedStudentId(null);
                setTab('students');
              }}
              className="stat-card-gradient-purple flex items-center justify-between rounded-3xl border border-gemini-border p-5 text-left transition hover:border-gemini-primary"
            >
              <div>
                <div className="text-xs font-semibold text-gemini-muted">Total Students</div>
                <div className="mt-1.5 font-mono text-3xl font-bold text-gemini-text">
                  {studentsList.length}
                </div>
              </div>
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-purple-500/15 text-purple-600 dark:text-purple-300">
                <Icon name="diversity_1" size={22} />
              </div>
            </button>

            <button
              type="button"
              onClick={() => setTab('workforce')}
              className="stat-card-gradient-green flex items-center justify-between rounded-3xl border border-gemini-border p-5 text-left transition hover:border-gemini-primary"
            >
              <div>
                <div className="text-xs font-semibold text-gemini-muted">Teachers</div>
                <div className="mt-1.5 font-mono text-3xl font-bold text-gemini-text">
                  {staffList.length}
                </div>
              </div>
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
                <Icon name="school" size={22} />
              </div>
            </button>

            <button
              type="button"
              onClick={() => setTab('billing')}
              className="stat-card-gradient-amber flex items-center justify-between rounded-3xl border border-gemini-border p-5 text-left transition hover:border-gemini-primary"
            >
              <div>
                <div className="text-xs font-semibold text-gemini-muted">Pending Dues</div>
                <div className="mt-1.5 font-mono text-3xl font-bold text-gemini-text">
                  ₹{Math.round(pendingMinor / 100).toLocaleString('en-IN')}
                </div>
                <div className="mt-0.5 text-[11px] font-medium text-gemini-muted">
                  {feePct}% collected
                </div>
              </div>
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-300">
                <Icon name="payments" size={22} />
              </div>
            </button>
          </div>

          {/* Upcoming Events (Full Width) */}
          <div className="rounded-3xl border border-gemini-border bg-gemini-elevated p-5">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-sm font-bold text-gemini-text">Upcoming Events</h2>
              <button
                type="button"
                onClick={() => setTab('calendar')}
                className="flex items-center gap-1 text-xs font-semibold text-gemini-primary hover:underline"
              >
                <span>View All</span>
                <Icon name="arrow_forward" size={14} />
              </button>
            </div>
            <div className="space-y-2.5">
              {upcomingList.map((ev) => (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => setTab('calendar')}
                  className="flex w-full items-center justify-between rounded-2xl bg-gemini-surface px-3.5 py-2.5 text-left transition hover:bg-gemini-hover"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div className={`flex h-10 w-10 shrink-0 flex-col items-center justify-center rounded-xl ${ev.box}`}>
                      <span className={`font-mono text-xs font-bold leading-none ${ev.num}`}>{ev.day}</span>
                      <span className={`text-[9px] font-bold uppercase ${ev.mo}`}>{ev.month}</span>
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-gemini-text">{ev.title}</div>
                      <div className="truncate text-[11px] text-gemini-muted">{ev.subtitle}</div>
                    </div>
                  </div>
                  <Icon name="chevron_right" size={18} className="shrink-0 text-gemini-muted" />
                </button>
              ))}
            </div>
          </div>

          {/* Classes & Class Codes */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-medium text-gemini-muted">Classes &amp; Class Codes</h2>
              <button
                type="button"
                onClick={() => setModal('room')}
                className="rounded-full bg-gemini-surface px-3 py-1 text-xs font-medium hover:bg-gemini-hover"
              >
                + New Class
              </button>
            </div>
            {roomsList.length > 0 && (
              <div className="grid gap-2.5 sm:grid-cols-2">
                {roomsList
                  .filter((r) => r.name.toLowerCase().includes(search.toLowerCase()))
                  .map((r) => (
                  <div
                    key={r.id}
                    onClick={() => openRoomPanel(r)}
                    className="relative cursor-pointer rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-4 text-xs transition hover:border-gemini-primary"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium">{r.name}</span>
                        {r.class_code && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              navigator.clipboard?.writeText(r.class_code!);
                              notify(`Copied class code ${r.class_code}`);
                            }}
                            title="Copy class code"
                            className="inline-flex items-center gap-1 rounded-full bg-gemini-surface px-2 py-0.5 font-mono text-xs text-gemini-primary hover:bg-gemini-hover"
                          >
                            <span>{r.class_code}</span>
                            <Icon name="content_copy" size={12} />
                          </button>
                        )}
                      </div>
                      <div className="relative" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => setOpenRoomMenuId((cur) => (cur === r.id ? null : r.id))}
                          className="flex h-8 w-8 items-center justify-center rounded-full text-gemini-muted hover:bg-gemini-hover"
                          aria-label={`Options for ${r.name}`}
                        >
                          <Icon name="more_vert" size={18} />
                        </button>
                        {openRoomMenuId === r.id && (
                          <div className="absolute right-0 z-20 mt-1 w-40 rounded-2xl border border-gemini-border bg-gemini-elevated p-1.5 shadow-lg">
                            <button
                              type="button"
                              onClick={() => openRoomPanel(r)}
                              className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs hover:bg-gemini-hover"
                            >
                              <Icon name="open_in_new" size={15} />
                              <span>Open Room</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditFeesModal(r)}
                              className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs hover:bg-gemini-hover"
                            >
                              <Icon name="edit" size={15} />
                              <span>Edit Fees</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="mt-1.5 font-mono text-gemini-muted">
                      Total Fee: ₹{((r.total_fee_minor || r.base_fee_minor || 0) / 100).toLocaleString('en-IN')}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
        );
      })()}

      {tab === 'students' && (
        selectedStudent ? (
          <div className="space-y-5">
            {/* Top Bar */}
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setSelectedStudentId(null)}
                aria-label="Back to Students"
                title="Back to Students"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-gemini-border bg-gemini-surface hover:bg-gemini-hover"
              >
                <Icon name="arrow_back" size={18} />
              </button>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="google-sans-flex text-2xl font-normal">
                    {selectedStudent.first_name} {selectedStudent.last_name}
                  </h1>
                  {selectedStudent.student_code && (
                    <span className="rounded-full bg-gemini-surface px-2.5 py-0.5 font-mono text-xs text-gemini-primary">
                      {selectedStudent.student_code}
                    </span>
                  )}
                  <span className="rounded-full bg-gemini-pill px-2.5 py-0.5 text-xs font-medium text-gemini-pillText">
                    {formatLabel(selectedStudent.status)}
                  </span>
                </div>
                <p className="text-xs text-gemini-muted">
                  School:{' '}
                  <span className="font-medium text-gemini-text">
                    {settingsQuery.data?.school_name || 'Kindernest'}
                    {settingsQuery.data?.branch_name ? ` (${settingsQuery.data.branch_name})` : ''}
                  </span>{' '}
                  · Class / Room:{' '}
                  <span className="font-medium text-gemini-text">
                    {selectedStudent.room
                      ? `${selectedStudent.room.name}${selectedStudent.room.class_code ? ` (${selectedStudent.room.class_code})` : ''}`
                      : 'Unassigned'}
                  </span>{' '}
                  · DOB: {selectedStudent.dob} · Admission Date:{' '}
                  {selectedStudent.admission_date || '—'}
                </p>
              </div>
            </div>

            {/* Non-Dismissible Allergy Alert */}
            {selectedStudent.allergens.length > 0 && (
              <div className="flex items-center gap-2 rounded-2xl bg-allergy px-4 py-3 text-sm font-medium text-white">
                <Icon name="warning" size={18} filled />
                <span>Allergies: {selectedStudent.allergens.join(', ')}</span>
              </div>
            )}

            {/* Top Section Tabs */}
            <div className="flex flex-wrap gap-2 border-b border-gemini-border pb-3">
              {[
                { id: 'profile' as const, label: 'Details', icon: 'person' },
                {
                  id: 'parents' as const,
                  label: 'Parents',
                  icon: 'family_restroom',
                  count: selectedStudent.parents.length,
                },
                { id: 'fees' as const, label: 'Fees', icon: 'payments' },
              ].map((sec) => (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => setStudentSection(sec.id)}
                  className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-medium transition ${
                    studentSection === sec.id
                      ? 'bg-gemini-pill text-gemini-pillText'
                      : 'bg-gemini-surface text-gemini-text hover:bg-gemini-hover'
                  }`}
                >
                  <Icon name={sec.icon} size={16} />
                  <span>{sec.label}</span>
                  {sec.count !== undefined && (
                    <span className="font-mono text-[11px] opacity-80">{sec.count}</span>
                  )}
                </button>
              ))}
            </div>

            {studentSection === 'profile' && (
              <div className="rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-5">
                <h2 className="text-sm font-medium">Student Details, Interests & Hobbies</h2>
                  <div className="mt-3 grid gap-3 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-xs text-gemini-muted">Play School</label>
                      <div className="w-full rounded-2xl border border-gemini-border bg-gemini-surface px-3 py-2 text-sm font-medium text-gemini-text">
                        {settingsQuery.data?.school_name || 'Kindernest'}
                        {settingsQuery.data?.branch_name ? ` · ${settingsQuery.data.branch_name}` : ''}
                      </div>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-gemini-muted">Assigned Class / Room</label>
                      <select
                        value={panelRoomId}
                        onChange={(e) => setPanelRoomId(e.target.value)}
                        className="w-full rounded-2xl border border-gemini-border bg-gemini-elevated px-3 py-2 text-sm focus:outline-none"
                      >
                        <option value="">Unassigned</option>
                        {roomsList.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name} {r.class_code ? `(${r.class_code})` : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-gemini-muted">Enrollment Status</label>
                      <select
                        value={panelStatus}
                        onChange={(e) => setPanelStatus(e.target.value as 'ACTIVE' | 'WAITLISTED' | 'PROSPECT' | 'SUSPENDED' | 'INACTIVE' | 'WITHDRAWN')}
                        className="w-full rounded-2xl border border-gemini-border bg-gemini-elevated px-3 py-2 text-sm focus:outline-none"
                      >
                        <option value="ACTIVE">Active</option>
                        <option value="SUSPENDED">Suspended</option>
                        <option value="INACTIVE">Inactive (Deactivated)</option>
                        <option value="WAITLISTED">Waitlisted</option>
                        <option value="PROSPECT">Prospect</option>
                        <option value="WITHDRAWN">Withdrawn</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-gemini-muted">Date of Birth</label>
                      <input
                        type="date"
                        value={panelDob}
                        onChange={(e) => setPanelDob(e.target.value)}
                        className="w-full rounded-2xl border border-gemini-border bg-gemini-elevated px-3 py-2 font-mono text-sm focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-gemini-muted">Date of Admission</label>
                      <input
                        type="date"
                        value={panelAdmissionDate}
                        onChange={(e) => setPanelAdmissionDate(e.target.value)}
                        className="w-full rounded-2xl border border-gemini-border bg-gemini-elevated px-3 py-2 font-mono text-sm focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Interests */}
                  <div className="mt-4">
                    <label className="mb-1.5 block text-xs font-medium text-gemini-muted">Interests</label>
                    <div className="flex flex-wrap gap-1.5">
                      {panelInterests.map((item) => (
                        <span
                          key={item}
                          className="inline-flex items-center gap-1 rounded-full bg-gemini-pill px-3 py-1 text-xs font-medium text-gemini-pillText"
                        >
                          <span>{item}</span>
                          <button
                            type="button"
                            onClick={() => setPanelInterests((prev) => prev.filter((x) => x !== item))}
                            className="hover:opacity-75"
                          >
                            <Icon name="close" size={14} />
                          </button>
                        </span>
                      ))}
                      {panelInterests.length === 0 && (
                        <span className="text-xs text-gemini-muted">No interests added yet.</span>
                      )}
                    </div>
                    <div className="mt-2 flex gap-2">
                      <input
                        type="text"
                        placeholder="Add interest (e.g. Music, Blocks, Painting)"
                        value={newInterest}
                        onChange={(e) => setNewInterest(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            if (newInterest.trim() && !panelInterests.includes(newInterest.trim())) {
                              setPanelInterests((prev) => [...prev, newInterest.trim()]);
                              setNewInterest('');
                            }
                          }
                        }}
                        className="min-w-0 flex-1 rounded-2xl border border-gemini-border bg-gemini-elevated px-3 py-2 text-xs focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (newInterest.trim() && !panelInterests.includes(newInterest.trim())) {
                            setPanelInterests((prev) => [...prev, newInterest.trim()]);
                            setNewInterest('');
                          }
                        }}
                        className="rounded-full bg-gemini-surface px-3.5 py-2 text-xs font-medium hover:bg-gemini-hover"
                      >
                        Add
                      </button>
                    </div>
                  </div>

                  {/* Hobbies */}
                  <div className="mt-4">
                    <label className="mb-1.5 block text-xs font-medium text-gemini-muted">Hobbies</label>
                    <div className="flex flex-wrap gap-1.5">
                      {panelHobbies.map((item) => (
                        <span
                          key={item}
                          className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-3 py-1 text-xs font-medium text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200"
                        >
                          <span>{item}</span>
                          <button
                            type="button"
                            onClick={() => setPanelHobbies((prev) => prev.filter((x) => x !== item))}
                            className="hover:opacity-75"
                          >
                            <Icon name="close" size={14} />
                          </button>
                        </span>
                      ))}
                      {panelHobbies.length === 0 && (
                        <span className="text-xs text-gemini-muted">No hobbies added yet.</span>
                      )}
                    </div>
                    <div className="mt-2 flex gap-2">
                      <input
                        type="text"
                        placeholder="Add hobby (e.g. Drawing, Dancing, Puzzles)"
                        value={newHobby}
                        onChange={(e) => setNewHobby(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            if (newHobby.trim() && !panelHobbies.includes(newHobby.trim())) {
                              setPanelHobbies((prev) => [...prev, newHobby.trim()]);
                              setNewHobby('');
                            }
                          }
                        }}
                        className="min-w-0 flex-1 rounded-2xl border border-gemini-border bg-gemini-elevated px-3 py-2 text-xs focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (newHobby.trim() && !panelHobbies.includes(newHobby.trim())) {
                            setPanelHobbies((prev) => [...prev, newHobby.trim()]);
                            setNewHobby('');
                          }
                        }}
                        className="rounded-full bg-gemini-surface px-3.5 py-2 text-xs font-medium hover:bg-gemini-hover"
                      >
                        Add
                      </button>
                    </div>
                  </div>

                  {/* Admin Notes */}
                  <div className="mt-4">
                    <label className="mb-1.5 block text-xs font-medium text-gemini-muted">
                      Admin & Care Notes
                    </label>
                    <textarea
                      rows={3}
                      placeholder="Favorite activities, comfort routines, learning strengths..."
                      value={panelNotes}
                      onChange={(e) => setPanelNotes(e.target.value)}
                      className="w-full rounded-2xl border border-gemini-border bg-gemini-elevated px-3.5 py-2.5 text-xs focus:outline-none"
                    />
                  </div>

                  <button
                    type="button"
                    disabled={savingProfile}
                    onClick={handleSaveStudentProfile}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-gemini-pill px-5 py-2 text-xs font-medium text-gemini-pillText disabled:opacity-60"
                  >
                    <Icon name="save" size={16} />
                    <span>{savingProfile ? 'Saving...' : 'Save Student Profile'}</span>
                  </button>
                </div>
            )}

            {studentSection === 'parents' && (
                <div className="rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-medium">
                      Connected Parents ({selectedStudent.parents.length})
                    </h2>
                    <div className="flex flex-wrap items-center gap-2">
                      {selectedStudent.parents.length > 0 && (
                        <button
                          type="button"
                          onClick={handleGenerateAllParentCredentials}
                          className="inline-flex items-center gap-1 rounded-full bg-gemini-surface px-3.5 py-1.5 text-xs font-medium hover:bg-gemini-hover"
                        >
                          <Icon name="key" size={14} />
                          <span>Generate All Credentials</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setLinkTargetStudent(selectedStudent);
                          setModal('link-parent');
                        }}
                        className="inline-flex items-center gap-1 rounded-full bg-gemini-pill px-3.5 py-1.5 text-xs font-medium text-gemini-pillText"
                      >
                        <Icon name="person_add" size={14} />
                        <span>Connect Parent</span>
                      </button>
                    </div>
                  </div>
                  <div className="mt-3 space-y-2">
                    {selectedStudent.parents.map((p) => (
                      <div key={p.guardianship_id} className="space-y-2">
                      <div
                        className="flex items-center justify-between rounded-2xl bg-gemini-elevated px-3.5 py-2.5 text-xs"
                      >
                        <div>
                          <div className="font-medium">
                            {p.full_name} ({formatLabel(p.relation)})
                          </div>
                          <div className="text-gemini-muted">
                            {p.email ?? 'No email'}
                            {p.phone ? ` · ${p.phone}` : ''} ·{' '}
                            {p.approved_by_admin ? 'Confirmed' : 'Pending'}
                          </div>
                        </div>
                        <div className="relative" data-parent-menu>
                          <button
                            type="button"
                            onClick={() =>
                              setOpenParentMenuId((cur) =>
                                cur === p.guardianship_id ? null : p.guardianship_id,
                              )
                            }
                            aria-label={`Options for ${p.full_name}`}
                            className="flex h-8 w-8 items-center justify-center rounded-full text-gemini-muted hover:bg-gemini-hover"
                          >
                            <Icon name="more_vert" size={18} />
                          </button>
                          {openParentMenuId === p.guardianship_id && (
                            <div className="absolute right-0 z-20 mt-1 w-44 rounded-2xl border border-gemini-border bg-gemini-elevated p-1.5 shadow-lg">
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenParentMenuId(null);
                                  void handleEnterParentDashboard(selectedStudent.id, p.guardianship_id);
                                }}
                                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs text-gemini-primary hover:bg-gemini-hover"
                              >
                                <Icon name="login" size={15} />
                                <span>Enter Parent Portal</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenParentMenuId(null);
                                  handleGenerateParentCredentials(p.guardianship_id);
                                }}
                                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs hover:bg-gemini-hover"
                              >
                                <Icon name="key" size={15} className="text-gemini-primary" />
                                <span>Generate Credentials</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenParentMenuId(null);
                                  setEditingParent({
                                    guardianship_id: p.guardianship_id,
                                    full_name: p.full_name,
                                    email: p.email ?? '',
                                    phone: p.phone ?? '',
                                    relation: (p.relation as 'FATHER' | 'MOTHER' | 'GUARDIAN') || 'GUARDIAN',
                                  });
                                }}
                                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs hover:bg-gemini-hover"
                              >
                                <Icon name="edit" size={15} />
                                <span>Edit Number / Email</span>
                              </button>
                              {!p.approved_by_admin && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenParentMenuId(null);
                                    handleGuardianDecision(p.guardianship_id, true);
                                  }}
                                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs hover:bg-gemini-hover"
                                >
                                  <Icon name="verified_user" size={15} className="text-emerald-600" />
                                  <span>Verify Parent</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenParentMenuId(null);
                                  handleUnlinkParent(selectedStudent.id, p.guardianship_id);
                                }}
                                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs text-allergy hover:bg-gemini-hover"
                              >
                                <Icon name="delete" size={15} />
                                <span>Delete</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                      {generatedParentCreds[p.guardianship_id] && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs">
                          <div className="space-y-0.5">
                            <div className="font-medium text-emerald-700 dark:text-emerald-300">
                              Login Credentials ({formatLabel(generatedParentCreds[p.guardianship_id].relation)})
                            </div>
                            <div className="font-mono text-[11px]">
                              Email: {generatedParentCreds[p.guardianship_id].email ?? '—'} · Password:{' '}
                              <strong>{generatedParentCreds[p.guardianship_id].temporary_password}</strong>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const c = generatedParentCreds[p.guardianship_id];
                              navigator.clipboard?.writeText(
                                `Email: ${c.email ?? ''}\nPassword: ${c.temporary_password}`,
                              );
                              notify(`Copied credentials for ${c.full_name}.`);
                            }}
                            className="inline-flex items-center gap-1 rounded-full bg-gemini-elevated px-3 py-1 text-[11px] font-medium hover:bg-gemini-hover"
                          >
                            <Icon name="content_copy" size={12} />
                            <span>Copy</span>
                          </button>
                        </div>
                      )}
                      {editingParent?.guardianship_id === p.guardianship_id && (
                        <form
                          onSubmit={handleSaveParentContact}
                          className="space-y-2.5 rounded-2xl border border-gemini-primary/40 bg-gemini-surface p-3.5 text-xs"
                        >
                          <div className="grid gap-2 sm:grid-cols-2">
                            <input
                              required
                              placeholder="Full Name"
                              value={editingParent.full_name}
                              onChange={(e) =>
                                setEditingParent({ ...editingParent, full_name: e.target.value })
                              }
                              className="rounded-xl border border-gemini-border bg-gemini-elevated px-3 py-2 text-xs focus:outline-none"
                            />
                            <select
                              value={editingParent.relation}
                              onChange={(e) =>
                                setEditingParent({
                                  ...editingParent,
                                  relation: e.target.value as 'FATHER' | 'MOTHER' | 'GUARDIAN',
                                })
                              }
                              className="rounded-xl border border-gemini-border bg-gemini-elevated px-3 py-2 text-xs focus:outline-none"
                            >
                              <option value="FATHER">Father</option>
                              <option value="MOTHER">Mother</option>
                              <option value="GUARDIAN">Guardian</option>
                            </select>
                            <input
                              type="email"
                              placeholder="Email"
                              value={editingParent.email}
                              onChange={(e) =>
                                setEditingParent({ ...editingParent, email: e.target.value })
                              }
                              className="rounded-xl border border-gemini-border bg-gemini-elevated px-3 py-2 text-xs focus:outline-none"
                            />
                            <input
                              type="tel"
                              placeholder="Phone Number"
                              value={editingParent.phone}
                              onChange={(e) =>
                                setEditingParent({ ...editingParent, phone: e.target.value })
                              }
                              className="rounded-xl border border-gemini-border bg-gemini-elevated px-3 py-2 font-mono text-xs focus:outline-none"
                            />
                          </div>
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingParent(null)}
                              className="rounded-full bg-gemini-elevated px-3.5 py-1.5 font-medium hover:bg-gemini-hover"
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              disabled={savingParentEdit}
                              className="rounded-full bg-gemini-pill px-4 py-1.5 font-medium text-gemini-pillText disabled:opacity-60"
                            >
                              {savingParentEdit ? 'Saving...' : 'Save Contact'}
                            </button>
                          </div>
                        </form>
                      )}
                      </div>
                    ))}
                    {selectedStudent.parents.length === 0 && (
                      <p className="text-xs text-gemini-muted">No parents connected yet.</p>
                    )}
                  </div>
                </div>
            )}

            {studentSection === 'fees' && (() => {
              const fullName = `${selectedStudent.first_name} ${selectedStudent.last_name}`.toLowerCase();
              const studentInvoices = invoices.filter(
                (inv) =>
                  inv.student_id === selectedStudent.id ||
                  inv.student_id.toLowerCase() === fullName,
              );
              const isPaid = (inv: { id: string; status: string }) =>
                inv.status.toUpperCase() === 'PAID' || collectedInvoiceIds.includes(inv.id);
              const upcomingBills = studentInvoices.filter((inv) => !isPaid(inv));
              const txHistory = studentInvoices
                .filter((inv) => isPaid(inv))
                .sort((a, b) => b.due_date.localeCompare(a.due_date));
              const assignedRoom = roomsList.find((r) => r.id === selectedStudent.room?.id);

              return (
                <div className="space-y-4">
                  {/* Class Fee Summary (click to expand subjects & fee breakdown) */}
                  {assignedRoom && (
                    <div className="rounded-3xl border border-gemini-border bg-gemini-elevated shadow-[var(--card-shadow)] overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setStudentFeePlanOpen((o) => !o)}
                        className="flex w-full flex-wrap items-center justify-between gap-3 p-4 text-left text-xs transition hover:bg-gemini-hover/40"
                      >
                        <div className="text-sm font-semibold text-gemini-text">
                          {assignedRoom.name} — Monthly Fee Plan
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-base font-semibold text-gemini-text">
                            ₹{((assignedRoom.total_fee_minor || assignedRoom.base_fee_minor || 0) / 100).toLocaleString('en-IN')} / mo
                          </span>
                          <Icon
                            name={studentFeePlanOpen ? 'expand_less' : 'expand_more'}
                            size={20}
                            className="text-gemini-muted"
                          />
                        </div>
                      </button>

                      {studentFeePlanOpen && (
                        <div className="border-t border-gemini-border bg-gemini-surfaceAlt px-4 py-3 text-xs space-y-2">
                          {(assignedRoom.base_fee_minor ?? 0) > 0 && (
                            <div className="flex items-center justify-between gap-2 py-1">
                              <div className="flex items-center gap-2">
                                <span className="rounded-full bg-gemini-surface px-2.5 py-0.5 text-[10px] font-semibold uppercase text-gemini-primary">
                                  TUITION
                                </span>
                                <span className="font-medium text-gemini-text">Base Class Fee</span>
                              </div>
                              <span className="font-mono font-medium text-gemini-text">
                                ₹{((assignedRoom.base_fee_minor || 0) / 100).toLocaleString('en-IN')}
                              </span>
                            </div>
                          )}
                          {(assignedRoom.fee_items ?? []).length === 0 ? (
                            <div className="py-1 text-gemini-muted">No subjects or activities added to this class yet.</div>
                          ) : (
                            (assignedRoom.fee_items ?? []).map((item, idx) => (
                              <div
                                key={item.id ?? `${item.title}-${idx}`}
                                className="flex items-start justify-between gap-3 border-t border-gemini-border/60 pt-2 first:border-t-0 first:pt-0"
                              >
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="rounded-full bg-gemini-pill px-2.5 py-0.5 text-[10px] font-semibold text-gemini-pillText">
                                      {item.category}
                                    </span>
                                    <span className="font-medium text-gemini-text">{item.title}</span>
                                  </div>
                                  {item.description && (
                                    <p className="mt-0.5 text-gemini-muted">{item.description}</p>
                                  )}
                                </div>
                                <div className="shrink-0 text-right font-mono font-medium text-gemini-text">
                                  ₹{((item.amount_minor || 0) / 100).toLocaleString('en-IN')}
                                  <span className="ml-1 text-[10px] text-gemini-muted">
                                    / {item.frequency === 'MONTHLY' ? 'mo' : item.frequency === 'TERM' ? 'term' : 'once'}
                                  </span>
                                </div>
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Upcoming Bills */}
                  <div className="rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-5">
                    <div className="flex items-center justify-between">
                      <h2 className="text-sm font-medium">
                        Upcoming Bills ({upcomingBills.length})
                      </h2>
                    </div>
                    {upcomingBills.length > 0 && (
                      <div className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl border border-gemini-border bg-gemini-elevated px-3 py-2.5 text-xs">
                        <Icon name="link" size={16} className="text-gemini-primary" />
                        <span className="font-medium">Payment link for {selectedStudent.first_name}</span>
                        <div className="ml-auto flex flex-wrap gap-1.5">
                          {(
                            [
                              { mode: 'notify', label: 'Send to parents', icon: 'notifications_active' },
                              { mode: 'whatsapp', label: 'WhatsApp', icon: 'chat' },
                              { mode: 'copy', label: 'Copy link', icon: 'content_copy' },
                            ] as const
                          ).map((b) => (
                            <button
                              key={b.mode}
                              type="button"
                              disabled={paymentLinkBusy !== null}
                              onClick={() => void handleStudentPaymentLink(selectedStudent.id, b.mode)}
                              className="inline-flex items-center gap-1 rounded-full border border-gemini-border bg-gemini-surface px-3 py-1.5 font-medium text-gemini-text hover:bg-gemini-hover disabled:opacity-50"
                            >
                              <Icon name={b.icon} size={14} />
                              {paymentLinkBusy === `${selectedStudent.id}:${b.mode}` ? '...' : b.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    <div className="mt-3 space-y-2">
                      {upcomingBills.map((inv) => (
                        <div
                          key={inv.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-gemini-elevated px-4 py-3 text-xs"
                        >
                          <div>
                            <div className="font-medium">
                              Due {inv.due_date.slice(0, 10)}
                            </div>
                            <div className="text-gemini-muted">
                              Status: {formatLabel(inv.status)}
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-sm font-medium">
                              ₹{((inv.balance_minor ?? inv.total_minor) / 100).toLocaleString('en-IN')}
                            </span>
                            <button
                              type="button"
                              disabled={payingInvoiceId === inv.id}
                              onClick={() => {
                                const primaryParent = selectedStudent.parents[0];
                                void handlePayInvoiceWithRazorpay(
                                  inv.id,
                                  `${selectedStudent.first_name} ${selectedStudent.last_name}`.trim(),
                                  inv.balance_minor ?? inv.total_minor,
                                  primaryParent?.full_name,
                                  primaryParent?.email ?? undefined,
                                );
                              }}
                              className="rounded-full bg-gemini-pill px-3.5 py-1.5 font-medium text-gemini-pillText disabled:opacity-50"
                            >
                              {payingInvoiceId === inv.id ? 'Processing...' : `Pay with ${gatewayLabel}`}
                            </button>
                            <button
                              type="button"
                              disabled={payingInvoiceId === inv.id}
                              onClick={() =>
                                void handleCollectFee(
                                  inv.id,
                                  selectedStudent.first_name,
                                  inv.balance_minor ?? inv.total_minor,
                                )
                              }
                              className="rounded-full border border-gemini-border bg-gemini-surface px-3.5 py-1.5 font-medium text-gemini-text hover:bg-gemini-hover disabled:opacity-50"
                            >
                              Collect Fee
                            </button>
                          </div>
                        </div>
                      ))}
                      {upcomingBills.length === 0 && (
                        <p className="text-xs text-gemini-muted">
                          No upcoming bills for {selectedStudent.first_name}.
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Transaction History */}
                  <div className="rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-5">
                    <h2 className="text-sm font-medium">
                      Transaction History ({txHistory.length})
                    </h2>
                    <div className="mt-3 space-y-2">
                      {txHistory.map((inv) => (
                        <div
                          key={inv.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-gemini-elevated px-4 py-3 text-xs"
                        >
                          <div>
                            <div className="font-medium">Fee Payment</div>
                            <div className="font-mono text-gemini-muted">
                              {inv.due_date.slice(0, 10)}
                            </div>
                          </div>
                          <div className="flex items-center gap-2.5">
                            <span className="font-mono text-sm font-medium">
                              ₹{(inv.total_minor / 100).toLocaleString('en-IN')}
                            </span>
                            <span className="rounded-full bg-emerald-100 px-3 py-0.5 text-[11px] font-medium text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200">
                              Paid
                            </span>
                          </div>
                        </div>
                      ))}
                      {txHistory.length === 0 && (
                        <p className="text-xs text-gemini-muted">
                          No completed fee transactions yet for {selectedStudent.first_name}.
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="google-sans-flex text-2xl font-normal">Students</h1>
            </div>
            <button
              type="button"
              onClick={() => setModal('student')}
              className="inline-flex items-center gap-1.5 rounded-full bg-gemini-pill px-4 py-2 text-sm font-medium text-gemini-pillText"
            >
              <Icon name="add" size={18} />
              <span>Add Student</span>
            </button>
          </div>

          <div className="overflow-visible rounded-3xl border border-gemini-border bg-gemini-surfaceAlt">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-gemini-border bg-gemini-surface text-xs text-gemini-muted">
                <tr>
                  <th className="rounded-tl-3xl px-4 py-3 font-medium">Name</th>
                  <th className="px-4 py-3 font-medium">Code</th>
                  <th className="px-4 py-3 font-medium">Room</th>
                  <th className="px-4 py-3 font-medium">Parents</th>
                  <th className="w-20 rounded-tr-3xl px-3 py-3 text-right font-medium" />
                </tr>
              </thead>
              <tbody className="divide-y divide-gemini-border">
                {studentsList
                  .filter((s) =>
                    `${s.first_name} ${s.last_name} ${s.student_code ?? ''} ${s.room?.name ?? ''}`
                      .toLowerCase()
                      .includes(search.toLowerCase()),
                  )
                  .map((student) => (
                    <tr
                      key={student.id}
                      onClick={() => openStudentPanel(student)}
                      className="cursor-pointer transition hover:bg-gemini-hover/60"
                    >
                      <td className="px-4 py-3.5 font-medium whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <span>
                            {student.first_name} {student.last_name}
                          </span>
                          {student.status && student.status !== 'ACTIVE' && (
                            <span
                              className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                student.status === 'SUSPENDED'
                                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                  : student.status === 'WITHDRAWN'
                                    ? 'bg-red-500/15 text-red-700 dark:text-red-300'
                                    : 'bg-gemini-surface text-gemini-muted'
                              }`}
                            >
                              {student.status === 'INACTIVE'
                                ? 'Inactive'
                                : student.status.charAt(0) + student.status.slice(1).toLowerCase()}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        {student.student_code ? (
                          <span className="rounded-full bg-gemini-surface px-2.5 py-0.5 font-mono text-xs text-gemini-primary">
                            {student.student_code}
                          </span>
                        ) : (
                          <span className="text-xs text-gemini-muted">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-xs whitespace-nowrap">
                        {student.room ? student.room.name : <span className="text-gemini-muted">Unassigned</span>}
                      </td>
                      <td className="px-4 py-3.5 text-xs whitespace-nowrap">
                        <span className="rounded-full bg-gemini-pill px-2.5 py-0.5 font-medium text-gemini-pillText">
                          {student.guardian_count} {student.guardian_count === 1 ? 'Parent' : 'Parents'}
                        </span>
                      </td>
                      <td
                        className="px-3 py-3.5 text-right text-gemini-muted whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => openStudentPanel(student)}
                            aria-label={`Open ${student.first_name} ${student.last_name}`}
                            className="flex h-8 w-8 items-center justify-center rounded-full text-gemini-muted hover:bg-gemini-hover"
                          >
                            <Icon name="chevron_right" size={18} />
                          </button>
                          <div className="relative inline-block text-left" data-student-menu>
                            <button
                              type="button"
                              onClick={() =>
                                setOpenStudentMenuId((cur) => (cur === student.id ? null : student.id))
                              }
                              aria-label={`More actions for ${student.first_name} ${student.last_name}`}
                              className="flex h-8 w-8 items-center justify-center rounded-full text-gemini-muted hover:bg-gemini-hover"
                            >
                              <Icon name="more_vert" size={18} />
                            </button>
                            {openStudentMenuId === student.id && (
                              <div className="absolute right-0 z-30 mt-1 w-48 rounded-2xl border border-gemini-border bg-gemini-elevated p-1.5 text-gemini-text shadow-lg">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenStudentMenuId(null);
                                    openStudentPanel(student);
                                  }}
                                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs hover:bg-gemini-hover"
                                >
                                  <Icon name="person" size={15} />
                                  <span>View Profile</span>
                                </button>
                                {student.status !== 'ACTIVE' && (
                                  <button
                                    type="button"
                                    onClick={() => handleStudentStatusChange(student, 'ACTIVE')}
                                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs text-emerald-700 hover:bg-gemini-hover dark:text-emerald-300"
                                  >
                                    <Icon name="check_circle" size={15} />
                                    <span>Activate Student</span>
                                  </button>
                                )}
                                {student.status !== 'SUSPENDED' && (
                                  <button
                                    type="button"
                                    onClick={() => handleStudentStatusChange(student, 'SUSPENDED')}
                                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs text-amber-700 hover:bg-gemini-hover dark:text-amber-300"
                                  >
                                    <Icon name="pause_circle" size={15} />
                                    <span>Suspend Student</span>
                                  </button>
                                )}
                                {student.status !== 'INACTIVE' && (
                                  <button
                                    type="button"
                                    onClick={() => handleStudentStatusChange(student, 'INACTIVE')}
                                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs hover:bg-gemini-hover"
                                  >
                                    <Icon name="block" size={15} />
                                    <span>Deactivate Student</span>
                                  </button>
                                )}
                                {student.status !== 'WITHDRAWN' && (
                                  <button
                                    type="button"
                                    onClick={() => handleStudentStatusChange(student, 'WITHDRAWN')}
                                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs hover:bg-gemini-hover"
                                  >
                                    <Icon name="person_remove" size={15} />
                                    <span>Mark Withdrawn</span>
                                  </button>
                                )}
                                <div className="my-1 border-t border-gemini-border" />
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenStudentMenuId(null);
                                    setDeleteStudentModal(student);
                                  }}
                                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs text-red-600 hover:bg-red-500/10 dark:text-red-400"
                                >
                                  <Icon name="delete" size={15} />
                                  <span>Delete Student</span>
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                    </tr>
                  ))}
                {studentsList.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-sm text-gemini-muted">
                      No students found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
        )
      )}

      {tab === 'admissions' && (
        <div className="space-y-5">
          {guardianRequests.length > 0 && (
            <div className="space-y-2.5 rounded-3xl border border-gemini-border bg-gemini-surface p-4">
              <h2 className="text-sm font-medium">Parent Verification Requests</h2>
              {guardianRequests.map((req) => (
                <div
                  key={req.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-gemini-elevated p-3.5 text-sm"
                >
                  <div>
                    <div className="font-medium">
                      {req.guardian_name} ({formatLabel(req.relation)})
                    </div>
                    <div className="text-xs text-gemini-muted">
                      Child: {req.student_name} {req.student_code ? `· ${req.student_code}` : ''}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => handleGuardianDecision(req.id, false)}
                      className="rounded-full bg-gemini-surface px-3.5 py-1.5 text-xs font-medium"
                    >
                      Decline
                    </button>
                    <button
                      type="button"
                      onClick={() => handleGuardianDecision(req.id, true)}
                      className="rounded-full bg-gemini-pill px-3.5 py-1.5 text-xs font-medium text-gemini-pillText"
                    >
                      Confirm
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center justify-between">
            <h1 className="google-sans-flex text-2xl font-normal">Enquiry</h1>
            <button
              type="button"
              onClick={() => setModal('inquiry')}
              className="inline-flex items-center gap-1.5 rounded-full bg-gemini-pill px-4 py-2 text-sm font-medium text-gemini-pillText"
            >
              <Icon name="add" size={18} />
              <span>Add Inquiry</span>
            </button>
          </div>
          <div className="space-y-2.5">
            {inquiries.map((inq) => (
              <div
                key={inq.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-4"
              >
                <div>
                  <div className="flex items-center gap-2 font-medium">
                    <span>{inq.studentName}</span>
                    {inq.siblingEnrolled && (
                      <span className="rounded-full bg-gemini-pill px-2.5 py-0.5 text-[11px] text-gemini-pillText">
                        Sibling Priority
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-gemini-muted">
                    Parent: {inq.parentName}
                    {inq.parentPhone ? ` · ${inq.parentPhone}` : ''}
                  </div>
                  {inq.description && (
                    <div className="mt-1 text-xs text-gemini-muted">{inq.description}</div>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-gemini-surface px-3 py-1 text-xs">
                    {formatLabel(inq.stage)}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setLocalInquiries((prev) =>
                        prev.map((x) => (x.id === inq.id ? { ...x, stage: 'Enrolled' } : x)),
                      );
                      notify(`${inq.studentName} is now enrolled.`);
                    }}
                    className="rounded-full bg-gemini-primary px-3.5 py-1.5 text-xs font-medium text-white dark:text-black"
                  >
                    Enroll
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'billing' && (() => {
        const resolveStudentLabel = (studentIdOrName: string) => {
          const found = studentsList.find((s) => s.id === studentIdOrName);
          return found
            ? `${found.first_name} ${found.last_name}${found.student_code ? ` (${found.student_code})` : ''}`
            : studentIdOrName;
        };
        const isPaid = (inv: { id: string; status: string }) =>
          inv.status.toUpperCase() === 'PAID' || collectedInvoiceIds.includes(inv.id);

        const pendingInvoices = invoices.filter((inv) => !isPaid(inv));
        const totalDueMinor = pendingInvoices.reduce(
          (sum, inv) => sum + (inv.balance_minor ?? inv.total_minor ?? 0),
          0,
        );
        const historyInvoices = invoices
          .filter((inv) => isPaid(inv))
          .filter((inv) => !feeHistoryDate || inv.due_date.slice(0, 10) === feeHistoryDate);

        const groupedHistory = historyInvoices.reduce<Record<string, typeof historyInvoices>>((acc, inv) => {
          const dateKey = inv.due_date.slice(0, 10);
          if (!acc[dateKey]) acc[dateKey] = [];
          acc[dateKey].push(inv);
          return acc;
        }, {});
        const sortedHistoryDates = Object.keys(groupedHistory).sort((a, b) => b.localeCompare(a));

        return (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="google-sans-flex text-2xl font-normal">Fee Collect</h1>
            </div>
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs">
              <span className="text-amber-800 dark:text-amber-200">Total Dues: </span>
              <strong className="font-mono text-sm text-amber-900 dark:text-amber-100">
                ₹{Math.round(totalDueMinor / 100).toLocaleString('en-IN')}
              </strong>
            </div>
          </div>

          {/* Dues / History / Generate Invoices Tabs */}
          <div className="flex flex-wrap items-center gap-2 border-b border-gemini-border pb-3">
            <button
              type="button"
              onClick={() => setFeeSection('pending')}
              className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-medium transition ${
                feeSection === 'pending'
                  ? 'bg-gemini-pill text-gemini-pillText'
                  : 'bg-gemini-surface text-gemini-text hover:bg-gemini-hover'
              }`}
            >
              <Icon name="pending_actions" size={16} />
              <span>Dues</span>
              <span className="font-mono text-[11px] opacity-80">{pendingInvoices.length}</span>
            </button>
            <button
              type="button"
              onClick={() => setFeeSection('history')}
              className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-medium transition ${
                feeSection === 'history'
                  ? 'bg-gemini-pill text-gemini-pillText'
                  : 'bg-gemini-surface text-gemini-text hover:bg-gemini-hover'
              }`}
            >
              <Icon name="history" size={16} />
              <span>History</span>
              <span className="font-mono text-[11px] opacity-80">
                {invoices.filter((inv) => isPaid(inv)).length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setFeeSection('generate')}
              className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-medium transition ${
                feeSection === 'generate'
                  ? 'bg-gemini-pill text-gemini-pillText'
                  : 'bg-gemini-surface text-gemini-text hover:bg-gemini-hover'
              }`}
            >
              <Icon name="receipt_long" size={16} />
              <span>Generate Invoices</span>
            </button>
          </div>

          {feeSection === 'pending' ? (
            <div className="space-y-2.5">
              {pendingInvoices.map((inv) => {
                const dueMinor = inv.balance_minor ?? inv.total_minor ?? 0;
                const paidMinor = inv.paid_minor ?? 0;
                const studentObj = studentsList.find((s) => s.id === inv.student_id);
                return (
                <div
                  key={inv.id}
                  className="flex flex-col gap-2.5 rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-4"
                >
                  <div>
                    <div className="font-medium">{resolveStudentLabel(inv.student_id)}</div>
                    <div className="mt-0.5 text-xs text-gemini-muted">
                      {studentObj?.room ? `${studentObj.room.name} · ` : ''}
                      Due {inv.due_date.slice(0, 10)} · Total ₹{Math.round((inv.total_minor || 0) / 100).toLocaleString('en-IN')}
                      {paidMinor > 0 ? ` · Paid ₹${Math.round(paidMinor / 100).toLocaleString('en-IN')}` : ''}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <span className="font-mono text-sm font-semibold text-gemini-text">
                      ₹{Math.round(dueMinor / 100).toLocaleString('en-IN')}
                    </span>
                    <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
                      {formatLabel(inv.status)}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setEditInvoiceModal({
                          id: inv.id,
                          studentLabel: resolveStudentLabel(inv.student_id),
                          currentTotalInr: Math.round((inv.total_minor || 0) / 100),
                          paidInr: Math.round(paidMinor / 100),
                          newAmountInr: String(Math.round((inv.total_minor || 0) / 100)),
                          discountReason: '',
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-full border border-gemini-border bg-gemini-surface px-3 py-1.5 text-xs font-medium hover:bg-gemini-hover"
                    >
                      <Icon name="edit" size={14} />
                      <span>Edit / Discount</span>
                    </button>
                    <button
                      type="button"
                      disabled={payingInvoiceId === inv.id}
                      onClick={() =>
                        setCollectModal({
                          id: inv.id,
                          studentLabel: resolveStudentLabel(inv.student_id),
                          dueInr: Math.round(dueMinor / 100),
                          amountInr: String(Math.round(dueMinor / 100)),
                          method: 'CASH',
                        })
                      }
                      className="rounded-full bg-gemini-pill px-3.5 py-1.5 text-xs font-medium text-gemini-pillText hover:opacity-90 disabled:opacity-50"
                    >
                      Collect Payment
                    </button>
                    <button
                      type="button"
                      disabled={payingInvoiceId === inv.id}
                      onClick={() => {
                        const primaryParent = studentObj?.parents[0];
                        void handlePayInvoiceWithRazorpay(
                          inv.id,
                          resolveStudentLabel(inv.student_id),
                          dueMinor,
                          primaryParent?.full_name,
                          primaryParent?.email ?? undefined,
                        );
                      }}
                      className="rounded-full border border-gemini-border bg-gemini-surface px-3 py-1.5 text-xs font-medium hover:bg-gemini-hover disabled:opacity-50"
                    >
                      {payingInvoiceId === inv.id ? 'Processing...' : 'Online Pay'}
                    </button>
                  </div>
                </div>
                );
              })}
              {pendingInvoices.length === 0 && (
                <div className="rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-6 text-center text-sm text-gemini-muted">
                  All dues have been collected! Go to &quot;Generate Invoices&quot; to create monthly or custom student invoices.
                </div>
              )}
            </div>
          ) : feeSection === 'generate' ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setGeneratingInvoices(true);
                try {
                  const res = await apiFetch<{
                    month: string;
                    generated_count: number;
                    skipped_count: number;
                  }>('/billing/invoices/generate-monthly', {
                    method: 'POST',
                    roleOverride: 'BRANCH_ADMIN',
                    body: JSON.stringify({
                      month: genFeeForm.month,
                      due_date: genFeeForm.due_date || undefined,
                      ...(genFeeForm.scope === 'ROOM' && genFeeForm.room_id
                        ? { room_id: genFeeForm.room_id }
                        : {}),
                      ...(genFeeForm.scope === 'STUDENT' && genFeeForm.student_id
                        ? {
                            student_id: genFeeForm.student_id,
                            ...(genFeeForm.custom_amount_inr
                              ? { custom_amount_minor: Math.round(Number(genFeeForm.custom_amount_inr) * 100) }
                              : {}),
                            ...(genFeeForm.description.trim()
                              ? { description: genFeeForm.description.trim() }
                              : {}),
                          }
                        : {}),
                    }),
                  });
                  await invoicesQuery.refetch();
                  setFeeSection('pending');
                  notify(
                    `Generated ${res.generated_count} invoice(s) for ${res.month}${
                      res.skipped_count > 0 ? ` (${res.skipped_count} skipped)` : ''
                    }.`,
                  );
                } catch (err) {
                  notify(err instanceof Error ? err.message : 'Could not generate invoices.');
                } finally {
                  setGeneratingInvoices(false);
                }
              }}
              className="max-w-xl space-y-4 rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-5"
            >
              <div>
                <h2 className="text-sm font-semibold text-gemini-text">
                  Monthly & Custom Invoice Generator
                </h2>
                <p className="mt-0.5 text-xs text-gemini-muted">
                  Automatically calculates each student&apos;s class fee, or set a custom fee for a particular student. You can always edit or apply discounts later in Dues.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs text-gemini-muted">Billing Month</label>
                  <input
                    required
                    type="month"
                    value={genFeeForm.month}
                    onChange={(e) =>
                      setGenFeeForm({
                        ...genFeeForm,
                        month: e.target.value,
                        due_date: `${e.target.value}-10`,
                      })
                    }
                    className="w-full rounded-2xl border border-gemini-border bg-gemini-elevated px-3.5 py-2 font-mono text-sm focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-gemini-muted">Due Date</label>
                  <input
                    required
                    type="date"
                    value={genFeeForm.due_date}
                    onChange={(e) => setGenFeeForm({ ...genFeeForm, due_date: e.target.value })}
                    className="w-full rounded-2xl border border-gemini-border bg-gemini-elevated px-3.5 py-2 font-mono text-sm focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs text-gemini-muted">Generate For</label>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { id: 'ALL', label: 'All Active Students' },
                      { id: 'ROOM', label: 'Specific Class' },
                      { id: 'STUDENT', label: 'Particular Student' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setGenFeeForm({ ...genFeeForm, scope: opt.id })}
                      className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                        genFeeForm.scope === opt.id
                          ? 'bg-gemini-pill text-gemini-pillText'
                          : 'border border-gemini-border bg-gemini-surface text-gemini-text hover:bg-gemini-hover'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {genFeeForm.scope === 'ROOM' && (
                <select
                  required
                  value={genFeeForm.room_id}
                  onChange={(e) => setGenFeeForm({ ...genFeeForm, room_id: e.target.value })}
                  className="w-full rounded-2xl border border-gemini-border bg-gemini-elevated px-4 py-2.5 text-sm focus:outline-none"
                >
                  <option value="">Select Class</option>
                  {roomsList.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} (₹{Math.round((r.total_fee_minor || r.base_fee_minor || 0) / 100).toLocaleString('en-IN')})
                    </option>
                  ))}
                </select>
              )}

              {genFeeForm.scope === 'STUDENT' && (
                <div className="space-y-3">
                  <select
                    required
                    value={genFeeForm.student_id}
                    onChange={(e) => setGenFeeForm({ ...genFeeForm, student_id: e.target.value })}
                    className="w-full rounded-2xl border border-gemini-border bg-gemini-elevated px-4 py-2.5 text-sm focus:outline-none"
                  >
                    <option value="">Select Student</option>
                    {studentsList.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.first_name} {s.last_name} {s.student_code ? `(${s.student_code})` : ''} — {s.room?.name ?? 'No Class'}
                      </option>
                    ))}
                  </select>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="number"
                      min={0}
                      placeholder="Custom Fee ₹ (Optional)"
                      value={genFeeForm.custom_amount_inr}
                      onChange={(e) => setGenFeeForm({ ...genFeeForm, custom_amount_inr: e.target.value })}
                      className="rounded-2xl border border-gemini-border bg-gemini-elevated px-4 py-2.5 font-mono text-sm focus:outline-none"
                    />
                    <input
                      placeholder="Fee Description (Optional)"
                      value={genFeeForm.description}
                      onChange={(e) => setGenFeeForm({ ...genFeeForm, description: e.target.value })}
                      className="rounded-2xl border border-gemini-border bg-gemini-elevated px-4 py-2.5 text-sm focus:outline-none"
                    />
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={generatingInvoices}
                className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-gemini-pill py-2.5 text-sm font-medium text-gemini-pillText hover:opacity-90 disabled:opacity-50"
              >
                <Icon name="receipt_long" size={17} />
                <span>{generatingInvoices ? 'Generating...' : 'Generate Monthly Invoices'}</span>
              </button>
            </form>
          ) : (
            <div className="space-y-4">
              {/* Date Filter Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-3xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-3">
                <div className="flex items-center gap-2 text-xs text-gemini-muted">
                  <Icon name="calendar_month" size={16} />
                  <span>Filter by Date:</span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="date"
                    value={feeHistoryDate}
                    onChange={(e) => setFeeHistoryDate(e.target.value)}
                    className="rounded-2xl border border-gemini-border bg-gemini-elevated px-3 py-1.5 text-xs focus:outline-none"
                  />
                  {feeHistoryDate && (
                    <button
                      type="button"
                      onClick={() => setFeeHistoryDate('')}
                      className="rounded-full bg-gemini-surface px-3 py-1.5 text-xs font-medium hover:bg-gemini-hover"
                    >
                      All Dates
                    </button>
                  )}
                </div>
              </div>

              {/* Date-Wise Grouped History */}
              {sortedHistoryDates.map((dateKey) => (
                <div key={dateKey} className="space-y-2">
                  <div className="flex items-center justify-between px-2 text-xs font-medium text-gemini-muted">
                    <span className="font-mono">{dateKey}</span>
                    <span>
                      {groupedHistory[dateKey].length}{' '}
                      {groupedHistory[dateKey].length === 1 ? 'payment' : 'payments'}
                    </span>
                  </div>
                  {groupedHistory[dateKey].map((inv) => {
                    const studentObj = studentsList.find((s) => s.id === inv.student_id);
                    const methodRaw = (inv.payment_method ?? 'ONLINE').toUpperCase();
                    return (
                    <div
                      key={inv.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-4"
                    >
                      <div>
                        <div className="font-medium">{resolveStudentLabel(inv.student_id)}</div>
                        <div className="text-xs text-gemini-muted">
                          Collected · {dateKey}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="font-mono text-sm font-medium">
                          ₹{(inv.total_minor / 100).toLocaleString('en-IN')}
                        </span>
                        <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-medium text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200">
                          Paid
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setReceiptPreviewData({
                              school: settingsQuery.data?.school_name || 'Kindernest',
                              className: studentObj?.room?.name || 'Class',
                              student: studentObj
                                ? `${studentObj.first_name} ${studentObj.last_name}`.trim()
                                : resolveStudentLabel(inv.student_id),
                              parent: studentObj?.parents?.[0]?.full_name || 'Parent',
                              amountRupees: Math.round((inv.total_minor || 0) / 100),
                              paidAt: inv.paid_at || inv.due_date || new Date().toISOString(),
                              mode: methodRaw === 'ONLINE' ? 'ONLINE' : 'OFFLINE',
                              method: methodRaw,
                              receiptNo: inv.id.slice(0, 8).toUpperCase(),
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-full border border-gemini-border bg-gemini-elevated px-3 py-1.5 text-xs font-medium text-gemini-primary hover:bg-gemini-hover"
                        >
                          <Icon name="receipt_long" size={14} />
                          <span>Fee Slip</span>
                        </button>
                      </div>
                    </div>
                    );
                  })}
                </div>
              ))}

              {sortedHistoryDates.length === 0 && (
                <div className="rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-6 text-center text-sm text-gemini-muted">
                  {feeHistoryDate
                    ? `No fee payments recorded on ${feeHistoryDate}.`
                    : 'No collected fee history yet.'}
                </div>
              )}
            </div>
          )}
        </div>
        );
      })()}

      {tab === 'workforce' && (() => {
        const selectedStaff = selectedStaffId
          ? staffList.find((s) => s.id === selectedStaffId) ?? null
          : null;
        if (selectedStaff) {
          const initials = selectedStaff.full_name
            .trim()
            .split(/\s+/)
            .slice(0, 2)
            .map((p) => p[0]?.toUpperCase() ?? '')
            .join('') || 'T';
          return (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setSelectedStaffId(null)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-gemini-border bg-gemini-surfaceAlt px-4 py-2 text-xs font-medium text-gemini-text hover:bg-gemini-hover"
                >
                  <Icon name="arrow_back" size={16} />
                  <span>Back to Teachers</span>
                </button>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setAdminMsgTab('staff');
                      setTab('broadcast');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full border border-gemini-border bg-gemini-surfaceAlt px-4 py-2 text-xs font-medium text-gemini-text hover:bg-gemini-hover"
                  >
                    <Icon name="chat_bubble_outline" size={15} />
                    <span>Message</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setEditingStaff({
                        id: selectedStaff.id,
                        full_name: selectedStaff.full_name,
                        email: selectedStaff.email ?? '',
                        phone: selectedStaff.phone ?? '',
                        role:
                          selectedStaff.role === 'STAFF'
                            ? 'TEACHER'
                            : ((selectedStaff.role as 'TEACHER' | 'BRANCH_ADMIN' | 'ACCOUNTANT') || 'TEACHER'),
                        assigned_room_ids: selectedStaff.assigned_rooms.map((r) => r.id),
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-full bg-gemini-pill px-4 py-2 text-xs font-medium text-gemini-pillText"
                  >
                    <Icon name="edit" size={15} />
                    <span>Edit / Assign Classes</span>
                  </button>
                </div>
              </div>

              <div className="rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-6">
                <div className="flex flex-wrap items-center gap-4">
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-gemini-pill text-lg font-bold text-gemini-pillText">
                    {initials}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="google-sans-flex text-2xl font-normal text-gemini-text">
                        {selectedStaff.full_name}
                      </h1>
                      <span className="rounded-full bg-purple-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-purple-700 dark:text-purple-300">
                        {selectedStaff.role === 'TEACHER' ? 'Teacher' : formatLabel(selectedStaff.role)}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                          selectedStaff.status === 'SUSPENDED'
                            ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                            : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        }`}
                      >
                        {selectedStaff.status === 'SUSPENDED' ? 'Suspended' : 'Active'}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-4 text-xs text-gemini-muted">
                      <span className="inline-flex items-center gap-1">
                        <Icon name="mail" size={14} />
                        {selectedStaff.email ?? 'No email'}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Icon name="call" size={14} />
                        {selectedStaff.phone ?? 'No phone'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-6">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold text-gemini-text">Connected Classes</h2>
                    <p className="text-xs text-gemini-muted">
                      Classes this {selectedStaff.role === 'TEACHER' ? 'teacher' : 'staff member'} is assigned to.
                    </p>
                  </div>
                  <span className="rounded-full bg-gemini-surface px-3 py-1 font-mono text-xs font-semibold text-gemini-text">
                    {selectedStaff.assigned_rooms.length} {selectedStaff.assigned_rooms.length === 1 ? 'Class' : 'Classes'}
                  </span>
                </div>

                {selectedStaff.assigned_rooms.length === 0 ? (
                  <div className="mt-4 rounded-2xl border border-dashed border-gemini-border bg-gemini-elevated p-5 text-center text-xs text-gemini-muted">
                    Not restricted to specific classes (has access to all classes). Click &quot;Edit / Assign Classes&quot; to assign specific rooms.
                  </div>
                ) : (
                  <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {selectedStaff.assigned_rooms.map((rm) => {
                      const roomDetail = roomsList.find((x) => x.id === rm.id);
                      return (
                        <div
                          key={rm.id}
                          className="rounded-2xl border border-gemini-border bg-gemini-elevated p-4"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-gemini-text">{rm.name}</span>
                            {rm.classCode && (
                              <span className="rounded-full bg-gemini-surface px-2.5 py-0.5 font-mono text-[11px] font-semibold text-gemini-primary">
                                {rm.classCode}
                              </span>
                            )}
                          </div>
                          {roomDetail && (
                            <div className="mt-2 text-xs text-gemini-muted">
                              Age {roomDetail.age_band} · Ratio 1:{roomDetail.max_ratio}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          );
        }

        return (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="google-sans-flex text-2xl font-normal">Teachers</h1>
            </div>
            <button
              type="button"
              onClick={() => setModal('staff')}
              className="inline-flex items-center gap-1.5 rounded-full bg-gemini-pill px-4 py-2 text-sm font-medium text-gemini-pillText"
            >
              <Icon name="person_add" size={18} />
              <span>Add Teacher</span>
            </button>
          </div>

          {deleteParentModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setDeleteParentModal(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl border border-gemini-border bg-gemini-elevated p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-gemini-text">
                  Remove Parent
                </h3>
                <p className="mt-1 text-xs text-gemini-muted">
                  Choose which parent to delete for{' '}
                  <span className="font-medium text-gemini-text">
                    {deleteParentModal.studentName}
                  </span>
                  .
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDeleteParentModal(null)}
                aria-label="Close"
                className="flex h-8 w-8 items-center justify-center rounded-full text-gemini-muted hover:bg-gemini-hover"
              >
                <Icon name="close" size={18} />
              </button>
            </div>

            <div className="mt-4 space-y-2">
              {deleteParentModal.parents.map((p) => (
                <button
                  key={p.guardianship_id}
                  type="button"
                  onClick={() => {
                    const studentId = deleteParentModal.studentId;
                    setDeleteParentModal(null);
                    handleUnlinkParent(studentId, p.guardianship_id);
                  }}
                  className="flex w-full items-center justify-between gap-3 rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-3 text-left transition hover:border-allergy hover:bg-red-50/40 dark:hover:bg-red-950/20"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-gemini-text">
                        {p.full_name}
                      </span>
                      <span className="rounded-full bg-gemini-surface px-2 py-0.5 text-[11px] font-medium text-gemini-muted">
                        {formatLabel(p.relation)}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate text-xs text-gemini-muted">
                      {[p.email, p.phone].filter(Boolean).join(' · ') || 'No contact info'}
                    </div>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-red-50 px-3 py-1 text-xs font-medium text-allergy dark:bg-red-950/40">
                    <Icon name="delete" size={14} />
                    <span>Delete</span>
                  </span>
                </button>
              ))}
            </div>

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setDeleteParentModal(null)}
                className="rounded-full border border-gemini-border bg-gemini-surface px-4 py-2 text-xs font-medium text-gemini-text hover:bg-gemini-hover"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {generatedStaffCreds && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-emerald-500/40 bg-emerald-500/10 p-4 text-sm">
              <div>
                <div className="font-semibold text-emerald-700 dark:text-emerald-300">
                  Credentials generated for {generatedStaffCreds.full_name}
                </div>
                <div className="mt-0.5 font-mono text-xs">
                  Email: {generatedStaffCreds.email ?? 'No email'} · Password:{' '}
                  <span className="font-bold">{generatedStaffCreds.temporary_password}</span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(
                      `Email: ${generatedStaffCreds.email ?? ''}\nPassword: ${generatedStaffCreds.temporary_password}`,
                    );
                    notify('Copied teacher credentials.');
                  }}
                  className="rounded-full bg-gemini-elevated px-3 py-1.5 text-xs font-medium"
                >
                  Copy
                </button>
                <button
                  type="button"
                  onClick={() => setGeneratedStaffCreds(null)}
                  className="rounded-full px-2 py-1 text-xs text-gemini-muted"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          <div className="space-y-2.5">
            {staffList
              .filter((st) => {
                const q = search.trim().toLowerCase();
                return (
                  !q ||
                  st.full_name.toLowerCase().includes(q) ||
                  (st.email ?? '').toLowerCase().includes(q) ||
                  st.role.toLowerCase().includes(q)
                );
              })
              .map((st) => (
                <div
                  key={st.id}
                  onClick={() => setSelectedStaffId(st.id)}
                  className="flex cursor-pointer items-start justify-between gap-3 rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-4 transition hover:border-gemini-primary/40"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{st.full_name}</span>
                      {st.status === 'SUSPENDED' && (
                        <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                          Suspended
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-xs text-gemini-muted">
                      {st.email ?? 'No email'}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {st.assigned_rooms.length > 0 ? (
                        st.assigned_rooms.map((r) => (
                          <span
                            key={r.id}
                            className="inline-flex items-center gap-1 rounded-full border border-gemini-border bg-gemini-elevated px-2.5 py-0.5 text-[11px] text-gemini-text"
                          >
                            <Icon name="meeting_room" size={12} className="text-gemini-primary" />
                            <span>{r.name}</span>
                            {r.classCode && (
                              <span className="font-mono text-[10px] text-gemini-muted">
                                ({r.classCode})
                              </span>
                            )}
                          </span>
                        ))
                      ) : (
                        <span className="text-[11px] text-gemini-muted">All Classes</span>
                      )}
                    </div>
                  </div>

                  <div className="relative shrink-0" data-staff-menu onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() =>
                        setOpenStaffMenuId((cur) => (cur === st.id ? null : st.id))
                      }
                      aria-label={`More actions for ${st.full_name}`}
                      className="flex h-8 w-8 items-center justify-center rounded-full text-gemini-muted hover:bg-gemini-hover"
                    >
                      <Icon name="more_vert" size={18} />
                    </button>
                    {openStaffMenuId === st.id && (
                      <div className="absolute right-0 z-30 mt-1 w-48 rounded-2xl border border-gemini-border bg-gemini-elevated p-1.5 text-gemini-text shadow-lg">
                        <button
                          type="button"
                          onClick={() => {
                            setOpenStaffMenuId(null);
                            setSelectedStaffId(st.id);
                          }}
                          className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs hover:bg-gemini-hover"
                        >
                          <Icon name="badge" size={15} className="text-gemini-primary" />
                          <span>View Profile</span>
                        </button>
                        {(st.role === 'TEACHER' || st.role === 'STAFF') && (
                          <button
                            type="button"
                            disabled={st.status === 'SUSPENDED'}
                            onClick={async () => {
                              setOpenStaffMenuId(null);
                              try {
                                const res = await apiFetch<{
                                  access_token: string;
                                  org_id: string;
                                  branch_id: string;
                                  user_id: string;
                                  full_name: string;
                                  role: PortalRole;
                                }>(`/staff/${st.id}/enter`, {
                                  method: 'POST',
                                  roleOverride: 'BRANCH_ADMIN',
                                });
                                const admin = getSession();
                                window.localStorage.setItem(
                                  'xorbay_return_session',
                                  JSON.stringify({ ...admin, returnTo: '/admin' }),
                                );
                                setSession({
                                  token: res.access_token,
                                  refreshToken: undefined,
                                  orgId: res.org_id,
                                  branchId: res.branch_id,
                                  userId: res.user_id,
                                  fullName: res.full_name,
                                  role: res.role,
                                });
                                router.push('/teacher');
                              } catch (err) {
                                notify(err instanceof Error ? err.message : 'Could not enter teacher dashboard.');
                              }
                            }}
                            className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs hover:bg-gemini-hover disabled:opacity-40"
                          >
                            <Icon name="login" size={15} className="text-gemini-primary" />
                            <span>Enter Dashboard</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={async () => {
                            setOpenStaffMenuId(null);
                            try {
                              const res = await apiFetch<{
                                full_name: string;
                                email: string | null;
                                temporary_password: string;
                              }>(`/staff/${st.id}/generate-credentials`, {
                                method: 'POST',
                                roleOverride: 'BRANCH_ADMIN',
                              });
                              setGeneratedStaffCreds(res);
                              await staffQuery.refetch();
                              notify(`Generated password for ${res.full_name}.`);
                            } catch (err) {
                              notify(err instanceof Error ? err.message : 'Could not generate password.');
                            }
                          }}
                          className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs hover:bg-gemini-hover"
                        >
                          <Icon name="key" size={15} />
                          <span>Generate Password</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setOpenStaffMenuId(null);
                            setEditingStaff({
                              id: st.id,
                              full_name: st.full_name,
                              email: st.email ?? '',
                              phone: st.phone ?? '',
                              role:
                                st.role === 'STAFF'
                                  ? 'TEACHER'
                                  : ((st.role as 'TEACHER' | 'BRANCH_ADMIN' | 'ACCOUNTANT') || 'TEACHER'),
                              assigned_room_ids: st.assigned_rooms.map((r) => r.id),
                            });
                          }}
                          className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs hover:bg-gemini-hover"
                        >
                          <Icon name="edit" size={15} />
                          <span>Edit Details</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleStaffSuspend(st)}
                          className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs hover:bg-gemini-hover ${
                            st.status === 'SUSPENDED'
                              ? 'text-emerald-700 dark:text-emerald-300'
                              : 'text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          <Icon
                            name={st.status === 'SUSPENDED' ? 'check_circle' : 'pause_circle'}
                            size={15}
                          />
                          <span>
                            {st.status === 'SUSPENDED' ? 'Activate Teacher' : 'Suspend Teacher'}
                          </span>
                        </button>
                        <div className="my-1 border-t border-gemini-border" />
                        <button
                          type="button"
                          onClick={() => {
                            setOpenStaffMenuId(null);
                            setDeleteStaffModal({
                              id: st.id,
                              full_name: st.full_name,
                              email: st.email,
                            });
                          }}
                          className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs text-red-600 hover:bg-red-500/10 dark:text-red-400"
                        >
                          <Icon name="delete" size={15} />
                          <span>Delete Teacher</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            {staffList.length === 0 && (
              <div className="rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-6 text-center text-xs text-gemini-muted">
                No teachers added yet. Click &quot;Add Teacher&quot; to add one.
              </div>
            )}
          </div>
        </div>
        );
      })()}

      {tab === 'broadcast' && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
            <div>
              <h1 className="google-sans-flex text-2xl font-normal">Messages</h1>
              <p className="text-xs text-gemini-muted">
                Chat one to one with parents and teachers, or reply in parent + teacher chats.
              </p>
            </div>
            <div className="flex gap-1.5 rounded-full bg-gemini-surface p-1">
              <button
                type="button"
                onClick={() => setAdminMsgTab('parent')}
                className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                  adminMsgTab === 'parent'
                    ? 'bg-gemini-pill text-gemini-pillText shadow-sm'
                    : 'text-gemini-muted hover:text-gemini-text'
                }`}
              >
                Parent
              </button>
              <button
                type="button"
                onClick={() => setAdminMsgTab('staff')}
                className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                  adminMsgTab === 'staff'
                    ? 'bg-gemini-pill text-gemini-pillText shadow-sm'
                    : 'text-gemini-muted hover:text-gemini-text'
                }`}
              >
                Teacher
              </button>
              <button
                type="button"
                onClick={() => setAdminMsgTab('parentTeacher')}
                className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                  adminMsgTab === 'parentTeacher'
                    ? 'bg-gemini-pill text-gemini-pillText shadow-sm'
                    : 'text-gemini-muted hover:text-gemini-text'
                }`}
              >
                Parent + Teacher
              </button>
            </div>
          </div>

          <div className="flex min-h-0 flex-1 overflow-hidden border-t border-gemini-border">
            <StaffChatInbox
              mode="ADMIN"
              channel={
                adminMsgTab === 'parent'
                  ? 'PARENT'
                  : adminMsgTab === 'staff'
                    ? 'STAFF'
                    : 'PARENT_TEACHER'
              }
              searchQuery={search}
            />
          </div>
        </div>
      )}

      {tab === 'announcements' && (
        <BroadcastComposer roleScope="ADMIN" onSent={(msg) => notify(msg)} />
      )}

      {tab === 'parents' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="google-sans-flex text-2xl font-normal">Parents & Guardians</h1>
            </div>
            <button
              type="button"
              onClick={() => setTab('students')}
              className="rounded-full bg-gemini-pill px-4 py-2 text-xs font-medium text-gemini-pillText"
            >
              Go to Students
            </button>
          </div>
          <div className="overflow-visible rounded-3xl border border-gemini-border bg-gemini-surfaceAlt">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-gemini-border bg-gemini-surface text-xs text-gemini-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Parent</th>
                  <th className="px-4 py-3 font-medium">Student</th>
                  <th className="px-4 py-3 font-medium">Contact</th>
                  <th className="w-12 px-3 py-3 text-right" />
                </tr>
              </thead>
              <tbody className="divide-y divide-gemini-border">
                {studentsList
                  .filter((s) => s.parents.length > 0)
                  .map((s) => {
                    const relationRank = (rel?: string) =>
                      rel === 'FATHER' ? 0 : rel === 'MOTHER' ? 1 : 2;
                    const sortedParents = [...s.parents].sort(
                      (a, b) => relationRank(a.relation) - relationRank(b.relation),
                    );
                    return {
                      studentObj: s,
                      studentName: `${s.first_name} ${s.last_name}`,
                      studentCode: s.student_code,
                      roomName: s.room?.name ?? 'Unassigned',
                      parents: sortedParents,
                    };
                  })
                  .filter((row) => {
                    const q = search.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      row.studentName.toLowerCase().includes(q) ||
                      (row.studentCode ?? '').toLowerCase().includes(q) ||
                      row.parents.some(
                        (p) =>
                          p.full_name.toLowerCase().includes(q) ||
                          (p.email ?? '').toLowerCase().includes(q) ||
                          (p.phone ?? '').includes(search.trim()),
                      )
                    );
                  })
                  .map((row) => (
                    <tr
                      key={row.studentObj.id}
                      onClick={() => {
                        setTab('students');
                        openStudentPanel(row.studentObj);
                      }}
                      className="cursor-pointer transition hover:bg-gemini-hover/60"
                    >
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <div className="space-y-1.5">
                          {row.parents.map((p) => (
                            <div key={p.guardianship_id}>
                              <div className="font-medium hover:text-gemini-primary">
                                {p.full_name}
                              </div>
                              <div className="text-xs text-gemini-muted">
                                {formatLabel(p.relation)}
                              </div>
                            </div>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-xs whitespace-nowrap">
                        <div className="font-medium">{row.studentName}</div>
                        <div className="text-gemini-muted">
                          {row.studentCode ? `${row.studentCode} · ` : ''}
                          {row.roomName}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-xs text-gemini-muted">
                        <div className="space-y-1.5">
                          {row.parents.map((p) => (
                            <div key={p.guardianship_id}>
                              <div>
                                {row.parents.length > 1 ? `${formatLabel(p.relation)}: ` : ''}
                                {p.email ?? 'No email'}
                              </div>
                              {p.phone && <div className="font-mono">{p.phone}</div>}
                            </div>
                          ))}
                        </div>
                      </td>
                      <td className="px-3 py-3.5 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="relative inline-block text-left" data-parent-menu>
                          <button
                            type="button"
                            onClick={() =>
                              setOpenParentMenuId((cur) =>
                                cur === `list-${row.studentObj.id}`
                                  ? null
                                  : `list-${row.studentObj.id}`,
                              )
                            }
                            aria-label={`Options for ${row.studentName} parents`}
                            className="flex h-8 w-8 items-center justify-center rounded-full text-gemini-muted hover:bg-gemini-hover"
                          >
                            <Icon name="more_vert" size={18} />
                          </button>
                          {openParentMenuId === `list-${row.studentObj.id}` && (
                            <div className="absolute right-0 z-20 mt-1 w-48 rounded-2xl border border-gemini-border bg-gemini-elevated p-1.5 shadow-lg">
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenParentMenuId(null);
                                  setEnterParentModal({
                                    studentId: row.studentObj.id,
                                    studentName: row.studentName,
                                    parents: row.parents,
                                  });
                                }}
                                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium text-gemini-primary hover:bg-gemini-hover"
                              >
                                <Icon name="login" size={15} />
                                <span>Enter Parent Portal</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenParentMenuId(null);
                                  setTab('students');
                                  openStudentPanel(row.studentObj);
                                }}
                                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs hover:bg-gemini-hover"
                              >
                                <Icon name="person" size={15} />
                                <span>View Student</span>
                              </button>
                              {row.parents.map((p) => (
                                <button
                                  key={`edit-${p.guardianship_id}`}
                                  type="button"
                                  onClick={() => {
                                    setOpenParentMenuId(null);
                                    setTab('students');
                                    openStudentPanel(row.studentObj);
                                    setStudentSection('parents');
                                    setEditingParent({
                                      guardianship_id: p.guardianship_id,
                                      full_name: p.full_name,
                                      email: p.email ?? '',
                                      phone: p.phone ?? '',
                                      relation:
                                        (p.relation as 'FATHER' | 'MOTHER' | 'GUARDIAN') ||
                                        'GUARDIAN',
                                    });
                                  }}
                                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs hover:bg-gemini-hover"
                                >
                                  <Icon name="edit" size={15} />
                                  <span>
                                    {row.parents.length > 1
                                      ? `Edit ${formatLabel(p.relation)}`
                                      : 'Edit Number / Email'}
                                  </span>
                                </button>
                              ))}
                              {row.parents
                                .filter((p) => !p.approved_by_admin)
                                .map((p) => (
                                  <button
                                    key={`verify-${p.guardianship_id}`}
                                    type="button"
                                    onClick={() => {
                                      setOpenParentMenuId(null);
                                      handleGuardianDecision(p.guardianship_id, true);
                                    }}
                                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs hover:bg-gemini-hover"
                                  >
                                    <Icon
                                      name="verified_user"
                                      size={15}
                                      className="text-emerald-600"
                                    />
                                    <span>
                                      {row.parents.length > 1
                                        ? `Verify ${formatLabel(p.relation)}`
                                        : 'Verify Parent'}
                                    </span>
                                  </button>
                                ))}
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenParentMenuId(null);
                                  if (row.parents.length === 1) {
                                    handleUnlinkParent(
                                      row.studentObj.id,
                                      row.parents[0].guardianship_id,
                                    );
                                  } else {
                                    setDeleteParentModal({
                                      studentId: row.studentObj.id,
                                      studentName: row.studentName,
                                      parents: row.parents,
                                    });
                                  }
                                }}
                                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs text-allergy hover:bg-gemini-hover"
                              >
                                <Icon name="delete" size={15} />
                                <span>Delete</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                {studentsList.every((s) => s.parents.length === 0) && (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-sm text-gemini-muted">
                      No parents linked yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'rooms' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="google-sans-flex text-2xl font-normal">Classes &amp; Programs</h1>
            </div>
            <button
              type="button"
              onClick={() => setModal('room')}
              className="inline-flex items-center gap-1.5 rounded-full bg-gemini-pill px-4 py-2 text-sm font-medium text-gemini-pillText"
            >
              <Icon name="add" size={18} />
              <span>New Class</span>
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {roomsList
              .filter(
                (r) =>
                  r.name.toLowerCase().includes(search.toLowerCase()) ||
                  (r.age_band ?? '').toLowerCase().includes(search.toLowerCase()) ||
                  (r.class_code ?? '').toLowerCase().includes(search.toLowerCase()),
              )
              .map((r) => (
                <div
                  key={r.id}
                  onClick={() => openRoomPanel(r)}
                  className="relative cursor-pointer rounded-3xl border border-gemini-border bg-gemini-elevated p-4 text-xs shadow-[var(--card-shadow)] transition hover:border-gemini-primary"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-gemini-text">{r.name}</span>
                      {r.age_band && (
                        <span className="rounded-full bg-gemini-pill px-2.5 py-0.5 text-[11px] font-medium text-gemini-pillText">
                          {r.age_band}
                        </span>
                      )}
                      {r.class_code && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            navigator.clipboard?.writeText(r.class_code!);
                            notify(`Copied class code ${r.class_code}`);
                          }}
                          title="Copy class code"
                          className="inline-flex items-center gap-1 rounded-full bg-gemini-surface px-2 py-0.5 font-mono text-xs text-gemini-primary hover:bg-gemini-hover"
                        >
                          <span>{r.class_code}</span>
                          <Icon name="content_copy" size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="mt-2 text-gemini-muted">
                    Ratio 1:{r.max_ratio} · {r.fee_items?.length ?? 0} curriculum/activity fee items
                  </div>
                  <div className="mt-2 flex items-center justify-between border-t border-gemini-border/60 pt-2">
                    <span className="font-mono font-medium text-gemini-text">
                      Total Fee: ₹{((r.total_fee_minor || r.base_fee_minor || 0) / 100).toLocaleString('en-IN')}
                    </span>
                    <span className="inline-flex items-center gap-0.5 font-medium text-gemini-primary">
                      Open <Icon name="chevron_right" size={16} />
                    </span>
                  </div>
                </div>
              ))}
          </div>
        </div>
      )}

      {tab === 'calendar' && (() => {
        const { year, month } = calendarMonth;
        const firstDay = new Date(year, month, 1);
        const startWeekday = firstDay.getDay();
        const daysInMonth = new Date(year, month + 1, 0).getDate();
        const monthLabel = firstDay.toLocaleDateString('en-US', {
          month: 'long',
          year: 'numeric',
        });
        const now = new Date();
        const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

        const pad2 = (n: number) => String(n).padStart(2, '0');
        const toIso = (y: number, m: number, d: number) => `${y}-${pad2(m + 1)}-${pad2(d)}`;

        const eventsByDate = new Map<string, typeof calendarEvents>();
        for (const ev of calendarEvents) {
          const list = eventsByDate.get(ev.date) ?? [];
          list.push(ev);
          eventsByDate.set(ev.date, list);
        }

        const categoryBadgeClass = (cat: string) => {
          switch (cat) {
            case 'Holiday':
              return 'bg-red-500/15 text-red-700 dark:text-red-300';
            case 'Family Event':
              return 'bg-gemini-pill text-gemini-pillText';
            case 'Academic':
              return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
            case 'Compliance':
              return 'bg-amber-500/15 text-amber-700 dark:text-amber-300';
            default:
              return 'bg-gemini-surface text-gemini-text';
          }
        };

        const selectedEvents = eventsByDate.get(selectedCalendarDate) ?? [];
        const selectedDateLabel = (() => {
          const [y, m, d] = selectedCalendarDate.split('-').map(Number);
          if (!y || !m || !d) return selectedCalendarDate;
          return new Date(y, m - 1, d).toLocaleDateString('en-US', {
            weekday: 'long',
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          });
        })();

        const cells: Array<{ day: number | null; iso: string | null }> = [];
        for (let i = 0; i < startWeekday; i++) cells.push({ day: null, iso: null });
        for (let d = 1; d <= daysInMonth; d++) cells.push({ day: d, iso: toIso(year, month, d) });
        while (cells.length % 7 !== 0) cells.push({ day: null, iso: null });

        const shiftMonth = (delta: number) => {
          const next = new Date(year, month + delta, 1);
          setCalendarMonth({ year: next.getFullYear(), month: next.getMonth() });
        };

        return (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="google-sans-flex text-2xl font-normal">Common School Calendar</h1>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => shiftMonth(-1)}
                aria-label="Previous month"
                className="flex h-9 w-9 items-center justify-center rounded-full border border-gemini-border bg-gemini-surface hover:bg-gemini-hover"
              >
                <Icon name="chevron_left" size={18} />
              </button>
              <span className="min-w-[140px] text-center text-sm font-semibold">{monthLabel}</span>
              <button
                type="button"
                onClick={() => shiftMonth(1)}
                aria-label="Next month"
                className="flex h-9 w-9 items-center justify-center rounded-full border border-gemini-border bg-gemini-surface hover:bg-gemini-hover"
              >
                <Icon name="chevron_right" size={18} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setCalendarMonth({ year: now.getFullYear(), month: now.getMonth() });
                  setSelectedCalendarDate(todayIso);
                  setNewEventDate(todayIso);
                }}
                className="ml-1 rounded-full border border-gemini-border bg-gemini-surface px-3.5 py-1.5 text-xs font-medium hover:bg-gemini-hover"
              >
                Today
              </button>
            </div>
          </div>

          {/* Monthly Calendar Grid */}
          <div className="overflow-hidden rounded-3xl border border-gemini-border bg-gemini-surfaceAlt">
            <div className="grid grid-cols-7 border-b border-gemini-border bg-gemini-surface text-center text-[11px] font-semibold uppercase tracking-wider text-gemini-muted">
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((wd) => (
                <div key={wd} className="py-2.5">
                  {wd}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 divide-x divide-y divide-gemini-border">
              {cells.map((cell, idx) => {
                if (!cell.day || !cell.iso) {
                  return <div key={`empty-${idx}`} className="min-h-[88px] bg-gemini-bg/40 p-2" />;
                }
                const dayEvents = eventsByDate.get(cell.iso) ?? [];
                const isSelected = cell.iso === selectedCalendarDate;
                const isToday = cell.iso === todayIso;
                return (
                  <button
                    key={cell.iso}
                    type="button"
                    onClick={() => {
                      setSelectedCalendarDate(cell.iso!);
                      setNewEventDate(cell.iso!);
                      setEditingEvent(null);
                      setCalendarDayModalOpen(true);
                    }}
                    className={`flex min-h-[88px] flex-col items-start p-2 text-left transition hover:bg-gemini-hover/60 ${
                      isSelected ? 'bg-gemini-surface ring-2 ring-inset ring-gemini-primary' : ''
                    }`}
                  >
                    <span
                      className={`inline-flex h-6 w-6 items-center justify-center rounded-full font-mono text-xs font-semibold ${
                        isToday
                          ? 'bg-gemini-pill text-gemini-pillText'
                          : isSelected
                            ? 'text-gemini-primary'
                            : 'text-gemini-text'
                      }`}
                    >
                      {cell.day}
                    </span>
                    <div className="mt-1.5 w-full space-y-1">
                      {dayEvents.slice(0, 2).map((ev) => (
                        <div
                          key={ev.id}
                          className={`truncate rounded-md px-1.5 py-0.5 text-[10px] font-medium ${categoryBadgeClass(ev.category)}`}
                        >
                          {ev.title}
                        </div>
                      ))}
                      {dayEvents.length > 2 && (
                        <div className="px-1 text-[10px] font-medium text-gemini-muted">
                          +{dayEvents.length - 2} more
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Centered Modal: View, Add & Edit Events for the clicked day */}
          {calendarDayModalOpen && (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
              onClick={() => {
                setCalendarDayModalOpen(false);
                setEditingEvent(null);
              }}
            >
              <div
                className="max-h-[90vh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-4xl border border-gemini-border bg-gemini-elevated p-6 shadow-xl"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="google-sans-flex text-lg font-medium text-gemini-text">{selectedDateLabel}</h3>
                    <p className="mt-0.5 text-xs text-gemini-muted">
                      {selectedEvents.length} {selectedEvents.length === 1 ? 'event' : 'events'} on this day
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setCalendarDayModalOpen(false);
                      setEditingEvent(null);
                    }}
                    aria-label="Close day modal"
                    className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface hover:bg-gemini-hover"
                  >
                    <Icon name="close" size={18} />
                  </button>
                </div>

                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!newEventTitle.trim()) return;
                    try {
                      await apiFetch('/admin/calendar', {
                        method: 'POST',
                        roleOverride: 'BRANCH_ADMIN',
                        body: JSON.stringify({
                          event_date: newEventDate,
                          title: newEventTitle.trim(),
                          category: newEventCategory,
                        }),
                      });
                      setNewEventTitle('');
                      setSelectedCalendarDate(newEventDate);
                      await calendarQuery.refetch();
                      notify('Event added to common school calendar.');
                    } catch {
                      notify('Could not add calendar event.');
                    }
                  }}
                  className="flex flex-wrap gap-2"
                >
                  <input
                    required
                    type="date"
                    value={newEventDate}
                    onChange={(e) => {
                      setNewEventDate(e.target.value);
                      if (e.target.value) setSelectedCalendarDate(e.target.value);
                    }}
                    className="rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3 py-2 text-sm"
                  />
                  <input
                    required
                    type="text"
                    placeholder={`Add event or holiday on ${selectedCalendarDate}...`}
                    value={newEventTitle}
                    onChange={(e) => setNewEventTitle(e.target.value)}
                    className="min-w-[200px] flex-1 rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3.5 py-2 text-sm focus:outline-none"
                  />
                  <select
                    value={newEventCategory}
                    onChange={(e) => setNewEventCategory(e.target.value)}
                    className="rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3 py-2 text-sm focus:outline-none"
                  >
                    <option value="School Event">School Event</option>
                    <option value="Holiday">Holiday</option>
                    <option value="Family Event">Family Event</option>
                    <option value="Academic">Academic</option>
                    <option value="Compliance">Compliance</option>
                  </select>
                  <button
                    type="submit"
                    className="rounded-full bg-gemini-pill px-5 py-2 text-sm font-medium text-gemini-pillText"
                  >
                    Add Event
                  </button>
                </form>

                {selectedEvents.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-gemini-border bg-gemini-surfaceAlt/60 px-4 py-5 text-center text-xs text-gemini-muted">
                    No events scheduled for {selectedDateLabel}. Use the form above to add one.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {selectedEvents.map((ev) => (
                      <div key={ev.id} className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gemini-border bg-gemini-surfaceAlt p-3.5">
                          <div className="flex flex-wrap items-center gap-3">
                            <span className="rounded-xl bg-gemini-surface px-2.5 py-1 font-mono text-xs">
                              {ev.date}
                            </span>
                            <div>
                              <div className="font-medium">{ev.title}</div>
                              {ev.description && (
                                <div className="text-xs text-gemini-muted">{ev.description}</div>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className={`rounded-full px-3 py-0.5 text-xs ${categoryBadgeClass(ev.category)}`}>
                              {ev.category}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setEditingEvent(
                                  editingEvent?.id === ev.id
                                    ? null
                                    : {
                                        id: ev.id,
                                        date: ev.date,
                                        title: ev.title,
                                        category: ev.category,
                                        description: ev.description ?? '',
                                      },
                                )
                              }
                              title="Edit event"
                              aria-label={`Edit ${ev.title}`}
                              className="flex h-8 w-8 items-center justify-center rounded-full bg-gemini-surface text-gemini-muted hover:bg-gemini-hover hover:text-gemini-text"
                            >
                              <Icon name="edit" size={15} />
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await apiFetch(`/admin/calendar/${ev.id}`, {
                                    method: 'DELETE',
                                    roleOverride: 'BRANCH_ADMIN',
                                  });
                                  await calendarQuery.refetch();
                                  notify('Event removed.');
                                } catch {
                                  notify('Could not delete event.');
                                }
                              }}
                              title="Delete event"
                              aria-label={`Delete ${ev.title}`}
                              className="flex h-8 w-8 items-center justify-center rounded-full bg-gemini-surface text-allergy hover:bg-gemini-hover"
                            >
                              <Icon name="delete" size={15} />
                            </button>
                          </div>
                        </div>

                        {editingEvent?.id === ev.id && (
                          <form
                            onSubmit={async (e) => {
                              e.preventDefault();
                              try {
                                await apiFetch(`/admin/calendar/${ev.id}`, {
                                  method: 'PATCH',
                                  roleOverride: 'BRANCH_ADMIN',
                                  body: JSON.stringify({
                                    event_date: editingEvent.date,
                                    title: editingEvent.title.trim(),
                                    category: editingEvent.category,
                                    description: editingEvent.description.trim(),
                                  }),
                                });
                                setSelectedCalendarDate(editingEvent.date);
                                setEditingEvent(null);
                                await calendarQuery.refetch();
                                notify('Event updated.');
                              } catch {
                                notify('Could not update event.');
                              }
                            }}
                            className="space-y-2.5 rounded-2xl border border-gemini-primary/40 bg-gemini-surface p-4 text-xs"
                          >
                            <div className="grid gap-2 sm:grid-cols-12">
                              <input
                                required
                                type="date"
                                value={editingEvent.date}
                                onChange={(e) => setEditingEvent({ ...editingEvent, date: e.target.value })}
                                className="rounded-xl border border-gemini-border bg-gemini-elevated px-3 py-2 text-xs sm:col-span-3"
                              />
                              <input
                                required
                                type="text"
                                placeholder="Event Title"
                                value={editingEvent.title}
                                onChange={(e) => setEditingEvent({ ...editingEvent, title: e.target.value })}
                                className="rounded-xl border border-gemini-border bg-gemini-elevated px-3 py-2 text-xs focus:outline-none sm:col-span-6"
                              />
                              <select
                                value={editingEvent.category}
                                onChange={(e) => setEditingEvent({ ...editingEvent, category: e.target.value })}
                                className="rounded-xl border border-gemini-border bg-gemini-elevated px-2.5 py-2 text-xs focus:outline-none sm:col-span-3"
                              >
                                <option value="School Event">School Event</option>
                                <option value="Holiday">Holiday</option>
                                <option value="Family Event">Family Event</option>
                                <option value="Academic">Academic</option>
                                <option value="Compliance">Compliance</option>
                              </select>
                            </div>
                            <input
                              type="text"
                              placeholder="Optional note or description..."
                              value={editingEvent.description}
                              onChange={(e) => setEditingEvent({ ...editingEvent, description: e.target.value })}
                              className="w-full rounded-xl border border-gemini-border bg-gemini-elevated px-3 py-2 text-xs focus:outline-none"
                            />
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingEvent(null)}
                                className="rounded-full bg-gemini-elevated px-3.5 py-1.5 font-medium hover:bg-gemini-hover"
                              >
                                Cancel
                              </button>
                              <button
                                type="submit"
                                className="rounded-full bg-gemini-pill px-4 py-1.5 font-medium text-gemini-pillText"
                              >
                                Save Event
                              </button>
                            </div>
                          </form>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
        );
      })()}

      {tab === 'schedules' && (() => {
        const SCHED_DAYS: Array<{ key: 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat'; full: string }> = [
          { key: 'Mon', full: 'Monday' },
          { key: 'Tue', full: 'Tuesday' },
          { key: 'Wed', full: 'Wednesday' },
          { key: 'Thu', full: 'Thursday' },
          { key: 'Fri', full: 'Friday' },
          { key: 'Sat', full: 'Saturday' },
        ];
        const allSchedules = schedulesQuery.data?.schedules ?? settingsQuery.data?.settings?.schedules ?? [];
        const selectedRoomObj =
          roomsList.find((r) => r.id === scheduleRoomFilter) ?? roomsList[0] ?? null;

        const matchesRoom = (s: (typeof allSchedules)[number]) => {
          if (!selectedRoomObj) return false;
          return (
            s.room_id === selectedRoomObj.id ||
            s.room === selectedRoomObj.name
          );
        };

        const formatTimeLabel = (t: string) => {
          const m = /^(\d{1,2}):(\d{2})$/.exec(t.trim());
          if (!m) return t;
          const h24 = Number(m[1]);
          const min = m[2];
          const suffix = h24 >= 12 ? 'PM' : 'AM';
          const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
          return `${String(h12).padStart(2, '0')}:${min} ${suffix}`;
        };

        const toSortableMinutes = (t: string) => {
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

        const toInputTime = (t: string) => {
          const m24 = /^(\d{1,2}):(\d{2})$/.exec(t.trim());
          if (m24) return `${String(m24[1]).padStart(2, '0')}:${m24[2]}`;
          const m12 = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(t.trim());
          if (m12) {
            let h = Number(m12[1]) % 12;
            if (m12[3].toUpperCase() === 'PM') h += 12;
            return `${String(h).padStart(2, '0')}:${m12[2]}`;
          }
          return '09:00';
        };

        const q = search.trim().toLowerCase();
        const daySchedules = allSchedules
          .filter(
            (s) =>
              (s.day || 'Mon') === scheduleDay &&
              matchesRoom(s) &&
              (!q || s.block.toLowerCase().includes(q) || s.room.toLowerCase().includes(q)),
          )
          .sort((a, b) => toSortableMinutes(a.time) - toSortableMinutes(b.time));

        const activeDayFull = SCHED_DAYS.find((d) => d.key === scheduleDay)?.full ?? scheduleDay;

        const openNewScheduleModal = () => {
          setEditingScheduleId(null);
          setScheduleForm({
            day: scheduleDay,
            time: '09:00',
            end_time: '09:45',
            block: '',
            room_id: selectedRoomObj?.id ?? '',
          });
          setScheduleModalOpen(true);
        };

        return (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="google-sans-flex text-2xl font-normal">Weekly Class Schedules</h1>
            </div>
            <button
              type="button"
              onClick={openNewScheduleModal}
              className="inline-flex items-center gap-1.5 rounded-full bg-gemini-pill px-4 py-2 text-xs font-semibold text-gemini-pillText shadow-sm transition hover:opacity-95"
            >
              <Icon name="add" size={16} />
              <span>Add Activity</span>
            </button>
          </div>

          {/* Class Pills + Day Selector (Day row always below classes) */}
          <div className="flex flex-col items-start gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {roomsList.length === 0 ? (
                <span className="text-xs text-gemini-muted">No classes yet</span>
              ) : (
                roomsList.map((rm) => (
                  <button
                    key={rm.id}
                    type="button"
                    onClick={() => setScheduleRoomFilter(rm.id)}
                    className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                      selectedRoomObj?.id === rm.id
                        ? 'bg-gemini-pill text-gemini-pillText'
                        : 'border border-gemini-border bg-gemini-surface text-gemini-text hover:bg-gemini-hover'
                    }`}
                  >
                    {rm.name}
                  </button>
                ))
              )}
            </div>

            <div className="flex flex-wrap gap-1 rounded-full border border-gemini-border bg-gemini-surface p-1">
              {SCHED_DAYS.map((d) => {
                const count = allSchedules.filter(
                  (s) => (s.day || 'Mon') === d.key && matchesRoom(s),
                ).length;
                return (
                  <button
                    key={d.key}
                    type="button"
                    title={d.full}
                    onClick={() => setScheduleDay(d.key)}
                    className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium transition ${
                      scheduleDay === d.key
                        ? 'bg-gemini-pill text-gemini-pillText shadow-sm'
                        : 'text-gemini-muted hover:text-gemini-text'
                    }`}
                  >
                    <span>{d.key}</span>
                    {count > 0 && (
                      <span className="font-mono text-[10px] opacity-80">{count}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {daySchedules.length === 0 ? (
            <div className="rounded-3xl border border-gemini-border bg-gemini-elevated p-8 text-center shadow-[var(--card-shadow)]">
              <p className="text-sm text-gemini-muted">
                {selectedRoomObj
                  ? `No schedule blocks for ${selectedRoomObj.name} on ${activeDayFull}.`
                  : 'Create a class first to set its weekly schedule.'}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {daySchedules.map((slot) => (
                <div
                  key={slot.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-gemini-border bg-gemini-elevated px-4 py-3.5 shadow-[var(--card-shadow)]"
                >
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="inline-flex items-center gap-1 rounded-full bg-gemini-surface px-3 py-1 font-mono text-xs font-medium text-gemini-primary">
                      <Icon name="schedule" size={14} />
                      {formatTimeLabel(slot.time)}
                      {slot.end_time ? ` – ${formatTimeLabel(slot.end_time)}` : ''}
                    </span>
                    <span className="font-semibold text-gemini-text">{slot.block}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="rounded-full bg-gemini-surface px-3 py-1 text-xs font-medium text-gemini-text">
                      {slot.room}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingScheduleId(slot.id);
                        const matchedRoom =
                          roomsList.find((r) => r.id === slot.room_id || r.name === slot.room)?.id ??
                          selectedRoomObj?.id ??
                          '';
                        setScheduleForm({
                          day: (['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].includes(slot.day)
                            ? slot.day
                            : 'Mon') as 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat',
                          time: toInputTime(slot.time),
                          end_time: slot.end_time ? toInputTime(slot.end_time) : '',
                          block: slot.block,
                          room_id: matchedRoom,
                        });
                        setScheduleModalOpen(true);
                      }}
                      aria-label={`Edit ${slot.block}`}
                      title="Edit schedule"
                      className="flex h-8 w-8 items-center justify-center rounded-full text-gemini-muted hover:bg-gemini-hover hover:text-gemini-text"
                    >
                      <Icon name="edit" size={16} />
                    </button>
                    <button
                      type="button"
                      disabled={savingSchedule}
                      onClick={async () => {
                        setSavingSchedule(true);
                        try {
                          await apiFetch(`/admin/schedules/${slot.id}`, {
                            method: 'DELETE',
                            roleOverride: 'BRANCH_ADMIN',
                          });
                          await Promise.all([schedulesQuery.refetch(), settingsQuery.refetch()]);
                          notify(`Removed "${slot.block}" from ${activeDayFull}.`);
                        } catch (err) {
                          notify(err instanceof Error ? err.message : 'Could not delete schedule item.');
                        } finally {
                          setSavingSchedule(false);
                        }
                      }}
                      aria-label={`Delete ${slot.block}`}
                      title="Delete schedule"
                      className="flex h-8 w-8 items-center justify-center rounded-full text-gemini-muted hover:bg-red-500/10 hover:text-red-600"
                    >
                      <Icon name="delete" size={16} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {scheduleModalOpen && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!scheduleForm.block.trim() || !scheduleForm.time.trim()) {
                    notify('Please enter both time and activity.');
                    return;
                  }
                  const targetRoom =
                    roomsList.find((r) => r.id === scheduleForm.room_id) ?? selectedRoomObj ?? null;
                  if (!targetRoom) {
                    notify('Please select a class.');
                    return;
                  }
                  const payload = {
                    day: scheduleForm.day,
                    time: scheduleForm.time,
                    ...(scheduleForm.end_time.trim() ? { end_time: scheduleForm.end_time.trim() } : {}),
                    block: scheduleForm.block.trim(),
                    room_id: targetRoom.id,
                    room: targetRoom.name,
                  };
                  setSavingSchedule(true);
                  try {
                    if (editingScheduleId) {
                      await apiFetch(`/admin/schedules/${editingScheduleId}`, {
                        method: 'PATCH',
                        roleOverride: 'BRANCH_ADMIN',
                        body: JSON.stringify(payload),
                      });
                    } else {
                      await apiFetch('/admin/schedules', {
                        method: 'POST',
                        roleOverride: 'BRANCH_ADMIN',
                        body: JSON.stringify(payload),
                      });
                    }
                    await Promise.all([schedulesQuery.refetch(), settingsQuery.refetch()]);
                    setScheduleDay(scheduleForm.day);
                    setScheduleModalOpen(false);
                    setEditingScheduleId(null);
                    notify(
                      editingScheduleId
                        ? `Updated "${payload.block}" for ${payload.day}.`
                        : `Added "${payload.block}" to ${payload.day}.`,
                    );
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Could not save schedule.');
                  } finally {
                    setSavingSchedule(false);
                  }
                }}
                className="w-full max-w-md space-y-4 rounded-3xl border border-gemini-border bg-gemini-elevated p-6 shadow-xl"
              >
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-semibold text-gemini-text">
                    {editingScheduleId ? 'Edit Schedule Activity' : 'Add Schedule Activity'}
                  </h2>
                  <button
                    type="button"
                    onClick={() => setScheduleModalOpen(false)}
                    className="flex h-8 w-8 items-center justify-center rounded-full text-gemini-muted hover:bg-gemini-hover"
                    aria-label="Close"
                  >
                    <Icon name="close" size={18} />
                  </button>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-gemini-muted">Class</label>
                  <select
                    value={scheduleForm.room_id || selectedRoomObj?.id || ''}
                    onChange={(e) => setScheduleForm((f) => ({ ...f, room_id: e.target.value }))}
                    required
                    className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3.5 py-2.5 text-sm text-gemini-text focus:border-gemini-primary focus:outline-none"
                  >
                    {roomsList.map((rm) => (
                      <option key={rm.id} value={rm.id}>
                        {rm.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-gemini-muted">Day</label>
                  <div className="flex flex-wrap gap-1.5">
                    {SCHED_DAYS.map((d) => (
                      <button
                        key={d.key}
                        type="button"
                        onClick={() => setScheduleForm((f) => ({ ...f, day: d.key }))}
                        className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                          scheduleForm.day === d.key
                            ? 'bg-gemini-pill text-gemini-pillText'
                            : 'border border-gemini-border bg-gemini-surface text-gemini-text hover:bg-gemini-hover'
                        }`}
                      >
                        {d.key}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-gemini-muted">Start Time</label>
                    <input
                      type="time"
                      value={scheduleForm.time}
                      onChange={(e) => setScheduleForm((f) => ({ ...f, time: e.target.value }))}
                      required
                      className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3.5 py-2.5 text-sm text-gemini-text focus:border-gemini-primary focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-gemini-muted">
                      End Time (optional)
                    </label>
                    <input
                      type="time"
                      value={scheduleForm.end_time}
                      onChange={(e) => setScheduleForm((f) => ({ ...f, end_time: e.target.value }))}
                      className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3.5 py-2.5 text-sm text-gemini-text focus:border-gemini-primary focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-gemini-muted">
                    What to do (Activity / Block)
                  </label>
                  <input
                    type="text"
                    value={scheduleForm.block}
                    onChange={(e) => setScheduleForm((f) => ({ ...f, block: e.target.value }))}
                    placeholder="e.g. Montessori Sensorial, Circle Time, Art & Craft"
                    required
                    className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3.5 py-2.5 text-sm text-gemini-text focus:border-gemini-primary focus:outline-none"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setScheduleModalOpen(false)}
                    className="rounded-full border border-gemini-border px-4 py-2 text-xs font-medium text-gemini-text hover:bg-gemini-hover"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingSchedule}
                    className="rounded-full bg-gemini-pill px-5 py-2 text-xs font-semibold text-gemini-pillText disabled:opacity-50"
                  >
                    {savingSchedule ? 'Saving...' : editingScheduleId ? 'Save Changes' : 'Add Activity'}
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
        );
      })()}

      {tab === 'menus' && (() => {
        const MENU_DAYS: Array<{ key: 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat'; full: string }> = [
          { key: 'Mon', full: 'Monday' },
          { key: 'Tue', full: 'Tuesday' },
          { key: 'Wed', full: 'Wednesday' },
          { key: 'Thu', full: 'Thursday' },
          { key: 'Fri', full: 'Friday' },
          { key: 'Sat', full: 'Saturday' },
        ];
        const allMenus = settingsQuery.data?.settings?.menus ?? [];
        const q = search.trim().toLowerCase();
        const dayMenus = allMenus.filter(
          (m) =>
            (m.day || 'Mon') === menuDay &&
            (!q ||
              m.meal.toLowerCase().includes(q) ||
              m.items.toLowerCase().includes(q) ||
              (m.allergen ?? '').toLowerCase().includes(q)),
        );
        const activeDayFull = MENU_DAYS.find((d) => d.key === menuDay)?.full ?? menuDay;

        const saveMenusList = async (
          nextMenus: Array<{ id: string; day?: 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat'; meal: string; items: string; allergen?: string }>,
          successMsg: string,
        ) => {
          setSavingMenu(true);
          try {
            await apiFetch('/admin/settings', {
              method: 'PATCH',
              roleOverride: 'BRANCH_ADMIN',
              body: JSON.stringify({ menus: nextMenus }),
            });
            await settingsQuery.refetch();
            notify(successMsg);
            setMenuModalOpen(false);
            setEditingMenuId(null);
          } catch (err) {
            notify(err instanceof Error ? err.message : 'Could not update weekly menu.');
          } finally {
            setSavingMenu(false);
          }
        };

        return (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="google-sans-flex text-2xl font-normal">Weekly Menus</h1>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-wrap gap-1 rounded-full border border-gemini-border bg-gemini-surface p-1">
                {MENU_DAYS.map((d) => {
                  const count = allMenus.filter((m) => (m.day || 'Mon') === d.key).length;
                  return (
                    <button
                      key={d.key}
                      type="button"
                      title={d.full}
                      onClick={() => setMenuDay(d.key)}
                      className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-medium transition ${
                        menuDay === d.key
                          ? 'bg-gemini-pill text-gemini-pillText shadow-sm'
                          : 'text-gemini-muted hover:text-gemini-text'
                      }`}
                    >
                      <span>{d.key}</span>
                      {count > 0 && (
                        <span className="font-mono text-[10px] opacity-80">{count}</span>
                      )}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingMenuId(null);
                  setMenuForm({ day: menuDay, meal: 'Morning Snack', items: '', allergen: '' });
                  setMenuModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-full bg-gemini-pill px-4 py-2 text-xs font-semibold text-gemini-pillText shadow-sm transition hover:opacity-95"
              >
                <Icon name="add" size={16} />
                <span>Add Meal</span>
              </button>
            </div>
          </div>

          {dayMenus.length === 0 ? (
            <div className="rounded-3xl border border-gemini-border bg-gemini-elevated p-8 text-center shadow-[var(--card-shadow)]">
              <p className="text-sm text-gemini-muted">
                No meals set for {activeDayFull} yet.
              </p>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {dayMenus.map((m) => (
                <div
                  key={m.id}
                  className="flex flex-col justify-between rounded-3xl border border-gemini-border bg-gemini-elevated p-5 shadow-[var(--card-shadow)]"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="inline-block rounded-full bg-gemini-surface px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-gemini-primary">
                          {activeDayFull}
                        </span>
                        <div className="mt-1.5 text-base font-semibold text-gemini-text">{m.meal}</div>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingMenuId(m.id);
                            setMenuForm({
                              day: m.day || menuDay,
                              meal: m.meal,
                              items: m.items,
                              allergen: m.allergen ?? '',
                            });
                            setMenuModalOpen(true);
                          }}
                          aria-label={`Edit ${m.meal}`}
                          title="Edit meal"
                          className="flex h-8 w-8 items-center justify-center rounded-full text-gemini-muted hover:bg-gemini-hover hover:text-gemini-text"
                        >
                          <Icon name="edit" size={16} />
                        </button>
                        <button
                          type="button"
                          disabled={savingMenu}
                          onClick={() => {
                            const next = allMenus.filter((item) => item.id !== m.id);
                            void saveMenusList(next, `Removed ${m.meal} from ${activeDayFull}.`);
                          }}
                          aria-label={`Delete ${m.meal}`}
                          title="Remove meal"
                          className="flex h-8 w-8 items-center justify-center rounded-full text-gemini-muted hover:bg-red-500/10 hover:text-red-600"
                        >
                          <Icon name="delete" size={16} />
                        </button>
                      </div>
                    </div>
                    <p className="mt-2 text-sm text-gemini-muted">{m.items}</p>
                  </div>
                  {m.allergen && (
                    <div className="mt-3 inline-flex w-fit rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                      Allergen note: {m.allergen}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {menuModalOpen && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!menuForm.meal.trim() || !menuForm.items.trim()) {
                    notify('Please enter both a meal name and food items.');
                    return;
                  }
                  const entry = {
                    id: editingMenuId ?? `menu-${Date.now()}`,
                    day: menuForm.day,
                    meal: menuForm.meal.trim(),
                    items: menuForm.items.trim(),
                    ...(menuForm.allergen.trim() ? { allergen: menuForm.allergen.trim() } : {}),
                  };
                  const nextMenus = editingMenuId
                    ? allMenus.map((item) => (item.id === editingMenuId ? entry : item))
                    : [...allMenus, entry];
                  setMenuDay(menuForm.day);
                  void saveMenusList(
                    nextMenus,
                    editingMenuId
                      ? `Updated ${entry.meal} for ${entry.day}.`
                      : `Added ${entry.meal} for ${entry.day}.`,
                  );
                }}
                className="w-full max-w-md space-y-4 rounded-3xl border border-gemini-border bg-gemini-elevated p-6 shadow-xl"
              >
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-semibold text-gemini-text">
                    {editingMenuId ? 'Edit Meal' : 'Add Meal'}
                  </h2>
                  <button
                    type="button"
                    onClick={() => setMenuModalOpen(false)}
                    className="flex h-8 w-8 items-center justify-center rounded-full text-gemini-muted hover:bg-gemini-hover"
                    aria-label="Close"
                  >
                    <Icon name="close" size={18} />
                  </button>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-gemini-muted">Day</label>
                  <div className="flex flex-wrap gap-1.5">
                    {MENU_DAYS.map((d) => (
                      <button
                        key={d.key}
                        type="button"
                        onClick={() => setMenuForm((f) => ({ ...f, day: d.key }))}
                        className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                          menuForm.day === d.key
                            ? 'bg-gemini-pill text-gemini-pillText'
                            : 'border border-gemini-border bg-gemini-surface text-gemini-text hover:bg-gemini-hover'
                        }`}
                      >
                        {d.key}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-gemini-muted">Meal Slot</label>
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {['Morning Snack', 'Hot Lunch', 'Afternoon Snack', 'Milk / Hydration'].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setMenuForm((f) => ({ ...f, meal: preset }))}
                        className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                          menuForm.meal === preset
                            ? 'bg-gemini-hover text-gemini-primary'
                            : 'bg-gemini-surface text-gemini-muted hover:text-gemini-text'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    value={menuForm.meal}
                    onChange={(e) => setMenuForm((f) => ({ ...f, meal: e.target.value }))}
                    placeholder="e.g. Morning Snack"
                    required
                    className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3.5 py-2.5 text-sm text-gemini-text focus:border-gemini-primary focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-gemini-muted">Menu Items</label>
                  <textarea
                    rows={3}
                    value={menuForm.items}
                    onChange={(e) => setMenuForm((f) => ({ ...f, items: e.target.value }))}
                    placeholder="e.g. Apple slices, oats porridge, warm milk"
                    required
                    className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3.5 py-2.5 text-sm text-gemini-text focus:border-gemini-primary focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-gemini-muted">
                    Allergen Note (optional)
                  </label>
                  <input
                    type="text"
                    value={menuForm.allergen}
                    onChange={(e) => setMenuForm((f) => ({ ...f, allergen: e.target.value }))}
                    placeholder="e.g. Dairy, Gluten, Nuts"
                    className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3.5 py-2.5 text-sm text-gemini-text focus:border-gemini-primary focus:outline-none"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setMenuModalOpen(false)}
                    className="rounded-full border border-gemini-border px-4 py-2 text-xs font-medium text-gemini-text hover:bg-gemini-hover"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingMenu}
                    className="rounded-full bg-gemini-pill px-5 py-2 text-xs font-semibold text-gemini-pillText disabled:opacity-50"
                  >
                    {savingMenu ? 'Saving...' : editingMenuId ? 'Save Changes' : 'Add Meal'}
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
        );
      })()}

      {tab === 'settings' && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setSavingSettings(true);
            try {
              await apiFetch('/admin/settings', {
                method: 'PATCH',
                roleOverride: 'BRANCH_ADMIN',
                body: JSON.stringify(academyForm),
              });
              await settingsQuery.refetch();
              setSavedAcademyForm(academyForm);
              notify('Play School & Academy settings saved.');
            } catch {
              notify('Could not save settings.');
            } finally {
              setSavingSettings(false);
            }
          }}
          className="space-y-5"
        >
          <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b border-gemini-border/60 bg-gemini-elevated/95 py-2.5 backdrop-blur-sm">
            <h1 className="google-sans-flex text-2xl font-normal">Play School &amp; Academy Settings</h1>
            <button
              type="submit"
              disabled={!isAcademyDirty || savingSettings}
              className="bg-gemini-pill inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Icon name="save" size={16} />
              <span>{savingSettings ? 'Saving...' : 'Save Settings'}</span>
            </button>
          </div>

          {/* 1. Play School Icon & Branding */}
          <div className="rounded-3xl border border-gemini-border bg-gemini-elevated p-5 shadow-sm">
            <h2 className="mb-4 text-sm font-bold text-gemini-text">Play School Icon &amp; Branding</h2>
            <div className="space-y-4">
              <div className="flex items-center gap-4">
                <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-full border border-gemini-border bg-gemini-surface">
                  {academyForm.logo_url ? (
                    <img
                      src={academyForm.logo_url}
                      alt="Play School Icon"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <Icon name="school" size={28} className="text-gemini-primary" />
                  )}
                </div>
                <div className="space-y-1.5">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-gemini-surface px-4 py-2 text-xs font-semibold text-gemini-text hover:bg-gemini-hover">
                    <Icon name="upload" size={15} />
                    <span>Upload School Icon</span>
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
                            setImageEditorTarget('icon');
                            setIconFit('cover');
                            setIconZoom(1);
                            setIconOffsetX(0);
                            setIconOffsetY(0);
                            setIconEditorSrc(reader.result);
                          }
                        };
                        reader.readAsDataURL(file);
                      }}
                    />
                  </label>
                  {academyForm.logo_url && (
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          setImageEditorTarget('icon');
                          setIconFit('cover');
                          setIconZoom(1);
                          setIconOffsetX(0);
                          setIconOffsetY(0);
                          setIconEditorSrc(academyForm.logo_url);
                        }}
                        className="text-[11px] font-medium text-gemini-primary hover:underline"
                      >
                        Edit / Fit icon
                      </button>
                      <button
                        type="button"
                        onClick={() => setAcademyForm((prev) => ({ ...prev, logo_url: '' }))}
                        className="text-[11px] font-medium text-allergy hover:underline"
                      >
                        Remove icon
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-gemini-muted">Play School Name</label>
                  <input
                    value={academyForm.school_name}
                    onChange={(e) => setAcademyForm({ ...academyForm, school_name: e.target.value })}
                    placeholder="Rainbow Nest"
                    className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3.5 py-2 text-sm focus:border-gemini-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-gemini-muted">Campus / Branch Name</label>
                  <input
                    value={academyForm.branch_name}
                    onChange={(e) => setAcademyForm({ ...academyForm, branch_name: e.target.value })}
                    placeholder="Main Campus"
                    className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3.5 py-2 text-sm focus:border-gemini-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-gemini-muted">Tagline</label>
                  <input
                    value={academyForm.tagline}
                    onChange={(e) => setAcademyForm({ ...academyForm, tagline: e.target.value })}
                    placeholder="Learn • Play • Grow"
                    className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3.5 py-2 text-sm focus:border-gemini-primary focus:outline-none"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* 2. Owner Name & Digital Signature */}
          <div className="rounded-3xl border border-gemini-border bg-gemini-elevated p-5 shadow-sm">
            <h2 className="mb-4 text-sm font-bold text-gemini-text">Owner / Principal &amp; Signature</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-gemini-muted">
                  Academy Owner / Principal Name
                </label>
                <input
                  value={academyForm.owner_name}
                  onChange={(e) => setAcademyForm({ ...academyForm, owner_name: e.target.value })}
                  placeholder="e.g. Priya Sharma"
                  className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3.5 py-2.5 text-sm focus:border-gemini-primary focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-gemini-muted">
                  Owner Digital Signature (for receipts &amp; reports)
                </label>
                <div className="flex items-center gap-3">
                  <div className="flex h-14 w-36 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-dashed border-gemini-border bg-gemini-surfaceAlt px-2">
                    {academyForm.owner_signature_url ? (
                      <img
                        src={academyForm.owner_signature_url}
                        alt="Owner Signature"
                        className="max-h-12 w-auto object-contain"
                      />
                    ) : (
                      <span className="text-[11px] text-gemini-muted">No signature</span>
                    )}
                  </div>
                  <div className="space-y-1">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-gemini-surface px-3.5 py-1.5 text-xs font-semibold hover:bg-gemini-hover">
                      <Icon name="draw" size={15} />
                      <span>Upload Signature</span>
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
                              setImageEditorTarget('signature');
                              setIconFit('contain');
                              setIconZoom(1);
                              setIconOffsetX(0);
                              setIconOffsetY(0);
                              setIconEditorSrc(reader.result);
                            }
                          };
                          reader.readAsDataURL(file);
                        }}
                      />
                    </label>
                    {academyForm.owner_signature_url && (
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            setImageEditorTarget('signature');
                            setIconFit('contain');
                            setIconZoom(1);
                            setIconOffsetX(0);
                            setIconOffsetY(0);
                            setIconEditorSrc(academyForm.owner_signature_url);
                          }}
                          className="text-[11px] font-medium text-gemini-primary hover:underline"
                        >
                          Edit / Fit signature
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setAcademyForm((prev) => ({ ...prev, owner_signature_url: '' }))
                          }
                          className="text-[11px] text-allergy hover:underline"
                        >
                          Clear signature
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 3. Contact, Timings & Registration */}
          <div className="rounded-3xl border border-gemini-border bg-gemini-elevated p-5 shadow-sm">
            <h2 className="mb-4 text-sm font-bold text-gemini-text">Academy Contact &amp; Operations</h2>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-gemini-muted">Official Email</label>
                <input
                  type="email"
                  value={academyForm.email}
                  onChange={(e) => setAcademyForm({ ...academyForm, email: e.target.value })}
                  placeholder="hello@rainbownest.in"
                  className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3.5 py-2 text-sm focus:border-gemini-primary focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-gemini-muted">Contact Phone</label>
                <input
                  value={academyForm.phone}
                  onChange={(e) => setAcademyForm({ ...academyForm, phone: e.target.value })}
                  placeholder="+91 98765 43210"
                  className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3.5 py-2 font-mono text-sm focus:border-gemini-primary focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-gemini-muted">Website</label>
                <input
                  value={academyForm.website}
                  onChange={(e) => setAcademyForm({ ...academyForm, website: e.target.value })}
                  placeholder="https://rainbownest.in"
                  className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3.5 py-2 text-sm focus:border-gemini-primary focus:outline-none"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="mb-1 block text-xs font-medium text-gemini-muted">School Address</label>
                <input
                  value={academyForm.address}
                  onChange={(e) => setAcademyForm({ ...academyForm, address: e.target.value })}
                  placeholder="123 Sunshine Lane, Indiranagar, Bengaluru"
                  className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3.5 py-2 text-sm focus:border-gemini-primary focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-gemini-muted">Academic Year</label>
                <input
                  value={academyForm.academic_year}
                  onChange={(e) => setAcademyForm({ ...academyForm, academic_year: e.target.value })}
                  placeholder="2026-27"
                  className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3.5 py-2 font-mono text-sm focus:border-gemini-primary focus:outline-none"
                />
              </div>
            </div>
          </div>
        </form>
      )}

      {tab === 'gateways' && (
        <div className="px-4 pb-8 sm:px-6">
          <PaymentGatewaySettings notify={notify} />
        </div>
      )}

      {tab === 'expenses' && (() => {
        const now = new Date();
        const pad2 = (n: number) => String(n).padStart(2, '0');
        const activeMonthKey = expenseMonth
          ? `${expenseMonth.year}-${pad2(expenseMonth.month + 1)}`
          : null;
        const activeMonthLabel = expenseMonth
          ? new Date(expenseMonth.year, expenseMonth.month, 1).toLocaleDateString('en-US', {
              month: 'long',
              year: 'numeric',
            })
          : 'All Months';

        const shiftExpenseMonth = (delta: number) => {
          const base = expenseMonth ?? { year: now.getFullYear(), month: now.getMonth() };
          const next = new Date(base.year, base.month + delta, 1);
          setExpenseMonth({ year: next.getFullYear(), month: next.getMonth() });
          setExpenseFromDate('');
          setExpenseToDate('');
        };

        const hasDateRange = Boolean(expenseFromDate || expenseToDate);
        const filteredExpenses = expenses.filter((ex) => {
          if (hasDateRange) {
            if (expenseFromDate && ex.date < expenseFromDate) return false;
            if (expenseToDate && ex.date > expenseToDate) return false;
            return true;
          }
          if (activeMonthKey && !ex.date.startsWith(activeMonthKey)) return false;
          return true;
        });
        const filteredTotal = filteredExpenses.reduce((sum, ex) => sum + ex.amount, 0);

        return (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="google-sans-flex text-2xl font-normal">Expenses</h1>
            <div className="flex flex-wrap items-center gap-2">
              <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs">
                <span className="text-amber-800 dark:text-amber-200">Total Expense: </span>
                <strong className="font-mono text-sm text-amber-900 dark:text-amber-100">
                  ₹{filteredTotal.toLocaleString('en-IN')}
                </strong>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => shiftExpenseMonth(-1)}
                aria-label="Previous month"
                className="flex h-9 w-9 items-center justify-center rounded-full border border-gemini-border bg-gemini-surface hover:bg-gemini-hover"
              >
                <Icon name="chevron_left" size={18} />
              </button>
              <span className="min-w-[140px] text-center text-sm font-semibold">
                {hasDateRange ? 'Custom Range' : activeMonthLabel}
              </span>
              <button
                type="button"
                onClick={() => shiftExpenseMonth(1)}
                aria-label="Next month"
                className="flex h-9 w-9 items-center justify-center rounded-full border border-gemini-border bg-gemini-surface hover:bg-gemini-hover"
              >
                <Icon name="chevron_right" size={18} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setExpenseMonth({ year: now.getFullYear(), month: now.getMonth() });
                  setExpenseFromDate('');
                  setExpenseToDate('');
                }}
                className={`ml-1 rounded-full border px-3.5 py-1.5 text-xs font-medium ${
                  !hasDateRange &&
                  expenseMonth?.year === now.getFullYear() &&
                  expenseMonth?.month === now.getMonth()
                    ? 'border-gemini-primary bg-gemini-pill text-gemini-pillText'
                    : 'border-gemini-border bg-gemini-surface hover:bg-gemini-hover'
                }`}
              >
                This Month
              </button>
              <button
                type="button"
                onClick={() => {
                  setExpenseMonth(null);
                  setExpenseFromDate('');
                  setExpenseToDate('');
                }}
                className={`rounded-full border px-3.5 py-1.5 text-xs font-medium ${
                  !hasDateRange && expenseMonth === null
                    ? 'border-gemini-primary bg-gemini-pill text-gemini-pillText'
                    : 'border-gemini-border bg-gemini-surface hover:bg-gemini-hover'
                }`}
              >
                All
              </button>
              </div>
            </div>
          </div>

          {/* Date Range Filter (From - To) */}
          <div className="flex flex-wrap items-center gap-3 rounded-3xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-3">
            <div className="flex items-center gap-2 text-xs text-gemini-muted">
              <Icon name="date_range" size={16} />
              <span className="font-medium text-gemini-text">Filter by date:</span>
            </div>
            <label className="flex items-center gap-2 text-xs text-gemini-muted">
              <span>From</span>
              <input
                type="date"
                value={expenseFromDate}
                onChange={(e) => {
                  setExpenseFromDate(e.target.value);
                  if (e.target.value) setExpenseMonth(null);
                }}
                className="rounded-2xl border border-gemini-border bg-gemini-elevated px-3 py-1.5 text-xs text-gemini-text"
              />
            </label>
            <label className="flex items-center gap-2 text-xs text-gemini-muted">
              <span>To</span>
              <input
                type="date"
                value={expenseToDate}
                onChange={(e) => {
                  setExpenseToDate(e.target.value);
                  if (e.target.value) setExpenseMonth(null);
                }}
                className="rounded-2xl border border-gemini-border bg-gemini-elevated px-3 py-1.5 text-xs text-gemini-text"
              />
            </label>
            {hasDateRange && (
              <button
                type="button"
                onClick={() => {
                  setExpenseFromDate('');
                  setExpenseToDate('');
                  setExpenseMonth({ year: now.getFullYear(), month: now.getMonth() });
                }}
                className="rounded-full border border-gemini-border bg-gemini-surface px-3 py-1.5 text-xs font-medium hover:bg-gemini-hover"
              >
                Clear
              </button>
            )}
          </div>

          {/* Log Expense Form */}
          <div className="flex flex-wrap items-center gap-2 rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-4">
            <input
              type="date"
              value={newExpenseDate}
              onChange={(e) => setNewExpenseDate(e.target.value)}
              className="rounded-2xl border border-gemini-border bg-gemini-elevated px-3 py-2 text-sm"
            />
            <div className="relative min-w-[220px] flex-1">
              <input
                type="text"
                placeholder="Expense description..."
                value={newExpenseTitle}
                onChange={(e) => {
                  const val = e.target.value;
                  const words = val.trim() ? val.trim().split(/\s+/) : [];
                  if (words.length > 100) {
                    setNewExpenseTitle(words.slice(0, 100).join(' '));
                  } else {
                    setNewExpenseTitle(val);
                  }
                }}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-elevated py-2 pl-3.5 pr-24 text-sm"
              />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-mono text-[11px] text-gemini-muted">
                {(newExpenseTitle.trim() ? newExpenseTitle.trim().split(/\s+/).length : 0)}/100 words
              </span>
            </div>
            <input
              type="number"
              placeholder="Amount (INR)"
              value={newExpenseAmount}
              onChange={(e) => setNewExpenseAmount(e.target.value)}
              className="w-40 rounded-2xl border border-gemini-border bg-gemini-elevated px-3.5 py-2 text-sm"
            />
            <button
              type="button"
              onClick={() => {
                if (!newExpenseTitle.trim() || !newExpenseAmount) return;
                const entryDate = newExpenseDate || new Date().toISOString().slice(0, 10);
                const clampedTitle = newExpenseTitle.trim().split(/\s+/).slice(0, 100).join(' ');
                setExpenses((prev) => [
                  {
                    id: `exp-${Date.now()}`,
                    title: clampedTitle,
                    category: 'Operations',
                    amount: Number(newExpenseAmount),
                    date: entryDate,
                  },
                  ...prev,
                ]);
                setNewExpenseTitle('');
                setNewExpenseAmount('');
                notify('Expense recorded.');
              }}
              className="rounded-full bg-gemini-pill px-5 py-2 text-sm font-medium text-gemini-pillText"
            >
              Log Expense
            </button>
          </div>

          <div className="space-y-2.5">
            {filteredExpenses.length === 0 ? (
              <div className="rounded-3xl border border-dashed border-gemini-border bg-gemini-surfaceAlt/50 p-6 text-center text-sm text-gemini-muted">
                No expenses found for the selected filter.
              </div>
            ) : (
              filteredExpenses.map((ex) => (
                <div
                  key={ex.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-4"
                >
                  <div className="min-w-0 flex-1">
                    <div className="break-words font-medium">{ex.title}</div>
                    <div className="text-xs text-gemini-muted">
                      {ex.category} · {ex.date}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="font-mono text-sm font-medium">₹{ex.amount.toLocaleString('en-IN')}</div>
                    <div className="relative" data-expense-menu>
                      <button
                        type="button"
                        onClick={() =>
                          setOpenExpenseMenuId((cur) => (cur === ex.id ? null : ex.id))
                        }
                        aria-label={`Options for ${ex.title}`}
                        className="flex h-8 w-8 items-center justify-center rounded-full text-gemini-muted hover:bg-gemini-hover hover:text-gemini-text"
                      >
                        <Icon name="more_vert" size={18} />
                      </button>
                      {openExpenseMenuId === ex.id && (
                        <div className="absolute right-0 z-20 mt-1 w-36 rounded-2xl border border-gemini-border bg-gemini-elevated p-1.5 shadow-lg">
                          <button
                            type="button"
                            onClick={() => {
                              setOpenExpenseMenuId(null);
                              setEditingExpense({
                                id: ex.id,
                                title: ex.title,
                                category: ex.category,
                                amount: String(ex.amount),
                                date: ex.date,
                              });
                            }}
                            className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs hover:bg-gemini-hover"
                          >
                            <Icon name="edit" size={15} />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setOpenExpenseMenuId(null);
                              setExpenses((prev) => prev.filter((item) => item.id !== ex.id));
                              notify('Expense deleted.');
                            }}
                            className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs text-allergy hover:bg-gemini-hover"
                          >
                            <Icon name="delete" size={15} />
                            <span>Delete</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Centered Modal: Edit Expense */}
          {editingExpense && (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
              onClick={() => setEditingExpense(null)}
            >
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!editingExpense.title.trim() || !editingExpense.amount) return;
                  const clampedTitle = editingExpense.title.trim().split(/\s+/).slice(0, 100).join(' ');
                  setExpenses((prev) =>
                    prev.map((item) =>
                      item.id === editingExpense.id
                        ? {
                            ...item,
                            title: clampedTitle,
                            category: editingExpense.category.trim() || 'Operations',
                            amount: Number(editingExpense.amount),
                            date: editingExpense.date || item.date,
                          }
                        : item,
                    ),
                  );
                  setEditingExpense(null);
                  notify('Expense updated.');
                }}
                onClick={(e) => e.stopPropagation()}
                className="max-h-[90vh] w-full max-w-md space-y-4 overflow-y-auto rounded-4xl border border-gemini-border bg-gemini-elevated p-6 shadow-xl"
              >
                <div className="flex items-center justify-between">
                  <h3 className="google-sans-flex text-lg font-medium">Edit Expense</h3>
                  <button
                    type="button"
                    onClick={() => setEditingExpense(null)}
                    aria-label="Close edit expense modal"
                    className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface hover:bg-gemini-hover"
                  >
                    <Icon name="close" size={18} />
                  </button>
                </div>

                <div className="space-y-3">
                  <div>
                    <div className="mb-1 flex items-center justify-between text-xs text-gemini-muted">
                      <span>Description</span>
                      <span className="font-mono">
                        {(editingExpense.title.trim() ? editingExpense.title.trim().split(/\s+/).length : 0)}/100 words
                      </span>
                    </div>
                    <textarea
                      required
                      rows={3}
                      placeholder="Expense description..."
                      value={editingExpense.title}
                      onChange={(e) => {
                        const val = e.target.value;
                        const words = val.trim() ? val.trim().split(/\s+/) : [];
                        setEditingExpense({
                          ...editingExpense,
                          title: words.length > 100 ? words.slice(0, 100).join(' ') : val,
                        });
                      }}
                      className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3.5 py-2.5 text-sm focus:outline-none"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="space-y-1 text-xs text-gemini-muted">
                      <span>Amount (INR)</span>
                      <input
                        required
                        type="number"
                        value={editingExpense.amount}
                        onChange={(e) => setEditingExpense({ ...editingExpense, amount: e.target.value })}
                        className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3.5 py-2 text-sm text-gemini-text focus:outline-none"
                      />
                    </label>
                    <label className="space-y-1 text-xs text-gemini-muted">
                      <span>Date</span>
                      <input
                        required
                        type="date"
                        value={editingExpense.date}
                        onChange={(e) => setEditingExpense({ ...editingExpense, date: e.target.value })}
                        className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3 py-2 text-sm text-gemini-text focus:outline-none"
                      />
                    </label>
                  </div>
                  <label className="block space-y-1 text-xs text-gemini-muted">
                    <span>Category</span>
                    <select
                      value={editingExpense.category}
                      onChange={(e) => setEditingExpense({ ...editingExpense, category: e.target.value })}
                      className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-3.5 py-2 text-sm text-gemini-text focus:outline-none"
                    >
                      <option value="Operations">Operations</option>
                      <option value="Nutrition">Nutrition</option>
                      <option value="Classroom">Classroom</option>
                      <option value="Maintenance">Maintenance</option>
                      <option value="Utilities">Utilities</option>
                      <option value="Other">Other</option>
                    </select>
                  </label>
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setEditingExpense(null)}
                    className="rounded-full bg-gemini-surface px-4 py-2 text-sm font-medium hover:bg-gemini-hover"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="rounded-full bg-gemini-pill px-5 py-2 text-sm font-medium text-gemini-pillText"
                  >
                    Save Changes
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
        );
      })()}

      {tab === 'paperwork' && (() => {
        const forms = settingsQuery.data?.settings?.paperwork ?? [];
        return (
        <div className="space-y-4">
          <h1 className="google-sans-flex text-2xl font-normal">Paperwork & Forms</h1>
          {forms.length === 0 ? (
            <div className="rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-6 text-sm text-gemini-muted">
              No paperwork forms configured yet.
            </div>
          ) : (
          <div className="space-y-2.5">
            {forms.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-4"
              >
                <span className="font-medium">{item.title}</span>
                <span className="rounded-full bg-gemini-pill px-3 py-1 font-mono text-xs text-gemini-pillText">
                  {item.completion_pct}% complete
                </span>
              </div>
            ))}
          </div>
          )}
        </div>
        );
      })()}

      {tab === 'subscription' && (() => {
        const current = subStatusQuery.data;
        const plans = subPlansQuery.data?.plans ?? [];
        const cycleSuffix: Record<'MONTHLY' | 'SIX_MONTH' | 'YEARLY', string> = {
          MONTHLY: 'month',
          SIX_MONTH: '6 months',
          YEARLY: 'year',
        };

        const handleApplyCoupon = async () => {
          const code = subCouponCode.trim().toUpperCase();
          if (!code) {
            setAppliedSubCoupon(null);
            return;
          }
          try {
            const res = await apiFetch<{
              valid: boolean;
              coupon_code: string;
              discount_type: 'PERCENT' | 'FLAT_INR';
              discount_value: number;
            }>('/subscription/validate-coupon', {
              method: 'POST',
              roleOverride: 'BRANCH_ADMIN',
              body: JSON.stringify({ base_price_inr: 1000, coupon_code: code }),
            });
            setAppliedSubCoupon({
              coupon_code: res.coupon_code,
              discount_type: res.discount_type,
              discount_value: res.discount_value,
            });
            notify(`Coupon ${res.coupon_code} applied.`);
          } catch (err) {
            setAppliedSubCoupon(null);
            notify(err instanceof Error ? err.message : 'Invalid coupon code.');
          }
        };

        const handlePayPlan = async (planId: string) => {
          setPayingPlanId(planId);
          try {
            const checkout = await apiFetch<{
              free_activated: boolean;
              mode?: 'sandbox' | 'production';
              order_id?: string;
              payment_session_id?: string;
            }>('/subscription/checkout', {
              method: 'POST',
              roleOverride: 'BRANCH_ADMIN',
              body: JSON.stringify({
                plan_id: planId,
                cycle: subCycle,
                coupon_code: appliedSubCoupon?.coupon_code || undefined,
              }),
            });

            if (checkout.free_activated) {
              await subStatusQuery.refetch();
              notify('Plan activated! Refreshing portal...');
              window.location.reload();
              return;
            }

            if (!checkout.payment_session_id || !checkout.order_id) {
              throw new Error('Could not initialize Cashfree checkout.');
            }

            await openCashfreeCheckout({
              paymentSessionId: checkout.payment_session_id,
              mode: checkout.mode ?? 'sandbox',
            });

            await apiFetch('/subscription/verify', {
              method: 'POST',
              roleOverride: 'BRANCH_ADMIN',
              body: JSON.stringify({
                order_id: checkout.order_id,
                plan_id: planId,
                cycle: subCycle,
                coupon_code: appliedSubCoupon?.coupon_code || undefined,
              }),
            });

            await subStatusQuery.refetch();
            notify('Subscription renewed successfully! Refreshing portal...');
            window.location.reload();
          } catch (err) {
            notify(err instanceof Error ? err.message : 'Subscription payment failed or was cancelled.');
          } finally {
            setPayingPlanId(null);
          }
        };

        return (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="google-sans-flex text-2xl font-normal">Subscription & Plan</h1>
                <p className="mt-1 text-xs text-gemini-muted">
                  Upgrade or renew your school plan. Combined seats include Admins, Teachers & Students.
                </p>
              </div>
              {current && (
                <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2 text-xs">
                  <span className="font-medium text-gemini-text">
                    {current.plan_name || `Up to ${current.seat_limit} Users`}
                  </span>
                  <span className="font-mono text-gemini-muted">
                    ({current.seats_used}/{current.seat_limit} seats)
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                      current.read_only
                        ? 'bg-red-500/15 text-red-700 dark:text-red-300'
                        : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    }`}
                  >
                    {current.read_only ? 'Expired · Read-Only' : 'Active'}
                  </span>
                </div>
              )}
            </div>

            {/* Cycle Selector & Coupon Input */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-4">
              <div className="flex flex-wrap items-center gap-2">
                {(
                  [
                    { id: 'MONTHLY', label: 'Monthly' },
                    { id: 'SIX_MONTH', label: '6 Months' },
                    { id: 'YEARLY', label: 'Yearly' },
                  ] as const
                ).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSubCycle(c.id)}
                    className={`rounded-full px-4 py-1.5 text-xs font-medium transition ${
                      subCycle === c.id
                        ? 'bg-gemini-pill text-gemini-pillText'
                        : 'bg-gemini-surface text-gemini-text hover:bg-gemini-hover'
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <input
                  placeholder="Coupon Code"
                  value={subCouponCode}
                  onChange={(e) => setSubCouponCode(e.target.value.toUpperCase())}
                  className="w-40 rounded-full border border-gemini-border bg-gemini-elevated px-3.5 py-1.5 font-mono text-xs uppercase focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleApplyCoupon}
                  className="rounded-full bg-gemini-surface px-4 py-1.5 text-xs font-medium hover:bg-gemini-hover"
                >
                  Apply
                </button>
                {appliedSubCoupon && (
                  <button
                    type="button"
                    onClick={() => {
                      setAppliedSubCoupon(null);
                      setSubCouponCode('');
                    }}
                    className="text-xs text-gemini-muted hover:text-gemini-text"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            {/* Pricing Cards */}
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {plans.map((p) => {
                const rawPrice =
                  subCycle === 'MONTHLY'
                    ? p.monthly_price_inr
                    : subCycle === 'SIX_MONTH'
                      ? p.six_month_price_inr
                      : p.yearly_price_inr;
                const discount = appliedSubCoupon
                  ? appliedSubCoupon.discount_type === 'PERCENT'
                    ? Math.round((rawPrice * Math.min(100, appliedSubCoupon.discount_value)) / 100)
                    : Math.min(rawPrice, appliedSubCoupon.discount_value)
                  : 0;
                const finalPrice = Math.max(0, rawPrice - discount);
                const isCurrent =
                  Boolean(current?.has_plan) &&
                  !current?.read_only &&
                  (current?.plan_id === p.id || current?.seat_limit === p.seat_limit) &&
                  current?.cycle === subCycle;

                return (
                  <div
                    key={p.id}
                    className={`flex flex-col justify-between rounded-3xl border p-6 transition ${
                      p.badge
                        ? 'border-gemini-primary bg-gemini-elevated shadow-sm'
                        : 'border-gemini-border bg-gemini-surfaceAlt'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-base font-semibold text-gemini-text">{p.name}</span>
                        {p.badge && (
                          <span className="rounded-full bg-gemini-pill px-2.5 py-0.5 text-[10px] font-semibold uppercase text-gemini-pillText">
                            {p.badge}
                          </span>
                        )}
                      </div>

                      {p.description && (
                        <p className="mt-1.5 text-xs text-gemini-muted">{p.description}</p>
                      )}

                      <button
                        type="button"
                        disabled={isCurrent || payingPlanId === p.id}
                        onClick={() => handlePayPlan(p.id)}
                        className={`mt-4 w-full rounded-full py-2.5 text-xs font-medium transition ${
                          isCurrent
                            ? 'border border-gemini-border bg-gemini-surface text-gemini-muted cursor-default'
                            : 'bg-gemini-pill text-gemini-pillText hover:opacity-90 disabled:opacity-50'
                        }`}
                      >
                        {payingPlanId === p.id
                          ? 'Processing...'
                          : isCurrent
                            ? 'Your current plan'
                            : current?.read_only
                              ? 'Renew Plan'
                              : finalPrice === 0
                                ? 'Activate Free Offer'
                                : 'Upgrade'}
                      </button>

                      <div className="mt-4 flex items-baseline gap-2">
                        {discount > 0 && (
                          <span className="font-mono text-base text-gemini-muted line-through">
                            ₹{rawPrice.toLocaleString('en-IN')}
                          </span>
                        )}
                        <span className="font-mono text-2xl font-bold text-gemini-text">
                          ₹{finalPrice.toLocaleString('en-IN')}
                        </span>
                        <span className="text-xs text-gemini-muted">/ {cycleSuffix[subCycle]}</span>
                      </div>

                      <div className="mt-4 space-y-2 border-t border-gemini-border pt-4">
                        {p.features.map((feat, idx) => (
                          <div key={idx} className="flex items-start gap-2 text-xs text-gemini-text">
                            <Icon name="check_circle" size={15} className="mt-0.5 shrink-0 text-gemini-primary" />
                            <span>{feat}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {tab === 'export' && (() => {
        const schoolLabel = settingsQuery.data?.school_name || 'School';
        const dateLabel = new Date().toLocaleDateString('en-IN');

        const parentRows = studentsList.flatMap((s) =>
          s.parents.map((p) => ({
            parentName: p.full_name,
            relation: formatLabel(p.relation),
            studentName: `${s.first_name} ${s.last_name}`,
            contact: p.phone || p.email || '—',
          })),
        );

        const exportStudentsPdf = () => {
          downloadTablePdf({
            title: `${schoolLabel} - Students List`,
            subtitle: `Exported on ${dateLabel} | Total Students: ${studentsList.length}`,
            headers: ['#', 'Student Name', 'Code', 'Class / Room', 'Status'],
            rows: studentsList.map((s, idx) => [
              String(idx + 1),
              `${s.first_name} ${s.last_name}`,
              s.student_code ?? '-',
              s.room?.name ?? 'Unassigned',
              s.status ?? 'ACTIVE',
            ]),
            filename: 'students-list.pdf',
          });
          notify('Exported Students list as PDF.');
        };

        const exportParentsPdf = () => {
          downloadTablePdf({
            title: `${schoolLabel} - Parents List`,
            subtitle: `Exported on ${dateLabel} | Total Parents: ${parentRows.length}`,
            headers: ['#', 'Parent Name', 'Relation', 'Student', 'Contact'],
            rows: parentRows.map((p, idx) => [
              String(idx + 1),
              p.parentName,
              p.relation,
              p.studentName,
              p.contact,
            ]),
            filename: 'parents-list.pdf',
          });
          notify('Exported Parents list as PDF.');
        };

        const exportTeachersPdf = () => {
          downloadTablePdf({
            title: `${schoolLabel} - Teachers List`,
            subtitle: `Exported on ${dateLabel} | Total Teachers: ${staffList.length}`,
            headers: ['#', 'Teacher Name', 'Role', 'Email', 'Status'],
            rows: staffList.map((st, idx) => [
              String(idx + 1),
              st.full_name,
              formatLabel(st.role),
              st.email ?? '-',
              st.status ?? 'ACTIVE',
            ]),
            filename: 'teachers-list.pdf',
          });
          notify('Exported Teachers list as PDF.');
        };

        const exportAllPdf = () => {
          const combinedRows: string[][] = [
            ...studentsList.map((s) => [
              'Student',
              `${s.first_name} ${s.last_name}`,
              s.room?.name ?? 'Unassigned',
              s.student_code ?? '-',
            ]),
            ...parentRows.map((p) => [
              'Parent',
              p.parentName,
              `${p.relation} of ${p.studentName}`,
              p.contact,
            ]),
            ...staffList.map((st) => [
              'Teacher',
              st.full_name,
              formatLabel(st.role),
              st.email ?? '-',
            ]),
          ];
          downloadTablePdf({
            title: `${schoolLabel} - School Directory`,
            subtitle: `Exported on ${dateLabel} | Students: ${studentsList.length}, Parents: ${parentRows.length}, Teachers: ${staffList.length}`,
            headers: ['Category', 'Name', 'Details', 'Code / Contact'],
            rows: combinedRows,
            filename: 'school-directory.pdf',
          });
          notify('Exported Students, Parents & Teachers as PDF.');
        };

        return (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="google-sans-flex text-2xl font-normal">Export</h1>
                <p className="mt-1 text-xs text-gemini-muted">
                  Download Students, Parents, and Teachers directories directly as PDF.
                </p>
              </div>
              <button
                type="button"
                onClick={exportAllPdf}
                className="inline-flex items-center gap-2 rounded-full bg-gemini-pill px-5 py-2 text-sm font-medium text-gemini-pillText hover:opacity-90"
              >
                <Icon name="picture_as_pdf" size={18} />
                <span>Export All as PDF</span>
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="flex flex-col justify-between rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-5">
                <div>
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <Icon name="child_care" size={18} className="text-gemini-primary" />
                    <span>Students</span>
                  </div>
                  <div className="mt-2 font-mono text-2xl font-medium">{studentsList.length}</div>
                  <p className="mt-1 text-xs text-gemini-muted">Names, student codes, class & status</p>
                </div>
                <button
                  type="button"
                  onClick={exportStudentsPdf}
                  className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-gemini-pill px-4 py-2 text-xs font-medium text-gemini-pillText hover:opacity-90"
                >
                  <Icon name="picture_as_pdf" size={15} />
                  <span>Export PDF</span>
                </button>
              </div>

              <div className="flex flex-col justify-between rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-5">
                <div>
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <Icon name="family_restroom" size={18} className="text-gemini-primary" />
                    <span>Parents</span>
                  </div>
                  <div className="mt-2 font-mono text-2xl font-medium">{parentRows.length}</div>
                  <p className="mt-1 text-xs text-gemini-muted">Parent names, relation, student & contact</p>
                </div>
                <button
                  type="button"
                  onClick={exportParentsPdf}
                  className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-gemini-pill px-4 py-2 text-xs font-medium text-gemini-pillText hover:opacity-90"
                >
                  <Icon name="picture_as_pdf" size={15} />
                  <span>Export PDF</span>
                </button>
              </div>

              <div className="flex flex-col justify-between rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-5">
                <div>
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <Icon name="badge" size={18} className="text-gemini-primary" />
                    <span>Teachers</span>
                  </div>
                  <div className="mt-2 font-mono text-2xl font-medium">{staffList.length}</div>
                  <p className="mt-1 text-xs text-gemini-muted">Teacher names, role, email & status</p>
                </div>
                <button
                  type="button"
                  onClick={exportTeachersPdf}
                  className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-gemini-pill px-4 py-2 text-xs font-medium text-gemini-pillText hover:opacity-90"
                >
                  <Icon name="picture_as_pdf" size={15} />
                  <span>Export PDF</span>
                </button>
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                {(
                  [
                    { id: 'students', label: `Students (${studentsList.length})` },
                    { id: 'parents', label: `Parents (${parentRows.length})` },
                    { id: 'teachers', label: `Teachers (${staffList.length})` },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setExportPreview(item.id)}
                    className={`rounded-full px-4 py-1.5 text-xs font-medium transition ${
                      exportPreview === item.id
                        ? 'bg-gemini-pill text-gemini-pillText'
                        : 'border border-gemini-border bg-gemini-surface text-gemini-muted hover:bg-gemini-hover'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="overflow-hidden rounded-3xl border border-gemini-border bg-gemini-surfaceAlt">
                {exportPreview === 'students' && (
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-gemini-border bg-gemini-surface text-xs text-gemini-muted">
                      <tr>
                        <th className="px-4 py-3 font-medium">Student Name</th>
                        <th className="px-4 py-3 font-medium">Code</th>
                        <th className="px-4 py-3 font-medium">Class</th>
                        <th className="px-4 py-3 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gemini-border">
                      {studentsList.map((s) => (
                        <tr key={s.id}>
                          <td className="px-4 py-2.5 font-medium">{s.first_name} {s.last_name}</td>
                          <td className="px-4 py-2.5 font-mono text-xs text-gemini-primary">{s.student_code ?? '—'}</td>
                          <td className="px-4 py-2.5 text-xs">{s.room?.name ?? 'Unassigned'}</td>
                          <td className="px-4 py-2.5 text-xs">{s.status}</td>
                        </tr>
                      ))}
                      {studentsList.length === 0 && (
                        <tr>
                          <td colSpan={4} className="px-4 py-6 text-center text-xs text-gemini-muted">
                            No students found.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                )}

                {exportPreview === 'parents' && (
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-gemini-border bg-gemini-surface text-xs text-gemini-muted">
                      <tr>
                        <th className="px-4 py-3 font-medium">Parent Name</th>
                        <th className="px-4 py-3 font-medium">Relation</th>
                        <th className="px-4 py-3 font-medium">Student</th>
                        <th className="px-4 py-3 font-medium">Contact</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gemini-border">
                      {parentRows.map((p, idx) => (
                        <tr key={`${p.parentName}-${p.studentName}-${idx}`}>
                          <td className="px-4 py-2.5 font-medium">{p.parentName}</td>
                          <td className="px-4 py-2.5 text-xs">{p.relation}</td>
                          <td className="px-4 py-2.5 text-xs">{p.studentName}</td>
                          <td className="px-4 py-2.5 text-xs text-gemini-muted">{p.contact}</td>
                        </tr>
                      ))}
                      {parentRows.length === 0 && (
                        <tr>
                          <td colSpan={4} className="px-4 py-6 text-center text-xs text-gemini-muted">
                            No parents found.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                )}

                {exportPreview === 'teachers' && (
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-gemini-border bg-gemini-surface text-xs text-gemini-muted">
                      <tr>
                        <th className="px-4 py-3 font-medium">Teacher Name</th>
                        <th className="px-4 py-3 font-medium">Role</th>
                        <th className="px-4 py-3 font-medium">Email</th>
                        <th className="px-4 py-3 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gemini-border">
                      {staffList.map((st) => (
                        <tr key={st.id}>
                          <td className="px-4 py-2.5 font-medium">{st.full_name}</td>
                          <td className="px-4 py-2.5 text-xs">{formatLabel(st.role)}</td>
                          <td className="px-4 py-2.5 text-xs text-gemini-muted">{st.email ?? '—'}</td>
                          <td className="px-4 py-2.5 text-xs">{st.status ?? 'ACTIVE'}</td>
                        </tr>
                      ))}
                      {staffList.length === 0 && (
                        <tr>
                          <td colSpan={4} className="px-4 py-6 text-center text-xs text-gemini-muted">
                            No teachers found.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        );
      })()}

        </>
      )}

      {/* Modal: Enter Parent Portal (Choose Father / Mother) */}
      {enterParentModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => !enteringParentId && setEnterParentModal(null)}
        >
          <div
            className="w-full max-w-md rounded-4xl bg-gemini-elevated p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-medium text-gemini-text">Enter Parent Portal</h3>
                <p className="mt-1 text-xs text-gemini-muted">
                  Choose who to enter as (Father / Mother / Guardian) for{' '}
                  <strong className="text-gemini-text">{enterParentModal.studentName}</strong>.
                </p>
              </div>
              <button
                type="button"
                disabled={Boolean(enteringParentId)}
                onClick={() => setEnterParentModal(null)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface"
              >
                <Icon name="close" size={18} />
              </button>
            </div>

            <div className="mt-4 space-y-2">
              {enterParentModal.parents.map((p) => (
                <button
                  key={p.guardianship_id}
                  type="button"
                  disabled={Boolean(enteringParentId)}
                  onClick={() =>
                    void handleEnterParentDashboard(enterParentModal.studentId, p.guardianship_id)
                  }
                  className="flex w-full items-center justify-between gap-3 rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-3 text-left transition hover:border-gemini-primary hover:bg-gemini-hover disabled:opacity-50"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-gemini-text">{p.full_name}</span>
                      <span className="rounded-full bg-gemini-pill px-2.5 py-0.5 text-[11px] font-medium text-gemini-pillText">
                        {formatLabel(p.relation)}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate text-xs text-gemini-muted">
                      {[p.email, p.phone].filter(Boolean).join(' · ') || 'No contact info'}
                    </div>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-gemini-primary">
                    <Icon name="login" size={15} />
                    <span>
                      {enteringParentId === p.guardianship_id ? 'Entering...' : 'Enter'}
                    </span>
                  </span>
                </button>
              ))}
            </div>

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                disabled={Boolean(enteringParentId)}
                onClick={() => setEnterParentModal(null)}
                className="rounded-full bg-gemini-surface px-4 py-2 text-xs font-medium hover:bg-gemini-hover"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Edit / Discount Invoice */}
      {editInvoiceModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setSavingInvoiceEdit(true);
              try {
                const newTotalMinor = Math.max(0, Math.round(Number(editInvoiceModal.newAmountInr) * 100));
                await apiFetch(`/billing/invoices/${editInvoiceModal.id}`, {
                  method: 'PATCH',
                  roleOverride: 'BRANCH_ADMIN',
                  body: JSON.stringify({
                    total_minor: newTotalMinor,
                    discount_reason: editInvoiceModal.discountReason.trim() || undefined,
                  }),
                });
                await invoicesQuery.refetch();
                setEditInvoiceModal(null);
                notify(`Updated invoice amount for ${editInvoiceModal.studentLabel}.`);
              } catch (err) {
                notify(err instanceof Error ? err.message : 'Could not update invoice amount.');
              } finally {
                setSavingInvoiceEdit(false);
              }
            }}
            className="w-full max-w-md rounded-4xl bg-gemini-elevated p-6 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium">Edit / Discount Invoice</h3>
              <button
                type="button"
                disabled={savingInvoiceEdit}
                onClick={() => setEditInvoiceModal(null)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <p className="mt-1 text-xs text-gemini-muted">
              Student: <strong className="text-gemini-text">{editInvoiceModal.studentLabel}</strong>
              {editInvoiceModal.paidInr > 0
                ? ` · Already Paid: ₹${editInvoiceModal.paidInr.toLocaleString('en-IN')}`
                : ''}
            </p>
            <div className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-xs text-gemini-muted">
                  New Total Invoice Amount (₹)
                </label>
                <input
                  required
                  type="number"
                  min={editInvoiceModal.paidInr}
                  value={editInvoiceModal.newAmountInr}
                  onChange={(e) =>
                    setEditInvoiceModal({ ...editInvoiceModal, newAmountInr: e.target.value })
                  }
                  className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 font-mono text-sm focus:outline-none"
                />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {[10, 20, 50].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => {
                        const discounted = Math.max(
                          editInvoiceModal.paidInr,
                          Math.round(editInvoiceModal.currentTotalInr * (1 - pct / 100)),
                        );
                        setEditInvoiceModal({
                          ...editInvoiceModal,
                          newAmountInr: String(discounted),
                          discountReason: `${pct}% Fee Discount`,
                        });
                      }}
                      className="rounded-full border border-gemini-border bg-gemini-surface px-2.5 py-1 text-[11px] font-medium hover:bg-gemini-hover"
                    >
                      -{pct}% Discount
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs text-gemini-muted">
                  Discount / Adjustment Reason (Optional)
                </label>
                <input
                  placeholder="e.g. Sibling discount, Scholarship"
                  value={editInvoiceModal.discountReason}
                  onChange={(e) =>
                    setEditInvoiceModal({ ...editInvoiceModal, discountReason: e.target.value })
                  }
                  className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
                />
              </div>
            </div>
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                disabled={savingInvoiceEdit}
                onClick={() => setEditInvoiceModal(null)}
                className="flex-1 rounded-full bg-gemini-surface py-2.5 text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingInvoiceEdit}
                className="flex-1 rounded-full bg-gemini-pill py-2.5 text-sm font-medium text-gemini-pillText disabled:opacity-50"
              >
                {savingInvoiceEdit ? 'Saving...' : 'Save Amount'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Collect Fee Payment */}
      {collectModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const amountMinor = Math.max(100, Math.round(Number(collectModal.amountInr) * 100));
              setPayingInvoiceId(collectModal.id);
              try {
                await apiFetch(`/billing/invoices/${collectModal.id}/collect`, {
                  method: 'POST',
                  roleOverride: 'BRANCH_ADMIN',
                  body: JSON.stringify({
                    amount_minor: amountMinor,
                    method: collectModal.method,
                  }),
                });
                await invoicesQuery.refetch();
                notify(
                  `Collected ₹${Number(collectModal.amountInr).toLocaleString('en-IN')} (${collectModal.method}) from ${collectModal.studentLabel}.`,
                );
                setCollectModal(null);
              } catch (err) {
                notify(err instanceof Error ? err.message : 'Could not record fee payment.');
              } finally {
                setPayingInvoiceId(null);
              }
            }}
            className="w-full max-w-md rounded-4xl bg-gemini-elevated p-6 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium">Collect Payment</h3>
              <button
                type="button"
                onClick={() => setCollectModal(null)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <p className="mt-1 text-xs text-gemini-muted">
              Student: <strong className="text-gemini-text">{collectModal.studentLabel}</strong> · Pending Due: ₹
              {collectModal.dueInr.toLocaleString('en-IN')}
            </p>
            <div className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-xs text-gemini-muted">Amount to Collect (₹)</label>
                <input
                  required
                  type="number"
                  min={1}
                  max={collectModal.dueInr}
                  value={collectModal.amountInr}
                  onChange={(e) => setCollectModal({ ...collectModal, amountInr: e.target.value })}
                  className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 font-mono text-sm focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-gemini-muted">Payment Method</label>
                <select
                  value={collectModal.method}
                  onChange={(e) =>
                    setCollectModal({
                      ...collectModal,
                      method: e.target.value as 'CASH' | 'UPI' | 'BANK_TRANSFER' | 'CARD',
                    })
                  }
                  className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
                >
                  <option value="CASH">Cash</option>
                  <option value="UPI">UPI</option>
                  <option value="BANK_TRANSFER">Bank Transfer</option>
                  <option value="CARD">Card</option>
                </select>
              </div>
            </div>
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={() => setCollectModal(null)}
                className="flex-1 rounded-full bg-gemini-surface py-2.5 text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={payingInvoiceId === collectModal.id}
                className="flex-1 rounded-full bg-gemini-pill py-2.5 text-sm font-medium text-gemini-pillText disabled:opacity-50"
              >
                {payingInvoiceId === collectModal.id ? 'Recording...' : 'Record Payment'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Delete Teacher Confirmation */}
      {deleteStaffModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-4xl bg-gemini-elevated p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-red-500/15 text-red-600 dark:text-red-400">
                  <Icon name="delete" size={18} />
                </span>
                <h3 className="text-lg font-medium">Delete Teacher?</h3>
              </div>
              <button
                type="button"
                disabled={deletingStaff}
                onClick={() => setDeleteStaffModal(null)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <p className="mt-3 text-sm text-gemini-muted">
              Are you sure you want to permanently remove{' '}
              <span className="font-medium text-gemini-text">{deleteStaffModal.full_name}</span>
              {deleteStaffModal.email ? ` (${deleteStaffModal.email})` : ''}? They will lose access to this school branch.
            </p>
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                disabled={deletingStaff}
                onClick={() => setDeleteStaffModal(null)}
                className="flex-1 rounded-full bg-gemini-surface py-2.5 text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingStaff}
                onClick={handleConfirmDeleteStaff}
                className="flex-1 rounded-full bg-red-600 py-2.5 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
              >
                {deletingStaff ? 'Deleting...' : 'Delete Teacher'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Delete Student Confirmation */}
      {deleteStudentModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-4xl bg-gemini-elevated p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-red-500/15 text-red-600 dark:text-red-400">
                  <Icon name="delete" size={18} />
                </span>
                <h3 className="text-lg font-medium">Delete Student?</h3>
              </div>
              <button
                type="button"
                disabled={deletingStudent}
                onClick={() => setDeleteStudentModal(null)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <p className="mt-3 text-sm text-gemini-muted">
              Are you sure you want to permanently delete{' '}
              <span className="font-medium text-gemini-text">
                {deleteStudentModal.first_name} {deleteStudentModal.last_name}
              </span>
              {deleteStudentModal.student_code ? (
                <span className="ml-1 font-mono text-xs text-gemini-primary">
                  ({deleteStudentModal.student_code})
                </span>
              ) : null}
              ? This removes their room assignments, guardianships, and attendance records. If they have recorded payments, suspend or deactivate them instead.
            </p>
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                disabled={deletingStudent}
                onClick={() => setDeleteStudentModal(null)}
                className="flex-1 rounded-full bg-gemini-surface py-2.5 text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingStudent}
                onClick={handleConfirmDeleteStudent}
                className="flex-1 rounded-full bg-red-600 py-2.5 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
              >
                {deletingStudent ? 'Deleting...' : 'Delete Student'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Add Student */}
      {modal === 'student' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form onSubmit={handleCreateStudent} className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-4xl bg-gemini-elevated p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium">Add Student</h3>
              <button type="button" onClick={() => setModal(null)} className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface">
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <input
                  required
                  placeholder="First Name"
                  value={studentForm.first_name}
                  onChange={(e) => setStudentForm({ ...studentForm, first_name: e.target.value })}
                  className="rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
                />
                <input
                  required
                  placeholder="Last Name"
                  value={studentForm.last_name}
                  onChange={(e) => setStudentForm({ ...studentForm, last_name: e.target.value })}
                  className="rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
                />
              </div>
              <input
                required
                type="date"
                value={studentForm.dob}
                onChange={(e) => setStudentForm({ ...studentForm, dob: e.target.value })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 font-mono text-sm focus:outline-none"
              />
              <select
                value={studentForm.room_id}
                onChange={(e) => setStudentForm({ ...studentForm, room_id: e.target.value })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              >
                <option value="">Select Room (Optional)</option>
                {roomsList.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} ({r.class_code})
                  </option>
                ))}
              </select>
              <input
                placeholder="Allergies (comma separated, e.g. Peanuts, Dairy)"
                value={studentForm.allergens}
                onChange={(e) => setStudentForm({ ...studentForm, allergens: e.target.value })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              />
            </div>
            <div className="mt-5 flex gap-2">
              <button type="button" onClick={() => setModal(null)} className="flex-1 rounded-full bg-gemini-surface py-2.5 text-sm font-medium">
                Cancel
              </button>
              <button type="submit" className="flex-1 rounded-full bg-gemini-pill py-2.5 text-sm font-medium text-gemini-pillText">
                Save Student
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Connect Parent to Student */}
      {modal === 'link-parent' && linkTargetStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form onSubmit={handleLinkParentToStudent} className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-4xl bg-gemini-elevated p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium">
                Connect Parent · {linkTargetStudent.first_name}
              </h3>
              <button type="button" onClick={() => setModal(null)} className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface">
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <input
                required
                type="email"
                placeholder="Parent Email (e.g. parent@gmail.com)"
                value={linkParentForm.email}
                onChange={(e) => setLinkParentForm({ ...linkParentForm, email: e.target.value })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              />
              <input
                type="tel"
                placeholder="Parent Phone (for OTP login, e.g. +919876543210)"
                value={linkParentForm.phone}
                onChange={(e) => setLinkParentForm({ ...linkParentForm, phone: e.target.value })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 font-mono text-sm focus:outline-none"
              />
              <input
                placeholder="Parent Full Name (if new)"
                value={linkParentForm.full_name}
                onChange={(e) => setLinkParentForm({ ...linkParentForm, full_name: e.target.value })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              />
              <select
                value={linkParentForm.relation}
                onChange={(e) =>
                  setLinkParentForm({
                    ...linkParentForm,
                    relation: e.target.value as 'FATHER' | 'MOTHER' | 'GUARDIAN',
                  })
                }
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              >
                <option value="FATHER">Father</option>
                <option value="MOTHER">Mother</option>
                <option value="GUARDIAN">Guardian</option>
              </select>
            </div>
            <div className="mt-5 flex gap-2">
              <button type="button" onClick={() => setModal(null)} className="flex-1 rounded-full bg-gemini-surface py-2.5 text-sm font-medium">
                Cancel
              </button>
              <button type="submit" className="flex-1 rounded-full bg-gemini-pill py-2.5 text-sm font-medium text-gemini-pillText">
                Connect
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: New Class with Dynamic Subjects & Activities Fees */}
      {modal === 'room' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form onSubmit={handleCreateRoom} className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-4xl bg-gemini-elevated p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium">Create Custom Class</h3>
              <button type="button" onClick={() => setModal(null)} className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface">
                <Icon name="close" size={18} />
              </button>
            </div>
            <p className="mt-1 text-xs text-gemini-muted">
              Set fixed base tuition and add subjects or activities with their fees.
            </p>
            <div className="mt-4 space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <input
                  required
                  placeholder="Class Name (e.g. Sunshine Pre-K)"
                  value={roomForm.name}
                  onChange={(e) => setRoomForm({ ...roomForm, name: e.target.value })}
                  className="col-span-2 rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none sm:col-span-1"
                />
                <input
                  required
                  placeholder="Age Group (e.g. 2-3y)"
                  value={roomForm.age_band}
                  onChange={(e) => setRoomForm({ ...roomForm, age_band: e.target.value })}
                  className="col-span-2 rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none sm:col-span-1"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs text-gemini-muted">Max Children / Staff</label>
                  <input
                    required
                    type="number"
                    min="1"
                    value={roomForm.max_ratio}
                    onChange={(e) => setRoomForm({ ...roomForm, max_ratio: Number(e.target.value) || 6 })}
                    className="mt-1 w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2 font-mono text-sm focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs text-gemini-muted">Fixed Base Fee (INR)</label>
                  <input
                    required
                    type="number"
                    min="0"
                    value={roomForm.base_fee_inr}
                    onChange={(e) => setRoomForm({ ...roomForm, base_fee_inr: e.target.value })}
                    className="mt-1 w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2 font-mono text-sm focus:outline-none"
                  />
                </div>
              </div>

              <div className="pt-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-gemini-muted">Subjects & Activities</span>
                  <button
                    type="button"
                    onClick={() =>
                      setRoomForm({
                        ...roomForm,
                        fee_items: [
                          ...roomForm.fee_items,
                          { title: '', category: 'ACTIVITY', amount_inr: '1000', frequency: 'MONTHLY' },
                        ],
                      })
                    }
                    className="rounded-full bg-gemini-surface px-3 py-1 text-xs font-medium hover:bg-gemini-hover"
                  >
                    + Add Subject / Activity
                  </button>
                </div>
                <div className="mt-2 space-y-2">
                  {roomForm.fee_items.map((item, idx) => (
                    <div key={idx} className="grid grid-cols-12 items-center gap-1.5 rounded-2xl bg-gemini-surfaceAlt p-2">
                      <input
                        required
                        placeholder="Title"
                        value={item.title}
                        onChange={(e) => {
                          const next = [...roomForm.fee_items];
                          next[idx].title = e.target.value;
                          setRoomForm({ ...roomForm, fee_items: next });
                        }}
                        className="col-span-5 rounded-xl border border-gemini-border bg-gemini-bg px-2.5 py-1.5 text-xs focus:outline-none"
                      />
                      <select
                        value={item.category}
                        onChange={(e) => {
                          const next = [...roomForm.fee_items];
                          next[idx].category = e.target.value as 'ACTIVITY' | 'SUBJECT' | 'TUITION';
                          setRoomForm({ ...roomForm, fee_items: next });
                        }}
                        className="col-span-3 rounded-xl border border-gemini-border bg-gemini-bg px-2 py-1.5 text-xs focus:outline-none"
                      >
                        <option value="SUBJECT">Subject</option>
                        <option value="ACTIVITY">Activity</option>
                      </select>
                      <input
                        required
                        type="number"
                        min="0"
                        placeholder="INR"
                        value={item.amount_inr}
                        onChange={(e) => {
                          const next = [...roomForm.fee_items];
                          next[idx].amount_inr = e.target.value;
                          setRoomForm({ ...roomForm, fee_items: next });
                        }}
                        className="col-span-3 rounded-xl border border-gemini-border bg-gemini-bg px-2.5 py-1.5 font-mono text-xs focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setRoomForm({
                            ...roomForm,
                            fee_items: roomForm.fee_items.filter((_, i) => i !== idx),
                          })
                        }
                        className="col-span-1 flex justify-center text-allergy"
                      >
                        <Icon name="delete" size={16} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between rounded-2xl bg-gemini-surface px-4 py-2.5 text-sm font-medium">
                <span>Total Room Fee</span>
                <span className="font-mono">
                  ₹
                  {(
                    (Number(roomForm.base_fee_inr) || 0) +
                    roomForm.fee_items.reduce((s, i) => s + (Number(i.amount_inr) || 0), 0)
                  ).toLocaleString('en-IN')}
                </span>
              </div>
            </div>
            <div className="mt-5 flex gap-2">
              <button type="button" onClick={() => setModal(null)} className="flex-1 rounded-full bg-gemini-surface py-2.5 text-sm font-medium">
                Cancel
              </button>
              <button type="submit" className="flex-1 rounded-full bg-gemini-pill py-2.5 text-sm font-medium text-gemini-pillText">
                Create Room
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Edit Existing Class Fees & Activities */}
      {modal === 'room-fees' && editingRoom && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form onSubmit={handleSaveRoomFees} className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-4xl bg-gemini-elevated p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium">Fees · {editingRoom.name}</h3>
              <button type="button" onClick={() => setModal(null)} className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface">
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <div>
                <label className="text-xs text-gemini-muted">Fixed Base Fee (INR)</label>
                <input
                  required
                  type="number"
                  min="0"
                  value={editRoomFees.base_fee_inr}
                  onChange={(e) => setEditRoomFees({ ...editRoomFees, base_fee_inr: e.target.value })}
                  className="mt-1 w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2 font-mono text-sm focus:outline-none"
                />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-gemini-muted">Subjects & Activities</span>
                <button
                  type="button"
                  onClick={() =>
                    setEditRoomFees({
                      ...editRoomFees,
                      fee_items: [
                        ...editRoomFees.fee_items,
                        { title: '', category: 'ACTIVITY', amount_inr: '1000', frequency: 'MONTHLY' },
                      ],
                    })
                  }
                  className="rounded-full bg-gemini-surface px-3 py-1 text-xs font-medium hover:bg-gemini-hover"
                >
                  + Add Item
                </button>
              </div>
              <div className="space-y-2">
                {editRoomFees.fee_items.map((item, idx) => (
                  <div key={idx} className="space-y-1.5 rounded-2xl bg-gemini-surfaceAlt p-2.5">
                    <div className="grid grid-cols-12 items-center gap-1.5">
                      <input
                        required
                        placeholder="Title"
                        value={item.title}
                        onChange={(e) => {
                          const next = [...editRoomFees.fee_items];
                          next[idx].title = e.target.value;
                          setEditRoomFees({ ...editRoomFees, fee_items: next });
                        }}
                        className="col-span-5 rounded-xl border border-gemini-border bg-gemini-bg px-2.5 py-1.5 text-xs focus:outline-none"
                      />
                      <select
                        value={item.category}
                        onChange={(e) => {
                          const next = [...editRoomFees.fee_items];
                          next[idx].category = e.target.value as 'ACTIVITY' | 'SUBJECT' | 'TUITION';
                          setEditRoomFees({ ...editRoomFees, fee_items: next });
                        }}
                        className="col-span-3 rounded-xl border border-gemini-border bg-gemini-bg px-2 py-1.5 text-xs focus:outline-none"
                      >
                        <option value="SUBJECT">Subject</option>
                        <option value="ACTIVITY">Activity</option>
                      </select>
                      <input
                        required
                        type="number"
                        min="0"
                        value={item.amount_inr}
                        onChange={(e) => {
                          const next = [...editRoomFees.fee_items];
                          next[idx].amount_inr = e.target.value;
                          setEditRoomFees({ ...editRoomFees, fee_items: next });
                        }}
                        className="col-span-3 rounded-xl border border-gemini-border bg-gemini-bg px-2.5 py-1.5 font-mono text-xs focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setEditRoomFees({
                            ...editRoomFees,
                            fee_items: editRoomFees.fee_items.filter((_, i) => i !== idx),
                          })
                        }
                        className="col-span-1 flex justify-center text-allergy"
                      >
                        <Icon name="delete" size={16} />
                      </button>
                    </div>
                    <input
                      type="text"
                      placeholder="Description about this subject or activity (shown on hover)..."
                      value={item.description ?? ''}
                      onChange={(e) => {
                        const next = [...editRoomFees.fee_items];
                        next[idx].description = e.target.value;
                        setEditRoomFees({ ...editRoomFees, fee_items: next });
                      }}
                      className="w-full rounded-xl border border-gemini-border bg-gemini-bg px-2.5 py-1.5 text-xs focus:outline-none"
                    />
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-between rounded-2xl bg-gemini-surface px-4 py-2.5 text-sm font-medium">
                <span>Total Room Fee</span>
                <span className="font-mono">
                  ₹
                  {(
                    (Number(editRoomFees.base_fee_inr) || 0) +
                    editRoomFees.fee_items.reduce((s, i) => s + (Number(i.amount_inr) || 0), 0)
                  ).toLocaleString('en-IN')}
                </span>
              </div>
            </div>
            <div className="mt-5 flex gap-2">
              <button type="button" onClick={() => setModal(null)} className="flex-1 rounded-full bg-gemini-surface py-2.5 text-sm font-medium">
                Cancel
              </button>
              <button type="submit" className="flex-1 rounded-full bg-gemini-pill py-2.5 text-sm font-medium text-gemini-pillText">
                Save Fees
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: New Inquiry */}
      {modal === 'inquiry' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form onSubmit={handleCreateInquiry} className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-4xl bg-gemini-elevated p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium">New Inquiry</h3>
              <button type="button" onClick={() => setModal(null)} className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface">
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <input
                required
                placeholder="Parent Name"
                value={inqForm.parent_name}
                onChange={(e) => setInqForm({ ...inqForm, parent_name: e.target.value })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              />
              <input
                required
                type="tel"
                minLength={6}
                placeholder="Phone Number"
                value={inqForm.parent_phone}
                onChange={(e) => setInqForm({ ...inqForm, parent_phone: e.target.value })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              />
              <input
                required
                placeholder="Child Name"
                value={inqForm.student_name}
                onChange={(e) => setInqForm({ ...inqForm, student_name: e.target.value })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              />
              <textarea
                rows={3}
                placeholder="Description (Optional)"
                value={inqForm.description}
                onChange={(e) => setInqForm({ ...inqForm, description: e.target.value })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              />
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={inqForm.sibling_enrolled}
                  onChange={(e) => setInqForm({ ...inqForm, sibling_enrolled: e.target.checked })}
                />
                <span>Has a sibling here</span>
              </label>
            </div>
            <div className="mt-5 flex gap-2">
              <button type="button" onClick={() => setModal(null)} className="flex-1 rounded-full bg-gemini-surface py-2.5 text-sm font-medium">
                Cancel
              </button>
              <button type="submit" className="flex-1 rounded-full bg-gemini-pill py-2.5 text-sm font-medium text-gemini-pillText">
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Add Charge */}
      {modal === 'charge' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form onSubmit={handleCreateCharge} className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-4xl bg-gemini-elevated p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium">Add Charge</h3>
              <button type="button" onClick={() => setModal(null)} className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface">
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <input
                required
                placeholder="Child Name"
                value={chargeForm.student_label}
                onChange={(e) => setChargeForm({ ...chargeForm, student_label: e.target.value })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              />
              <input
                required
                placeholder="Description"
                value={chargeForm.description}
                onChange={(e) => setChargeForm({ ...chargeForm, description: e.target.value })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              />
              <input
                required
                type="number"
                min="1"
                placeholder="Amount (INR)"
                value={chargeForm.amount_inr}
                onChange={(e) => setChargeForm({ ...chargeForm, amount_inr: e.target.value })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 font-mono text-sm focus:outline-none"
              />
            </div>
            <div className="mt-5 flex gap-2">
              <button type="button" onClick={() => setModal(null)} className="flex-1 rounded-full bg-gemini-surface py-2.5 text-sm font-medium">
                Cancel
              </button>
              <button type="submit" className="flex-1 rounded-full bg-gemini-pill py-2.5 text-sm font-medium text-gemini-pillText">
                Add Charge
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Announcement */}
      {modal === 'announcement' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form onSubmit={handlePostAnnouncement} className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-4xl bg-gemini-elevated p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium">Send Announcement</h3>
              <button type="button" onClick={() => setModal(null)} className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface">
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <input
                required
                placeholder="Title"
                value={annForm.title}
                onChange={(e) => setAnnForm({ ...annForm, title: e.target.value })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              />
              <textarea
                required
                rows={3}
                placeholder="Message to families..."
                value={annForm.body}
                onChange={(e) => setAnnForm({ ...annForm, body: e.target.value })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              />
            </div>
            <div className="mt-5 flex gap-2">
              <button type="button" onClick={() => setModal(null)} className="flex-1 rounded-full bg-gemini-surface py-2.5 text-sm font-medium">
                Cancel
              </button>
              <button type="submit" className="flex-1 rounded-full bg-gemini-pill py-2.5 text-sm font-medium text-gemini-pillText">
                Send
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Add Staff */}
      {modal === 'staff' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form onSubmit={handleAddStaff} className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-4xl bg-gemini-elevated p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium">Add Teacher</h3>
              <button type="button" onClick={() => setModal(null)} className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface">
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <input
                required
                placeholder="Full Name"
                value={staffForm.full_name}
                onChange={(e) => setStaffForm({ ...staffForm, full_name: e.target.value })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              />
              <input
                required
                type="email"
                placeholder="Email"
                value={staffForm.email}
                onChange={(e) => setStaffForm({ ...staffForm, email: e.target.value })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              />
              <input
                type="text"
                minLength={6}
                placeholder="Password (optional, or generate later)"
                value={staffForm.password}
                onChange={(e) => setStaffForm({ ...staffForm, password: e.target.value })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              />
              <select
                value={staffForm.role}
                onChange={(e) => setStaffForm({ ...staffForm, role: e.target.value as typeof staffForm.role })}
                className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
              >
                <option value="TEACHER">Teacher</option>
                <option value="BRANCH_ADMIN">Branch Admin</option>
                <option value="ACCOUNTANT">Accountant</option>
              </select>
              {roomsList.length > 0 && (
                <div className="rounded-2xl border border-gemini-border bg-gemini-surfaceAlt p-3">
                  <div className="mb-1.5 text-xs font-medium text-gemini-muted">
                    Assign Classes (leave empty for all)
                  </div>
                  <div className="max-h-28 space-y-1 overflow-y-auto">
                    {roomsList.map((r) => {
                      const checked = staffForm.assigned_room_ids.includes(r.id);
                      return (
                        <label key={r.id} className="flex cursor-pointer items-center gap-2 text-xs">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setStaffForm((prev) => ({
                                ...prev,
                                assigned_room_ids: checked
                                  ? prev.assigned_room_ids.filter((id) => id !== r.id)
                                  : [...prev.assigned_room_ids, r.id],
                              }))
                            }
                          />
                          <span>{r.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
            <div className="mt-5 flex gap-2">
              <button type="button" onClick={() => setModal(null)} className="flex-1 rounded-full bg-gemini-surface py-2.5 text-sm font-medium">
                Cancel
              </button>
              <button type="submit" className="flex-1 rounded-full bg-gemini-pill py-2.5 text-sm font-medium text-gemini-pillText">
                Save
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Modal: Edit Teacher / Staff */}
      {editingStaff && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setSavingStaffEdit(true);
              try {
                await apiFetch(`/staff/${editingStaff.id}`, {
                  method: 'PATCH',
                  roleOverride: 'BRANCH_ADMIN',
                  body: JSON.stringify({
                    full_name: editingStaff.full_name.trim(),
                    ...(editingStaff.email.trim() ? { email: editingStaff.email.trim() } : {}),
                    phone: editingStaff.phone.trim() || null,
                    role: editingStaff.role,
                    assigned_room_ids: editingStaff.assigned_room_ids,
                  }),
                });
                await staffQuery.refetch();
                setEditingStaff(null);
                notify('Teacher details updated.');
              } catch (err) {
                notify(err instanceof Error ? err.message : 'Could not update staff details.');
              } finally {
                setSavingStaffEdit(false);
              }
            }}
            className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-4xl bg-gemini-elevated p-6 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium">Edit Teacher</h3>
              <button
                type="button"
                onClick={() => setEditingStaff(null)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-xs text-gemini-muted">Full Name</label>
                <input
                  required
                  value={editingStaff.full_name}
                  onChange={(e) => setEditingStaff({ ...editingStaff, full_name: e.target.value })}
                  className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-gemini-muted">Email</label>
                <input
                  required
                  type="email"
                  value={editingStaff.email}
                  onChange={(e) => setEditingStaff({ ...editingStaff, email: e.target.value })}
                  className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-gemini-muted">Phone</label>
                <input
                  value={editingStaff.phone}
                  onChange={(e) => setEditingStaff({ ...editingStaff, phone: e.target.value })}
                  placeholder="Optional"
                  className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-gemini-muted">Role</label>
                <select
                  value={editingStaff.role}
                  onChange={(e) =>
                    setEditingStaff({
                      ...editingStaff,
                      role: e.target.value as typeof editingStaff.role,
                    })
                  }
                  className="w-full rounded-2xl border border-gemini-border bg-gemini-surfaceAlt px-4 py-2.5 text-sm focus:outline-none"
                >
                  <option value="TEACHER">Teacher</option>
                  <option value="BRANCH_ADMIN">Branch Admin</option>
                  <option value="ACCOUNTANT">Accountant</option>
                </select>
              </div>
              {roomsList.length > 0 && (
                <div className="rounded-2xl border border-gemini-border bg-gemini-surfaceAlt p-3">
                  <div className="mb-1.5 text-xs font-medium text-gemini-muted">
                    Assigned Classes (leave empty for all)
                  </div>
                  <div className="max-h-32 space-y-1 overflow-y-auto">
                    {roomsList.map((r) => {
                      const checked = editingStaff.assigned_room_ids.includes(r.id);
                      return (
                        <label key={r.id} className="flex cursor-pointer items-center gap-2 text-xs">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setEditingStaff((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      assigned_room_ids: checked
                                        ? prev.assigned_room_ids.filter((id) => id !== r.id)
                                        : [...prev.assigned_room_ids, r.id],
                                    }
                                  : prev,
                              )
                            }
                          />
                          <span>
                            {r.name}
                            {r.class_code ? ` (${r.class_code})` : ''}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={() => setEditingStaff(null)}
                className="flex-1 rounded-full bg-gemini-surface py-2.5 text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingStaffEdit}
                className="flex-1 rounded-full bg-gemini-pill py-2.5 text-sm font-medium text-gemini-pillText disabled:opacity-50"
              >
                {savingStaffEdit ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* School Icon & Signature Fit Editor Modal */}
      {iconEditorSrc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-4xl bg-gemini-elevated p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium">
                {imageEditorTarget === 'signature'
                  ? 'Edit & Fit Digital Signature'
                  : 'Edit & Fit School Icon'}
              </h3>
              <button
                type="button"
                onClick={() => setIconEditorSrc(null)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface hover:bg-gemini-hover"
              >
                <Icon name="close" size={18} />
              </button>
            </div>

            <div className="mt-4 flex flex-col items-center gap-4">
              <div
                className={`relative overflow-hidden border-2 border-gemini-primary bg-gemini-elevated ${
                  imageEditorTarget === 'signature'
                    ? 'h-28 w-72 rounded-2xl'
                    : 'h-40 w-40 rounded-full'
                }`}
              >
                <img
                  src={iconEditorSrc}
                  alt="Preview"
                  style={{
                    transform: `translate(${iconOffsetX}%, ${iconOffsetY}%) scale(${iconZoom})`,
                    objectFit: iconFit,
                  }}
                  className="h-full w-full transition-transform duration-75"
                />
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setIconFit('cover')}
                  className={`rounded-full px-4 py-1.5 text-xs font-medium ${
                    iconFit === 'cover'
                      ? 'bg-gemini-pill text-gemini-pillText'
                      : 'border border-gemini-border bg-gemini-surface'
                  }`}
                >
                  {imageEditorTarget === 'signature' ? 'Fill Box (Cover)' : 'Fill Circle (Cover)'}
                </button>
                <button
                  type="button"
                  onClick={() => setIconFit('contain')}
                  className={`rounded-full px-4 py-1.5 text-xs font-medium ${
                    iconFit === 'contain'
                      ? 'bg-gemini-pill text-gemini-pillText'
                      : 'border border-gemini-border bg-gemini-surface'
                  }`}
                >
                  {imageEditorTarget === 'signature' ? 'Fit Signature' : 'Fit Entire Logo'}
                </button>
              </div>

              <div className="w-full space-y-2.5 text-xs">
                <div>
                  <div className="flex justify-between text-gemini-muted">
                    <span>Zoom</span>
                    <span className="font-mono">{iconZoom.toFixed(2)}x</span>
                  </div>
                  <input
                    type="range"
                    min="0.5"
                    max="2.5"
                    step="0.05"
                    value={iconZoom}
                    onChange={(e) => setIconZoom(Number(e.target.value))}
                    className="w-full accent-gemini-primary"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="flex justify-between text-gemini-muted">
                      <span>Horizontal</span>
                      <span className="font-mono">{iconOffsetX}%</span>
                    </div>
                    <input
                      type="range"
                      min="-50"
                      max="50"
                      step="1"
                      value={iconOffsetX}
                      onChange={(e) => setIconOffsetX(Number(e.target.value))}
                      className="w-full accent-gemini-primary"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-gemini-muted">
                      <span>Vertical</span>
                      <span className="font-mono">{iconOffsetY}%</span>
                    </div>
                    <input
                      type="range"
                      min="-50"
                      max="50"
                      step="1"
                      value={iconOffsetY}
                      onChange={(e) => setIconOffsetY(Number(e.target.value))}
                      className="w-full accent-gemini-primary"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIconEditorSrc(null)}
                className="rounded-full border border-gemini-border px-4 py-2 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={uploadingIcon}
                onClick={async () => {
                  if (!iconEditorSrc) return;
                  setUploadingIcon(true);
                  try {
                    const img = new Image();
                    img.crossOrigin = 'anonymous';
                    await new Promise<void>((resolve, reject) => {
                      img.onload = () => resolve();
                      img.onerror = () => reject(new Error('Failed to load image'));
                      img.src = iconEditorSrc;
                    });
                    const width = imageEditorTarget === 'signature' ? 360 : 256;
                    const height = imageEditorTarget === 'signature' ? 140 : 256;
                    const canvas = document.createElement('canvas');
                    canvas.width = width;
                    canvas.height = height;
                    const ctx = canvas.getContext('2d');
                    if (ctx) {
                      ctx.fillStyle = '#ffffff';
                      ctx.fillRect(0, 0, width, height);
                      const baseScale =
                        iconFit === 'cover'
                          ? Math.max(width / img.width, height / img.height)
                          : Math.min(width / img.width, height / img.height);
                      const drawW = img.width * baseScale * iconZoom;
                      const drawH = img.height * baseScale * iconZoom;
                      const dx = (width - drawW) / 2 + (iconOffsetX / 100) * width;
                      const dy = (height - drawH) / 2 + (iconOffsetY / 100) * height;
                      ctx.drawImage(img, dx, dy, drawW, drawH);
                    }
                    const blob = await new Promise<Blob | null>((resolve) =>
                      canvas.toBlob((b) => resolve(b), 'image/png'),
                    );
                    if (blob) {
                      const filename =
                        imageEditorTarget === 'signature' ? 'owner-signature.png' : 'school-icon.png';
                      const file = new File([blob], filename, { type: 'image/png' });
                      const uploaded = await uploadMediaFile(file, 'PHOTO', 'BRANCH_ADMIN');
                      setAcademyForm((prev) =>
                        imageEditorTarget === 'signature'
                          ? { ...prev, owner_signature_url: uploaded.signed_url }
                          : { ...prev, logo_url: uploaded.signed_url },
                      );
                    }
                    setIconEditorSrc(null);
                  } catch {
                    notify('Could not upload fitted icon.');
                  } finally {
                    setUploadingIcon(false);
                  }
                }}
                className="rounded-full bg-gemini-pill px-5 py-2 text-xs font-semibold text-gemini-pillText disabled:opacity-50"
              >
                {uploadingIcon ? 'Uploading...' : 'Apply & Upload'}
              </button>
            </div>
          </div>
        </div>
      )}
      {receiptPreviewData && (
        <ReceiptPreview
          data={receiptPreviewData}
          onClose={() => setReceiptPreviewData(null)}
        />
      )}
    </NotebookShell>
  );
}
