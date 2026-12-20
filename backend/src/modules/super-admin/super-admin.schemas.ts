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
  plan_id: z.string().uuid().optional(),
  cycle: z.enum(['MONTHLY', 'SIX_MONTH', 'YEARLY']).optional(),
  coupon_code: z.string().trim().optional(),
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

export const AssignSubscriptionSchema = z.object({
  organization_id: z.string().uuid(),
  plan_id: z.string().uuid().optional(),
  plan_name: z.string().trim().max(80).optional(),
  seat_limit: z.number().int().min(1).max(10000),
  cycle: z.enum(['MONTHLY', 'SIX_MONTH', 'YEARLY']),
  base_price_inr: z.number().int().nonnegative().optional(),
  coupon_code: z.string().trim().optional(),
});

export const CreatePlanSchema = z.object({
  name: z.string().trim().min(1).max(80),
  seat_limit: z.number().int().min(1).max(10000),
  description: z.string().trim().max(300).optional(),
  badge: z.string().trim().max(32).nullable().optional(),
  features: z.array(z.string().trim().min(1)).default([]),
  monthly_price_inr: z.number().int().nonnegative(),
  six_month_price_inr: z.number().int().nonnegative(),
  yearly_price_inr: z.number().int().nonnegative(),
  is_active: z.boolean().optional(),
  sort_order: z.number().int().optional(),
});

export const UpdatePlanSchema = CreatePlanSchema.partial();

export const UpdateSubscriptionStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'EXPIRED', 'SUSPENDED']),
});

export const CreateCouponSchema = z.object({
  code: z.string().trim().min(2).max(32),
  tier: z.enum(['BRONZE', 'SILVER', 'GOLD', 'FESTIVAL']),
  discount_type: z.enum(['PERCENT', 'FLAT_INR']),
  discount_value: z.number().int().positive(),
  valid_until: z.string().optional(),
  max_uses: z.number().int().positive().optional(),
});

export const UpdateCouponSchema = z.object({
  code: z.string().trim().min(2).max(32).optional(),
  tier: z.enum(['BRONZE', 'SILVER', 'GOLD', 'FESTIVAL']).optional(),
  discount_type: z.enum(['PERCENT', 'FLAT_INR']).optional(),
  is_active: z.boolean().optional(),
  discount_value: z.number().int().positive().optional(),
  valid_until: z.string().nullable().optional(),
  max_uses: z.number().int().positive().nullable().optional(),
});
