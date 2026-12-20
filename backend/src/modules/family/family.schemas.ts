import { z } from 'zod';

export const ParentPhotoSchema = z.object({
  student_id: z.string().uuid(),
  media_id: z.string().uuid(),
  caption: z.string().optional(),
});

export const ReportMediaSchema = z.object({
  reason: z.string().min(1),
});

export const PayInvoiceSchema = z.object({
  payment_method_id: z.string().uuid().optional(),
  psp_token: z.string().min(1).optional(),
  amount_minor: z.number().int().positive().optional(),
});

export const AttachPaymentMethodSchema = z.object({
  provider: z.enum(['stripe', 'razorpay']),
  psp_token: z.string().min(1),
  is_autopay: z.boolean().default(false),
});

export const FamilySendMessageSchema = z.object({
  topic: z.string().default('General'),
  body: z.string().min(1),
  client_msg_id: z.string().uuid().optional(),
});

export const UpdateAllergiesSchema = z.object({
  allergens: z.array(z.string().min(1)),
  medical_notes: z.string().optional(),
});

export const CreateImmunizationSchema = z.object({
  vaccine_name: z.string().min(1),
  status: z.string().min(1),
  expires_at: z.string().optional(),
  document_key: z.string().optional(),
});

export const CreatePickupSchema = z.object({
  full_name: z.string().min(1),
  relation: z.string().min(1),
  phone: z.string().min(6).optional(),
  pin: z.string().regex(/^\d{4,6}$/).optional(),
});

export const OneTimePickupSchema = z.object({
  full_name: z.string().min(1),
  relation: z.string().min(1),
  phone: z.string().min(6).optional(),
  valid_date: z.string(),
});

export const FamilyAbsenceSchema = z.object({
  student_id: z.string().uuid(),
  date: z.string().optional(),
  reason: z.string().min(1),
});

export const SubmitFormSchema = z.object({
  responses: z.record(z.unknown()),
  signed_by: z.string().min(1),
});
