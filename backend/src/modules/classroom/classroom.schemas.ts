import { z } from 'zod';

export const BatchActivitiesSchema = z.object({
  student_ids: z.array(z.string().uuid()).min(1),
  room_id: z.string().uuid(),
  type: z.enum(['MEAL', 'NAP', 'POTTY', 'PHOTO', 'MEDS', 'HEALTH', 'NOTE']),
  data: z.record(z.unknown()).default({}),
  visibility: z.enum(['FAMILY', 'STAFF_ONLY']).default('FAMILY'),
  occurred_at: z.string().datetime().optional(),
  media_ids: z.array(z.string().uuid()).default([]),
  client_event_id: z.string().uuid().optional(),
});

export const UpdateActivitySchema = z.object({
  data: z.record(z.unknown()),
});

export const MAX_MEDIA_FILE_BYTES = 50 * 1024 * 1024; // 50 MB

export const ALLOWED_MEDIA_CONTENT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-m4v',
] as const;

export const MediaUploadUrlSchema = z.object({
  filename: z.string().min(1).max(255),
  kind: z.enum(['PHOTO', 'VIDEO']).default('PHOTO'),
  content_type: z
    .string()
    .refine(
      (val) => (ALLOWED_MEDIA_CONTENT_TYPES as readonly string[]).includes(val),
      'Only image and video files are supported (PDFs and documents are not allowed).',
    )
    .default('image/jpeg'),
  file_size: z
    .number()
    .int()
    .positive()
    .max(MAX_MEDIA_FILE_BYTES, 'File size exceeds the 50 MB maximum limit.')
    .optional(),
});

export const MilestoneSchema = z.object({
  student_ids: z.array(z.string().uuid()).min(1),
  room_id: z.string().uuid(),
  domain: z.string().min(1),
  title: z.string().min(1),
  notes: z.string().optional(),
  media_ids: z.array(z.string().uuid()).default([]),
});

export const CreateIncidentSchema = z.object({
  student_id: z.string().uuid(),
  type: z.string().min(1),
  description: z.string().min(1),
  action_taken: z.string().min(1),
  occurred_at: z.string().datetime().optional(),
});

export const CreateIncidentAddendumSchema = z.object({
  note: z.string().min(1),
});

export const PinActivitySchema = z.object({
  duration_hours: z.union([
    z.literal(0),
    z.literal(1),
    z.literal(6),
    z.literal(12),
    z.literal(24),
    z.literal(720),
  ]),
});
