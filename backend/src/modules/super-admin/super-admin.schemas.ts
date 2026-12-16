import { z } from 'zod';

export const OnboardRoomSchema = z.object({
  name: z.string().min(1),
  age_band: z.string().min(1),
  capacity: z.number().int().positive().default(12),
  max_ratio: z.number().int().positive().default(6),
});

export const OnboardSchoolSchema = z.object({
  school_name: z.string().min(2),
  region_pack: z.enum(['IN', 'US', 'UK', 'AE']).default('IN'),
  timezone: z.string().min(2).default('Asia/Kolkata'),
  currency: z.string().length(3).default('INR'),
  branch_name: z.string().min(2),
  quiet_hours_start: z.string().default('21:00'),
  quiet_hours_end: z.string().default('07:00'),
  rooms: z.array(OnboardRoomSchema).default([]),
  logo_url: z.string().optional(),
  admin_name: z.string().min(2),
  admin_email: z.string().email(),
  admin_password: z.string().min(6),
});

export const CreateBranchSchema = z.object({
  name: z.string().min(2),
  quick_scan: z.boolean().default(true),
});

export const UpdateSchoolLogoSchema = z.object({
  logo_url: z.string(),
});

export const CreateGlobalUserSchema = z.object({
  full_name: z.string().min(2),
  email: z.string().email(),
  password: z.string().min(6),
  organization_id: z.string().uuid(),
  branch_id: z.string().uuid().optional(),
  role: z.enum([
    'HQ_SUPER_ADMIN',
    'BRANCH_ADMIN',
    'TEACHER',
    'STAFF',
    'ACCOUNTANT',
    'PARENT',
  ]),
  pin: z.string().regex(/^\d{4,6}$/).optional(),
});
