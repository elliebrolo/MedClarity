import type { Medication, ScheduleSlot } from '../shared/types.ts';

/**
 * Builds the patient's pharmacy-provided daily schedule WITHOUT ever moving doses
 * or generating a replacement schedule. Marks items without a set time so the
 * patient can check their bottle label or ask their pharmacist.
 */
export function buildPharmacySchedule(medications: Medication[]): ScheduleSlot[] {
  const slots: ScheduleSlot[] = [];

  for (const med of medications) {
    if (!med.scheduledTimes || med.scheduledTimes.length === 0) {
      slots.push({
        slotKey: `${med.id}@unscheduled`,
        medicationId: med.id,
        medicationName: med.name,
        strength: med.strength,
        scheduledTime: '',
        directions: med.directions,
        timingNotes: med.timingNotes,
        provenance: med.provenance,
        reminderEnabled: false,
        flags: [
          {
            kind: 'needs_timing_info',
            label: 'Needs timing info',
            explanation:
              'This medicine does not have a set time yet. Check the bottle label or ask your pharmacist when to take it.',
          },
        ],
      });
      continue;
    }

    for (const scheduledTime of med.scheduledTimes) {
      slots.push({
        slotKey: `${med.id}@${scheduledTime}`,
        medicationId: med.id,
        medicationName: med.name,
        strength: med.strength,
        scheduledTime,
        directions: med.directions,
        timingNotes: med.timingNotes,
        provenance: med.provenance,
        reminderEnabled: med.reminderEnabled,
        flags: [],
      });
    }
  }

  // Sort chronologically, placing missing-time items at the end
  slots.sort((a, b) => {
    if (!a.scheduledTime && !b.scheduledTime) {
      return a.medicationName.localeCompare(b.medicationName);
    }
    if (!a.scheduledTime) return 1;
    if (!b.scheduledTime) return -1;
    if (a.scheduledTime !== b.scheduledTime) {
      return a.scheduledTime.localeCompare(b.scheduledTime);
    }
    return a.medicationName.localeCompare(b.medicationName);
  });

  return slots;
}
