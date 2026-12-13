import { z } from 'zod';
import { apiClient } from '../api/apiClient';
import { BranchId } from '../types/domain';
import type { PendingBookingIntent } from './screenRegistry';

const code = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const label = z.string().trim().min(1).max(128);
const branch = z.strictObject({
  id: z.enum(BranchId),
  locality: label,
  capacity_window_minutes: z.literal(30),
});
export type PublicBranch = z.infer<typeof branch>;
const item = z
  .strictObject({
    branch_id: z.enum(BranchId),
    service_code: code,
    title: label,
    stream: z.enum(['DIET_NUTRITION', 'CLINICAL_CONSULT', 'DIAGNOSTIC_LAB']),
    price_paise: z.int().positive().nullable(),
    is_package: z.boolean(),
    is_outsourced: z.boolean(),
    glucose_protocol: z.enum(['NOT_APPLICABLE', 'FASTING', 'RANDOM']),
    consultation: z.boolean(),
  })
  .refine(
    (s) =>
      !s.consultation ||
      (s.stream !== 'DIAGNOSTIC_LAB' && !s.is_package && !s.is_outsourced && s.price_paise !== null),
  );
export type Offering = z.infer<typeof item>;
const slot = z
  .strictObject({
    branch_id: z.enum(BranchId),
    slot_id: z.uuid(),
    resource_code: code,
    service_code: code,
    start_at: z.iso.datetime({ offset: true }),
    end_at: z.iso.datetime({ offset: true }),
    remaining_capacity: z.int().positive(),
    version: z.int().positive(),
  })
  .refine((s) => Date.parse(s.end_at) - Date.parse(s.start_at) === 1800000);
export type PublicSlot = z.infer<typeof slot>;

export function parseOfferings(data: unknown, scope: BranchId) {
  return z
    .array(item)
    .refine(
      (rows) =>
        rows.every((r) => r.branch_id === scope) &&
        new Set(rows.map((r) => r.service_code)).size === rows.length,
    )
    .parse(data);
}
export function parseWindows(data: unknown, scope: BranchId, service: string) {
  return z
    .array(slot)
    .max(100)
    .refine((rows) => rows.every((r) => r.branch_id === scope && r.service_code === service))
    .parse(data)
    .filter((r) => Date.parse(r.start_at) > Date.now());
}
async function read(path: string) {
  const result = await apiClient.requestWithTimeout('/api/v1/branches' + path, { cache: 'no-store' });
  if (!result.ok) throw Error('Catalogue unavailable');
  return result.data;
}
export async function publicBranches() {
  return z
    .array(branch)
    .refine((rows) => new Set(rows.map((r) => r.id)).size === rows.length)
    .parse(await read(''));
}
export async function publicOfferings(scope: BranchId) {
  return parseOfferings(await read(`/${z.enum(BranchId).parse(scope)}/catalogue`), scope);
}
export async function publicWindows(scope: BranchId, service: string) {
  return parseWindows(
    await read(`/${z.enum(BranchId).parse(scope)}/availability?service_code=${code.parse(service)}`),
    scope,
    service,
  );
}

// A draft identifies a selection, not authority or a quote. The server rechecks
// the resource, price and capacity on hold and again on reservation.
export function consultationForCheckout(rows: Offering[], draft: PendingBookingIntent) {
  const source = rows.find((r) => r.branch_id === draft.branchId && r.service_code === draft.itemId);
  if (
    !source?.consultation ||
    !source.price_paise ||
    (draft.familyMemberId !== 'fam-self' && !z.uuid().safeParse(draft.familyMemberId).success) ||
    draft.mode !== 'APPOINTMENT'
  )
    return null;
  return {
    id: source.service_code,
    title: source.title,
    pricePaise: source.price_paise,
    branch: source.branch_id,
    stream: 'CLINICAL_CONSULTATION' as const,
    availabilityStatus: 'CONFIRMED_AVAILABLE' as const,
    isOutsourced: false,
    resourceId: draft.practitionerId,
    slotUtcIso: draft.slotUtcIso,
  };
}
export type PublicConsultation = NonNullable<ReturnType<typeof consultationForCheckout>>;
