import { BellRing, Check, Clock, X } from 'lucide-react';
import type { ScheduleSlot } from '../../shared/types.ts';
import { formatTime12h } from '../lib/dateTime.ts';

export interface ActiveReminderPopup {
  id: string;
  isPreview: boolean;
  slot: ScheduleSlot;
  scheduledDate: string; // YYYY-MM-DD
  snoozeCount: number;
}

interface ReminderToastProps {
  reminder: ActiveReminderPopup | null;
  busy: boolean;
  onClosePreview: () => void;
  onMarkTaken: (reminder: ActiveReminderPopup) => void;
  onSnooze: (reminder: ActiveReminderPopup) => void;
  onDismiss: (reminder: ActiveReminderPopup) => void;
}

export function ReminderToast({
  reminder,
  busy,
  onClosePreview,
  onMarkTaken,
  onSnooze,
  onDismiss,
}: ReminderToastProps) {
  if (!reminder) return null;

  return (
    <div
      role="alertdialog"
      aria-labelledby="reminder-popup-title"
      className="no-print fixed bottom-4 right-4 z-40 w-[calc(100vw-2rem)] max-w-md rounded-xl border border-slate-300 bg-white p-5 shadow-xl"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#0F766E]">
          <BellRing className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            {reminder.isPreview ? 'Preview — not due now' : 'Medication reminder'}
          </span>
        </div>
        {reminder.isPreview && (
          <button
            type="button"
            onClick={onClosePreview}
            className="rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            aria-label="Close reminder preview"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <h3
        id="reminder-popup-title"
        className="mt-2.5 flex flex-wrap items-baseline gap-x-2.5 gap-y-1 text-base font-semibold text-slate-900"
      >
        <span>{reminder.slot.medicationName}</span>
        {reminder.slot.strength && (
          <>
            <span className="font-normal text-slate-300" aria-hidden="true">
              ·
            </span>
            <span className="font-mono-tabular text-sm font-normal text-slate-600">
              {reminder.slot.strength}
            </span>
          </>
        )}
        <span className="font-normal text-slate-300" aria-hidden="true">
          ·
        </span>
        <span className="font-mono-tabular text-sm font-semibold text-[#0F766E]">
          {formatTime12h(reminder.slot.scheduledTime)}
        </span>
      </h3>

      {reminder.snoozeCount > 0 && (
        <p className="mt-1 text-xs text-slate-500">Snoozed {reminder.snoozeCount}×</p>
      )}

      {reminder.slot.directions && (
        <p className="mt-2 text-sm text-slate-700">{reminder.slot.directions}</p>
      )}

      {reminder.isPreview ? (
        <div className="mt-4 flex justify-end border-t border-slate-100 pt-3">
          <button
            type="button"
            onClick={onClosePreview}
            className="min-h-[38px] rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
          >
            Close preview
          </button>
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
          <button
            type="button"
            disabled={busy}
            onClick={() => onMarkTaken(reminder)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#0F766E] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0D5F59] disabled:opacity-60 whitespace-nowrap"
          >
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Mark taken</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onSnooze(reminder)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
          >
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Snooze 15 min</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onDismiss(reminder)}
            className="inline-flex min-h-[40px] items-center rounded-lg px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-60 whitespace-nowrap"
          >
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}
