import { AppointmentStatus, type SyntheticAppointment } from '../types/domain';
import type { QueueWorkflowState } from './appWorkflows';

export type QueueUpdates = Record<string, QueueWorkflowState>;
export function queueState(status: AppointmentStatus): QueueWorkflowState {
  return status === AppointmentStatus.BOOKED || status === AppointmentStatus.CONFIRMED ? 'WAITING' : status;
}

// Sequence numbers restart per practitioner, branch and business day. Search
// filters and the patient's family scope must not change the number ahead.
export function patientsAhead(
  rows: readonly SyntheticAppointment[],
  target: SyntheticAppointment,
  updates: QueueUpdates,
) {
  const state = (row: SyntheticAppointment) => updates[row.id] ?? queueState(row.status);
  const rank = (row: SyntheticAppointment) => (state(row) === 'CHECKED_IN' ? 0 : 1);
  if (!['WAITING', 'CHECKED_IN'].includes(state(target))) return 0;
  return rows.filter(
    (row) =>
      row.branchId === target.branchId &&
      row.practitionerId === target.practitionerId &&
      row.kolkataBusinessDate === target.kolkataBusinessDate &&
      ['CHECKED_IN', 'WAITING'].includes(state(row)) &&
      (rank(row) < rank(target) || (rank(row) === rank(target) && row.queueSequence < target.queueSequence)),
  ).length;
}
