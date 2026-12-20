import { z } from 'zod';

export const CreateInquirySchema = z.object({
  parent_name: z.string().min(1),
  parent_email: z.string().email().optional(),
  parent_phone: z.string().min(6).optional(),
  student_name: z.string().min(1),
  description: z.string().max(1000).optional(),
  sibling_enrolled: z.boolean().optional().default(false),
  desired_start: z.string().optional(),
});

export const UpdateInquiryStageSchema = z.object({
  stage: z.enum([
    'NEW_INQUIRY',
    'TOUR_SCHEDULED',
    'WAITLISTED',
    'OFFER_SENT',
    'ENROLLED',
    'ARCHIVED',
  ]),
});

export const SendOfferSchema = z.object({
  inquiry_id: z.string().uuid(),
  start_date: z.string(),
  program_id: z.string().uuid().optional(),
});

export const ConvertInquirySchema = z.object({
  room_id: z.string().uuid().optional(),
  dob: z.string().optional(),
  tuition_amount_minor: z.number().int().nonnegative().optional(),
  packet_completed: z.boolean().default(true),
});

export const CreatePacketSchema = z.object({
  title: z.string().min(1),
  fields: z.array(z.string().min(1)).default([]),
  required: z.boolean().default(true),
});
