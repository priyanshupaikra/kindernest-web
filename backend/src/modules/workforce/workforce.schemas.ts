import { z } from 'zod';

const StaffItemSchema = z.object({
  full_name: z.string().min(1),
  email: z.string().email().optional(),
  phone: z.string().min(6).optional(),
  password: z.string().min(6).optional(),
  role: z.enum(['BRANCH_ADMIN', 'TEACHER', 'STAFF', 'ACCOUNTANT']).default('TEACHER'),
  is_qualified: z.boolean().default(true),
  assigned_room_ids: z.array(z.string().uuid()).default([]),
  pin: z.string().regex(/^\d{4,6}$/).optional(),
});

export const CreateStaffSchema = z.union([
  StaffItemSchema,
  z.object({ staff: z.array(StaffItemSchema).min(1) }),
]);

export const UpdateStaffSchema = z.object({
  full_name: z.string().min(1).optional(),
  email: z.string().email().optional(),
  phone: z.string().min(6).nullable().optional(),
  role: z.enum(['BRANCH_ADMIN', 'TEACHER', 'STAFF', 'ACCOUNTANT']).optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
  assigned_room_ids: z.array(z.string().uuid()).optional(),
});

export const InviteStaffSchema = z.object({
  staff_ids: z.array(z.string().uuid()).min(1),
});

export const CreateCredentialSchema = z.object({
  name: z.string().min(1),
  expires_at: z.string(),
});

export const ClockInSchema = z.object({
  room_id: z.string().uuid().optional(),
  source: z.enum(['KIOSK', 'MOBILE', 'WEB']).default('WEB'),
  device_id: z.string().optional(),
});

export const ClockOutSchema = z.object({
  entry_id: z.string().uuid().optional(),
});

export const TimeOffSchema = z.object({
  start_date: z.string(),
  end_date: z.string(),
  reason: z.string().min(1),
});
