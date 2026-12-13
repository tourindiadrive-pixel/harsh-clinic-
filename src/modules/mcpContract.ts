import { z } from 'zod';
import { BranchId, UserRole } from '../types/domain';

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/);
const key = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/);
const version = z.int().positive();
const confirmation = {
  confirmation_token: z.string().regex(/^[0-9]{13}\.[a-f0-9]{64}$/),
  idempotency_key: key,
};
const appointment = { appointment_id: id, version, ...confirmation };

export const schemas = {
  check_availability: z.strictObject({
    branch_id: z.enum(BranchId),
    service_id: id,
    date: z.iso.date(),
    practitioner_id: id.optional(),
  }),
  book_appointment: z.strictObject({ hold_id: id, patient_id: id, ...confirmation }),
  reschedule_appointment: z.strictObject({ ...appointment, new_slot_id: id }),
  cancel_appointment: z.strictObject(appointment),
  send_reminder: z.strictObject({
    appointment_id: id,
    channel: z.enum(['WHATSAPP', 'EMAIL', 'SMS']),
    purpose: z.literal('60M_REMINDER'),
    idempotency_key: key,
  }),
};
export type Tool = keyof typeof schemas;
export const tools = Object.keys(schemas) as Tool[];
const tool = z.enum(tools);
export const envelope = z.strictObject({ toolName: tool, arguments: z.unknown() });
export type Command = {
  [K in Tool]: { toolName: K; arguments: z.infer<(typeof schemas)[K]> };
}[Tool];
export type Mutation = Exclude<Command, { toolName: 'check_availability' }>;

export const identity = z.object({
  orgId: z.literal('org-precure-healthcare'),
  accountId: id,
  role: z.enum(UserRole),
  branches: z.array(z.enum(BranchId)).nonempty(),
  permissions: z.array(tool),
  // Only self and active family grants with appointment-management rights.
  managedPatients: z.array(id),
});
export type Identity = z.infer<typeof identity>;

// Returned by the shared service only after checking current access and state.
export const target = z.object({
  authorized: z.literal(true),
  branchId: z.enum(BranchId),
  patientId: id,
  amountPaise: z.int().nonnegative(),
  version: version.optional(),
  selection: z.string().min(1).max(1024).optional(),
});
export type Target = z.infer<typeof target>;

export const availability = z.object({
  slots: z
    .array(
      z.object({
        slot_id: id,
        start_at: z.iso.datetime({ offset: true }),
        end_at: z.iso.datetime({ offset: true }),
        remaining_capacity: z.int().nonnegative(),
        version,
      })
    )
    .max(200),
});
export const receipt = z.object({ accepted: z.literal(true) });
export type Output = z.infer<typeof availability> | z.infer<typeof receipt>;
