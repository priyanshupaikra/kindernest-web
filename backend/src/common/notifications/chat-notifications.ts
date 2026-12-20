import { NotificationAudienceRole } from './notification-events';
import { PublishNotificationInput } from './notification-publisher.service';

type ThreadKind = 'TEACHER' | 'STAFF' | 'ADMIN' | 'CLASS';

const STAFF_ROLE_BY_THREAD_KIND: Record<ThreadKind, NotificationAudienceRole[]> = {
  TEACHER: ['TEACHER', 'BRANCH_ADMIN'],
  STAFF: ['STAFF', 'BRANCH_ADMIN'],
  ADMIN: ['BRANCH_ADMIN'],
  CLASS: ['TEACHER', 'BRANCH_ADMIN'],
};

const preview = (text: string) => (text.length > 120 ? `${text.slice(0, 117)}...` : text);

export interface ChatMessageRef {
  orgId: string;
  branchId: string;
  threadId: string;
  messageId: string;
  senderId: string;
  senderName?: string;
  body: string;
  isUrgent?: boolean;
  studentId: string | null;
  threadKind: ThreadKind;
}

/** Staff -> family: notify the student's approved guardians. */
export function chatToFamilyEvent(m: ChatMessageRef): PublishNotificationInput | null {
  if (!m.studentId) return null;
  return {
    eventType: 'ChatMessageSent',
    orgId: m.orgId,
    branchId: m.branchId,
    aggregateId: m.messageId,
    idempotencyKey: 'sent',
    payload: {
      title: m.senderName ? `New message from ${m.senderName}` : 'New message',
      body: preview(m.body),
      link: `/family/messages?thread=${m.threadId}`,
      entityType: 'thread',
      entityId: m.threadId,
      audience: { kind: 'GUARDIANS_OF_STUDENT', studentId: m.studentId },
      excludeUserId: m.senderId,
    },
  };
}

/** Parent -> staff: notify the staff roles that own this kind of thread. */
export function chatToStaffEvent(m: ChatMessageRef): PublishNotificationInput {
  return {
    eventType: 'ChatMessageSent',
    orgId: m.orgId,
    branchId: m.branchId,
    aggregateId: m.messageId,
    idempotencyKey: 'sent',
    payload: {
      title: m.senderName ? `New message from ${m.senderName}` : 'New parent message',
      body: preview(m.body),
      link: `/teacher/messages?thread=${m.threadId}`,
      entityType: 'thread',
      entityId: m.threadId,
      audience: { kind: 'ROLES', roles: STAFF_ROLE_BY_THREAD_KIND[m.threadKind] },
      excludeUserId: m.senderId,
    },
  };
}
