/**
 * Event catalog published to the Notification Service (notification/).
 *
 * Every event is registered once per tenant (organization) through the
 * idempotent POST /api/v1/management/register-publisher call. Templates are
 * deliberately thin ({{title}} / {{body}}): this backend composes the final
 * text, so wording lives next to the business code that knows the facts.
 */

export const NOTIFICATION_MODULE_ID = 'playschool-erp';

export type NotificationEventType =
  | 'InvoiceCreated'
  | 'InvoiceDueSoon'
  | 'InvoiceOverdue'
  | 'PaymentReceived'
  | 'PaymentFailed'
  | 'PaymentLinkShared'
  | 'ChatMessageSent'
  | 'AnnouncementPosted'
  | 'ReminderDue';

export type NotificationPriority = 'CRITICAL' | 'NORMAL' | 'BULK';

export const NOTIFICATION_EVENT_PRIORITY: Record<NotificationEventType, NotificationPriority> = {
  InvoiceCreated: 'NORMAL',
  InvoiceDueSoon: 'NORMAL',
  InvoiceOverdue: 'CRITICAL',
  PaymentReceived: 'NORMAL',
  PaymentFailed: 'CRITICAL',
  PaymentLinkShared: 'NORMAL',
  ChatMessageSent: 'NORMAL',
  AnnouncementPosted: 'BULK',
  ReminderDue: 'NORMAL',
};

export const NOTIFICATION_EVENT_TYPES = Object.keys(
  NOTIFICATION_EVENT_PRIORITY,
) as NotificationEventType[];

/** Who should receive the event. Interpreted by the notification-integration resolver. */
export type NotificationAudience =
  | { kind: 'GUARDIANS_OF_STUDENT'; studentId: string; alsoRoles?: NotificationAudienceRole[] }
  | { kind: 'ROLES'; roles: NotificationAudienceRole[] }
  | { kind: 'USERS'; userIds: string[] };

/** HQ_SUPER_ADMIN is intentionally not addressable. */
export type NotificationAudienceRole = 'BRANCH_ADMIN' | 'TEACHER' | 'STAFF' | 'ACCOUNTANT' | 'PARENT';

export const ADDRESSABLE_ROLES: readonly NotificationAudienceRole[] = [
  'BRANCH_ADMIN',
  'TEACHER',
  'STAFF',
  'ACCOUNTANT',
  'PARENT',
];

/** Payload carried on every event; the resolver and the in-app delivery both read it. */
export interface NotificationEventPayload {
  title: string;
  body: string;
  /** App/web route to open on tap, e.g. /family/billing/<id>. */
  link?: string;
  entityType?: string;
  entityId?: string;
  branchId: string | null;
  audience: NotificationAudience;
  /** Never notify the person who caused the event (e.g. the chat sender). */
  excludeUserId?: string;
}

export function registrationEvents() {
  return NOTIFICATION_EVENT_TYPES.map((eventType) => ({
    eventType,
    templateIdentity: eventType,
    significanceDecision: 'NOTIFY' as const,
    template: { subject: '{{title}}', body: '{{body}}' },
  }));
}
