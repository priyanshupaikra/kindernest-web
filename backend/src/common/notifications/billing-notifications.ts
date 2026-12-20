import { PublishNotificationInput } from './notification-publisher.service';

/** Minimal invoice shape shared by billing + webhook call sites (serialized or raw). */
export interface InvoiceRef {
  id: string;
  orgId: string;
  branchId: string;
  studentId: string;
  currency: string;
  totalMinor: number;
}

export function formatMoney(amountMinor: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(amountMinor / 100);
  } catch {
    return `${currency} ${(amountMinor / 100).toFixed(2)}`;
  }
}

const invoiceLink = (id: string) => `/family/billing?invoice=${id}`;

export function invoiceCreatedEvent(inv: InvoiceRef, description: string, dueDate: string): PublishNotificationInput {
  return {
    eventType: 'InvoiceCreated',
    orgId: inv.orgId,
    branchId: inv.branchId,
    aggregateId: inv.id,
    idempotencyKey: 'created',
    payload: {
      title: 'New invoice',
      body: `${description}: ${formatMoney(inv.totalMinor, inv.currency)}, due ${dueDate}.`,
      link: invoiceLink(inv.id),
      entityType: 'invoice',
      entityId: inv.id,
      audience: { kind: 'GUARDIANS_OF_STUDENT', studentId: inv.studentId },
    },
  };
}

export function invoiceOverdueEvent(inv: InvoiceRef, reason: string): PublishNotificationInput {
  return {
    eventType: 'InvoiceOverdue',
    orgId: inv.orgId,
    branchId: inv.branchId,
    aggregateId: inv.id,
    // A new overdue notice per distinct total (late fee added) but not per retry.
    idempotencyKey: `overdue:${inv.totalMinor}`,
    payload: {
      title: 'Invoice overdue',
      body: `${reason}. Outstanding total: ${formatMoney(inv.totalMinor, inv.currency)}.`,
      link: invoiceLink(inv.id),
      entityType: 'invoice',
      entityId: inv.id,
      audience: { kind: 'GUARDIANS_OF_STUDENT', studentId: inv.studentId, alsoRoles: ['BRANCH_ADMIN'] },
    },
  };
}

export function paymentReceivedEvent(
  inv: InvoiceRef,
  paymentId: string,
  amountMinor: number,
  fullyPaid: boolean,
): PublishNotificationInput {
  return {
    eventType: 'PaymentReceived',
    orgId: inv.orgId,
    branchId: inv.branchId,
    aggregateId: inv.id,
    idempotencyKey: `payment:${paymentId}`,
    payload: {
      title: 'Payment received',
      body: `We received ${formatMoney(amountMinor, inv.currency)}${fullyPaid ? ' — invoice paid in full.' : '.'}`,
      link: invoiceLink(inv.id),
      entityType: 'invoice',
      entityId: inv.id,
      audience: {
        kind: 'GUARDIANS_OF_STUDENT',
        studentId: inv.studentId,
        alsoRoles: ['ACCOUNTANT', 'BRANCH_ADMIN'],
      },
    },
  };
}

export function paymentFailedEvent(inv: InvoiceRef, providerRef: string): PublishNotificationInput {
  return {
    eventType: 'PaymentFailed',
    orgId: inv.orgId,
    branchId: inv.branchId,
    aggregateId: inv.id,
    idempotencyKey: `failed:${providerRef}`,
    payload: {
      title: 'Payment failed',
      body: 'Your payment could not be completed. Please try again.',
      link: invoiceLink(inv.id),
      entityType: 'invoice',
      entityId: inv.id,
      audience: { kind: 'GUARDIANS_OF_STUDENT', studentId: inv.studentId, alsoRoles: ['ACCOUNTANT'] },
    },
  };
}

/** Pulls an InvoiceRef out of the serialized invoice billing methods return. */
export function refFromSerialized(inv: {
  id: string;
  organization_id: string;
  branch_id: string;
  student_id: string;
  currency: string;
  total_minor: number;
}): InvoiceRef {
  return {
    id: inv.id,
    orgId: inv.organization_id,
    branchId: inv.branch_id,
    studentId: inv.student_id,
    currency: inv.currency,
    totalMinor: inv.total_minor,
  };
}
