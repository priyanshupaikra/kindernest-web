import { z } from 'zod';

export const CreateThreadSchema = z.object({
  kind: z.enum(['TEACHER', 'STAFF', 'ADMIN', 'CLASS']),
  student_id: z.string().uuid().optional(),
  family_id: z.string().uuid().optional(),
  room_id: z.string().uuid().optional(),
});

export const SendMessageSchema = z.object({
  topic: z.string().default('General'),
  body: z.string().min(1),
  is_urgent: z.boolean().default(false),
  client_msg_id: z.string().uuid().optional(),
});

export const AnnouncementSchema = z.object({
  title: z.string().min(1),
  body: z.string().min(1),
  audience_scope: z.enum(['BRANCH', 'ROOM']).default('BRANCH'),
  room_id: z.string().uuid().optional(),
});

export const NewsletterSchema = z.object({
  title: z.string().min(1),
  body: z.string().min(1),
  channels: z.array(z.enum(['EMAIL', 'WHATSAPP', 'APP'])).default(['APP', 'EMAIL']),
});

export const QuietHoursSchema = z.object({
  start: z.string().regex(/^\d{2}:\d{2}$/),
  end: z.string().regex(/^\d{2}:\d{2}$/),
});

export const BroadcastSchema = z.object({
  mode: z.enum(['GROUP', 'DIRECT']).default('GROUP'),
  title: z.string().min(1).max(120),
  body: z.string().min(1).max(500),
  audiences: z.array(z.enum(['BRANCH_ADMIN', 'TEACHER', 'STAFF', 'PARENT', 'STUDENT'])).default([]),
  recipient_email: z.string().email().optional(),
  channels: z.array(z.enum(['IN_APP', 'WEB_PUSH', 'FCM_PUSH'])).default(['IN_APP']),
  scheduled_at: z.string().optional(),
});

export const RescheduleBroadcastSchema = z.object({
  scheduled_at: z.string().min(1),
});
