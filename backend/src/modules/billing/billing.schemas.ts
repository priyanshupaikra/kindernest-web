import { z } from 'zod';

export const CreateTuitionPlanSchema = z.object({
  name: z.string().min(1),
  frequency: z.enum(['WEEKLY', 'MONTHLY', 'TERM', 'ANNUAL']).default('MONTHLY'),
  amount_minor: z.number().int().positive(),
  currency: z.string().length(3).default('INR'),
});

export const ImportRatesSchema = z.object({
  csv: z.string().min(1),
});

export const CreateChargeSchema = z.object({
  student_id: z.string().uuid(),
  payer_id: z.string().uuid(),
  description: z.string().min(1),
  amount_minor: z.number().int().positive(),
  currency: z.string().length(3).default('INR'),
  due_date: z.string().optional(),
});

export const AttendanceChargesSchema = z.object({
  student_id: z.string().uuid(),
  payer_id: z.string().uuid(),
  overtime_minutes: z.number().int().positive(),
  rate_per_minute_minor: z.number().int().positive().default(1000),
  currency: z.string().length(3).default('INR'),
});

export const LateFeeSchema = z.object({
  invoice_id: z.string().uuid(),
  amount_minor: z.number().int().positive(),
  reason: z.string().default('Late payment fee'),
});

export const AutopayConfigSchema = z.object({
  invoice_id: z.string().uuid().optional(),
  trigger_now: z.boolean().default(false),
});

export const CollectInvoiceSchema = z.object({
  amount_minor: z.number().int().positive().optional(),
  method: z.string().min(1).default('CASH'),
});

export const CreateRazorpayOrderSchema = z.object({
  amount_minor: z.number().int().positive().optional(),
  /** Where PayU should send the browser back to (hosted-checkout gateways only). */
  return_url: z.string().url().max(500).optional(),
});

export const VerifyRazorpayPaymentSchema = z.object({
  razorpay_order_id: z.string().min(1),
  razorpay_payment_id: z.string().min(1),
  razorpay_signature: z.string().min(1),
  amount_minor: z.number().int().positive().optional(),
});

export const VerifyPaymentSchema = z.object({
  gateway: z.enum(['cashfree', 'razorpay', 'payu']).optional(),
  txnid: z.string().min(1).max(100).optional(),
  order_id: z.string().min(1).optional(),
  razorpay_order_id: z.string().min(1).optional(),
  razorpay_payment_id: z.string().min(1).optional(),
  razorpay_signature: z.string().min(1).optional(),
  amount_minor: z.number().int().positive().optional(),
});

export const GenerateMonthlyInvoicesSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/, 'Month must be YYYY-MM format'),
  due_date: z.string().optional(),
  student_id: z.string().uuid().optional(),
  room_id: z.string().uuid().optional(),
  custom_amount_minor: z.number().int().nonnegative().optional(),
  description: z.string().trim().max(200).optional(),
});

export const UpdateInvoiceAmountSchema = z.object({
  total_minor: z.number().int().nonnegative(),
  discount_reason: z.string().trim().max(200).optional(),
});

export const GatewaySettingsSchema = z.object({
  active: z.enum(['cashfree', 'razorpay', 'payu']).optional(),
  cashfree: z
    .object({
      app_id: z.string().trim().min(3).max(120),
      secret_key: z.string().trim().min(8).max(300).optional(),
      env: z.enum(['sandbox', 'production']).default('sandbox'),
    })
    .optional(),
  razorpay: z
    .object({
      key_id: z.string().trim().min(3).max(120),
      key_secret: z.string().trim().min(8).max(300).optional(),
    })
    .optional(),
  payu: z
    .object({
      merchant_key: z.string().trim().min(3).max(120),
      salt: z.string().trim().min(8).max(300).optional(),
      env: z.enum(['test', 'production']).default('test'),
    })
    .optional(),
});
