import {
  Bell,
  BellOff,
  BellRing,
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Loader2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  DoseLog,
  DoseStatus,
  PatientProfile,
  ProfileBundle,
  ReminderEvent,
  ScheduleSlot,
} from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import {
  addDaysToLocalDate,
  formatReadableDate,
  formatTime12h,
  getLocalTimeHHMM,
  getLocalTodayDate,
} from '../lib/dateTime.ts';
import { playReminderChimeOnce } from '../lib/sound.ts';

interface DailyScheduleViewProps {
  profile: PatientProfile;
  schedule: ScheduleSlot[];
  doseLogs: DoseLog[];
  reminderEvents: ReminderEvent[];
  onBundleUpdated: (bundle: ProfileBundle) => void;
  onShowPreviewReminder: (slot: ScheduleSlot) => void;
  onAskPharmacist: (subject: string, body: string) => void;
}

function formatHourAxisLabel(hour24: number): string {
  if (hour24 === 0) return '12 AM';
  if (hour24 < 12) return `${hour24} AM`;
  if (hour24 === 12) return '12 PM';
  return `${hour24 - 12} PM`;
}

function parseSlotHour(hhmm: string): number {
  const [hStr] = hhmm.split(':');
  const h = Number(hStr);
  return Number.isNaN(h) ? 8 : Math.min(23, Math.max(0, h));
}

const DOSE_STATUS_OPTIONS: Array<{ value: DoseStatus; label: string }> = [
  { value: 'not_recorded', label: 'Not recorded' },
  { value: 'taken', label: 'Taken' },
  { value: 'taken_late', label: 'Taken late' },
  { value: 'missed', label: 'Missed' },
];

function getDoseStatusMeta(status: DoseStatus | undefined): {
  label: string;
  eventClasses: string;
  triggerClasses: string;
  chevronClass: string;
} {
  switch (status) {
    case 'taken':
      return {
        label: 'Taken',
        eventClasses: 'border-emerald-200 border-l-[#16A34A] bg-[#F0FDF4]',
        triggerClasses:
          'border-emerald-300 bg-white text-[#15803D] hover:border-emerald-400',
        chevronClass: 'text-[#15803D]',
      };
    case 'taken_late':
      return {
        label: 'Taken late',
        eventClasses: 'border-amber-200 border-l-[#D97706] bg-[#FFFBEB]',
        triggerClasses: 'border-amber-300 bg-white text-[#B45309] hover:border-amber-400',
        chevronClass: 'text-[#B45309]',
      };
    case 'missed':
      return {
        label: 'Missed',
        eventClasses: 'border-red-200 border-l-[#DC2626] bg-[#FEF2F2]',
        triggerClasses: 'border-red-300 bg-white text-[#DC2626] hover:border-red-400',
        chevronClass: 'text-[#DC2626]',
      };
    default:
      return {
        label: 'Not recorded',
        eventClasses: 'border-[#0F766E]/25 border-l-[#0F766E] bg-[#0F766E]/[0.04]',
        triggerClasses: 'border-slate-300 bg-white text-slate-700 hover:border-[#0F766E]',
        chevronClass: 'text-[#0F766E]',
      };
  }
}

function buildDoseHistoryLine(
  events: ReminderEvent[],
  doseLog: DoseLog | undefined
): string | null {
  const snoozes = events.filter((e) => e.eventType === 'snoozed');
  const dismissed = events.find((e) => e.eventType === 'dismissed');
  const markedFromReminder = events.find((e) => e.eventType === 'marked_taken');

  const parts: string[] = [];

  if (snoozes.length === 1) {
    const t = formatTime12h(snoozes[0].occurredAt);
    parts.push(t ? `Snoozed once at ${t}` : 'Snoozed once');
  } else if (snoozes.length === 2) {
    const times = snoozes.map((s) => formatTime12h(s.occurredAt)).filter(Boolean);
    parts.push(times.length > 0 ? `Snoozed twice (${times.join(', ')})` : 'Snoozed twice');
  } else if (snoozes.length > 2) {
    parts.push(`Snoozed ${snoozes.length} times`);
  }

  if (dismissed) {
    parts.push(`Reminder dismissed at ${formatTime12h(dismissed.occurredAt)}`);
  }

  if (doseLog?.status === 'taken' && doseLog.source === 'reminder') {
    const timeStr = doseLog.takenAt
      ? formatTime12h(doseLog.takenAt)
      : markedFromReminder
      ? formatTime12h(markedFromReminder.occurredAt)
      : '';
    parts.push(
      timeStr ? `Marked taken from reminder at ${timeStr}` : 'Marked taken from reminder'
    );
  } else if (doseLog?.status === 'taken' && doseLog.source === 'manual') {
    parts.push(
      doseLog.takenAt
        ? `Marked taken at ${formatTime12h(doseLog.takenAt)} on app`
        : 'Marked taken on app'
    );
  } else if (doseLog?.status === 'taken_late') {
    parts.push('Marked taken late on app');
  } else if (doseLog?.status === 'missed') {
    parts.push(
      doseLog.reason ? `Marked missed on app (${doseLog.reason})` : 'Marked missed on app'
    );
  }

  return parts.length > 0 ? parts.join(' · ') : null;
}

export function DailyScheduleView({
  profile,
  schedule,
  doseLogs,
  reminderEvents,
  onBundleUpdated,
  onShowPreviewReminder,
  onAskPharmacist,
}: DailyScheduleViewProps) {
  const [nowTick, setNowTick] = useState(() => new Date());
  const todayStr = getLocalTodayDate(nowTick);

  const [selectedDate, setSelectedDate] = useState<string>(todayStr);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const [y, m] = todayStr.split('-').map(Number);
    return { year: y, month: m - 1 };
  });

  const [enablingAll, setEnablingAll] = useState(false);
  const [confirmationNote, setConfirmationNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [openMenuSlotKey, setOpenMenuSlotKey] = useState<string | null>(null);
  const [busySlotKey, setBusySlotKey] = useState<string | null>(null);
  const openMenuRef = useRef<HTMLDivElement | null>(null);
  const calendarRef = useRef<HTMLDivElement | null>(null);

  // Live current local hour/minute for the subtle "now" line when viewing Today
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  // Close open dropdown or calendar on outside click or Escape
  useEffect(() => {
    if (!openMenuSlotKey && !calendarOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        openMenuSlotKey &&
        openMenuRef.current &&
        !openMenuRef.current.contains(e.target as Node)
      ) {
        setOpenMenuSlotKey(null);
      }
      if (
        calendarOpen &&
        calendarRef.current &&
        !calendarRef.current.contains(e.target as Node)
      ) {
        setCalendarOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenuSlotKey(null);
        setCalendarOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [openMenuSlotKey, calendarOpen]);

  const isToday = selectedDate === todayStr;
  const currentHour = nowTick.getHours();
  const currentMinutePercent = Math.round((nowTick.getMinutes() / 60) * 100);

  const scheduledSlots = useMemo(
    () => schedule.filter((s) => s.scheduledTime !== ''),
    [schedule]
  );
  const unscheduledSlots = useMemo(
    () => schedule.filter((s) => s.scheduledTime === ''),
    [schedule]
  );

  // Map dates with recorded doses or reminder activity for month calendar indicators
  const activityCountByDate = useMemo(() => {
    const counts = new Map<string, number>();
    const bump = (d: string) => counts.set(d, (counts.get(d) ?? 0) + 1);
    for (const log of doseLogs) {
      if (log.status !== 'not_recorded') bump(log.scheduledDate);
    }
    for (const ev of reminderEvents) {
      bump(ev.scheduledDate);
    }
    return counts;
  }, [doseLogs, reminderEvents]);

  const dayDoseMap = useMemo(() => {
    const map = new Map<string, DoseLog>();
    for (const log of doseLogs) {
      if (log.scheduledDate === selectedDate) {
        map.set(`${log.medicationId}@${log.scheduledTime}`, log);
      }
    }
    return map;
  }, [doseLogs, selectedDate]);

  const dayEventsMap = useMemo(() => {
    const map = new Map<string, ReminderEvent[]>();
    for (const ev of reminderEvents) {
      if (ev.scheduledDate === selectedDate) {
        const k = `${ev.medicationId}@${ev.scheduledTime}`;
        const list = map.get(k) ?? [];
        list.push(ev);
        map.set(k, list);
      }
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
    }
    return map;
  }, [reminderEvents, selectedDate]);

  const recordedCount = useMemo(() => {
    let count = 0;
    for (const slot of scheduledSlots) {
      const log = dayDoseMap.get(slot.slotKey);
      if (log && log.status !== 'not_recorded') count += 1;
    }
    return count;
  }, [scheduledSlots, dayDoseMap]);

  // Group scheduled doses by hour (0..23) and compute visible hourly range (default 6 AM – 10 PM)
  const { hours, slotsByHour } = useMemo(() => {
    const map = new Map<number, ScheduleSlot[]>();
    let minHour = 6;
    let maxHour = 22;

    for (const slot of scheduledSlots) {
      const h = parseSlotHour(slot.scheduledTime);
      if (h < minHour) minHour = h;
      if (h > maxHour) maxHour = h;
      const list = map.get(h) ?? [];
      list.push(slot);
      map.set(h, list);
    }

    for (const list of map.values()) {
      list.sort(
        (a, b) =>
          a.scheduledTime.localeCompare(b.scheduledTime) ||
          a.medicationName.localeCompare(b.medicationName)
      );
    }

    const hourList: number[] = [];
    for (let h = minHour; h <= maxHour; h++) {
      hourList.push(h);
    }
    return { hours: hourList, slotsByHour: map };
  }, [scheduledSlots]);

  // Compact month calendar grid for date picker
  const calendarGrid = useMemo(() => {
    const first = new Date(calendarMonth.year, calendarMonth.month, 1);
    const startWeekday = first.getDay();
    const daysInMonth = new Date(calendarMonth.year, calendarMonth.month + 1, 0).getDate();
    const cells: Array<{ dateStr: string; dayNum: number } | null> = [];
    for (let i = 0; i < startWeekday; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${calendarMonth.year}-${String(calendarMonth.month + 1).padStart(
        2,
        '0'
      )}-${String(d).padStart(2, '0')}`;
      cells.push({ dateStr, dayNum: d });
    }
    return {
      monthLabel: first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }),
      cells,
    };
  }, [calendarMonth]);

  const selectDateSafe = (nextDate: string) => {
    if (nextDate > todayStr) return;
    setSelectedDate(nextDate);
    setOpenMenuSlotKey(null);
    setError(null);
    const [y, m] = nextDate.split('-').map(Number);
    setCalendarMonth({ year: y, month: m - 1 });
  };

  const shiftCalendarMonth = (delta: number) => {
    const next = new Date(calendarMonth.year, calendarMonth.month + delta, 1);
    setCalendarMonth({ year: next.getFullYear(), month: next.getMonth() });
  };

  const handleSetAllReminders = async () => {
    setEnablingAll(true);
    setError(null);
    try {
      const resp = await api.setAllReminders(profile.id, true);
      onBundleUpdated(resp.bundle);
      setConfirmationNote(
        `Mobile alerts set for ${resp.enabledDoseCount} scheduled ${
          resp.enabledDoseCount === 1 ? 'dose' : 'doses'
        }.`
      );
      playReminderChimeOnce();
      const sampleSlot =
        resp.bundle.schedule.find((s) => s.scheduledTime !== '') ?? scheduledSlots[0];
      if (sampleSlot) {
        onShowPreviewReminder(sampleSlot);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not enable reminders.');
    } finally {
      setEnablingAll(false);
    }
  };

  const handleToggleSlotReminder = async (slot: ScheduleSlot) => {
    setBusySlotKey(slot.slotKey);
    setError(null);
    try {
      const resp = await api.updateMedication(profile.id, slot.medicationId, {
        reminderEnabled: !slot.reminderEnabled,
      });
      onBundleUpdated(resp.bundle);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not update reminder setting.');
    } finally {
      setBusySlotKey(null);
    }
  };

  const handleSelectDoseStatus = async (slot: ScheduleSlot, status: DoseStatus) => {
    setOpenMenuSlotKey(null);
    setBusySlotKey(slot.slotKey);
    setError(null);
    try {
      const existingLog = dayDoseMap.get(slot.slotKey);
      // Record current time when marked taken on app; intentionally omit time for taken_late on app
      const takenAt =
        status === 'taken'
          ? isToday
            ? getLocalTimeHHMM(new Date())
            : existingLog?.takenAt || slot.scheduledTime
          : null;

      const resp = await api.upsertDoseLog(profile.id, {
        medicationId: slot.medicationId,
        scheduledDate: selectedDate,
        scheduledTime: slot.scheduledTime,
        status,
        takenAt,
        clientToday: todayStr,
      });
      onBundleUpdated(resp.bundle);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not update dose status.');
    } finally {
      setBusySlotKey(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 sm:text-3xl">Daily Schedule</h1>
          <p className="mt-1.5 text-base text-slate-600 prose-measure">
            Your medication schedule from your pharmacy. Record each dose directly on the timeline
            or review previous days.
          </p>
        </div>

        <button
          type="button"
          onClick={handleSetAllReminders}
          disabled={enablingAll || scheduledSlots.length === 0}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-medium text-white hover:bg-[#0D5F59] disabled:opacity-50 whitespace-nowrap"
        >
          {enablingAll ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <BellRing className="h-4 w-4" aria-hidden="true" />
          )}
          <span>Set all reminders</span>
        </button>
      </div>

      {confirmationNote && (
        <div
          role="status"
          className="rounded-lg border border-emerald-200 bg-[#F0FDF4] px-4 py-3 text-sm text-slate-900 prose-measure"
        >
          <div className="flex items-start gap-2.5">
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#15803D]" aria-hidden="true" />
            <span>{confirmationNote}</span>
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-[#FEF2F2] px-4 py-3 text-sm text-slate-900"
        >
          {error}
        </div>
      )}

      {/* Day-View Calendar Hourly Timeline with Date Picker */}
      <section className="rounded-xl border border-slate-200 bg-white">
        {/* Calendar day header + date navigation */}
        <div className="relative rounded-t-xl border-b border-slate-200 bg-slate-50/70 px-4 py-3 sm:px-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex flex-wrap items-center gap-2" ref={calendarRef}>
              <button
                type="button"
                onClick={() => selectDateSafe(addDaysToLocalDate(selectedDate, -1))}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                aria-label="Previous day"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => setCalendarOpen((o) => !o)}
                aria-expanded={calendarOpen}
                className="inline-flex min-h-[38px] items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-sm font-semibold text-slate-900 hover:bg-slate-50 whitespace-nowrap"
              >
                <Calendar className="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
                <span>{formatReadableDate(selectedDate, todayStr)}</span>
                <ChevronDown className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              </button>

              <button
                type="button"
                disabled={isToday}
                onClick={() => selectDateSafe(addDaysToLocalDate(selectedDate, 1))}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                aria-label="Next day"
              >
                <ChevronRight className="h-4 w-4" />
              </button>

              {!isToday && (
                <button
                  type="button"
                  onClick={() => selectDateSafe(todayStr)}
                  className="ml-1 min-h-[36px] rounded-lg px-2.5 py-1 text-xs font-semibold text-[#0F766E] hover:bg-teal-50 whitespace-nowrap"
                >
                  Back to today
                </button>
              )}

              {/* Compact month calendar dropdown */}
              {calendarOpen && (
                <div className="absolute left-0 top-full z-40 mt-2 w-72 rounded-xl border border-slate-200 bg-white p-4 shadow-lg sm:w-80">
                  <div className="mb-3 flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => shiftCalendarMonth(-1)}
                      className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100"
                      aria-label="Previous month"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <span className="text-sm font-semibold text-slate-900">
                      {calendarGrid.monthLabel}
                    </span>
                    <button
                      type="button"
                      onClick={() => shiftCalendarMonth(1)}
                      className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100"
                      aria-label="Next month"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-7 gap-1 text-center text-xs text-slate-500">
                    {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => (
                      <div key={d} className="py-1 font-medium">
                        {d}
                      </div>
                    ))}
                    {calendarGrid.cells.map((cell, idx) => {
                      if (!cell) return <div key={`empty_${idx}`} />;
                      const isFuture = cell.dateStr > todayStr;
                      const isSelected = cell.dateStr === selectedDate;
                      const count = activityCountByDate.get(cell.dateStr) ?? 0;
                      const hasActivity = count > 0;
                      return (
                        <button
                          key={cell.dateStr}
                          type="button"
                          disabled={isFuture}
                          onClick={() => {
                            selectDateSafe(cell.dateStr);
                            setCalendarOpen(false);
                          }}
                          aria-label={`${cell.dateStr}${
                            hasActivity ? `, ${count} dose records` : ''
                          }${isFuture ? ', future date disabled' : ''}`}
                          className={`relative flex h-9 flex-col items-center justify-center rounded-lg text-xs font-mono-tabular ${
                            isSelected
                              ? 'bg-[#0F766E] font-semibold text-white'
                              : isFuture
                              ? 'cursor-not-allowed text-slate-300'
                              : 'text-slate-800 hover:bg-slate-100'
                          }`}
                        >
                          <span>{cell.dayNum}</span>
                          {hasActivity && (
                            <span
                              aria-hidden="true"
                              className={`mt-0.5 text-[8px] leading-none font-sans font-bold ${
                                isSelected ? 'text-teal-100' : 'text-[#0F766E]'
                              }`}
                            >
                              ▪
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  <p className="mt-2.5 text-[11px] text-slate-500">
                    Days marked with ▪ have recorded dose or reminder activity.
                  </p>
                </div>
              )}
            </div>

            {scheduledSlots.length > 0 && (
              <p className="text-xs font-medium text-slate-600 font-mono-tabular">
                {recordedCount} of {scheduledSlots.length}{' '}
                {scheduledSlots.length === 1 ? 'dose' : 'doses'} recorded
                {isToday ? ' today' : ''}
              </p>
            )}
          </div>
        </div>

        {scheduledSlots.length === 0 ? (
          <div className="p-6 text-sm text-slate-600">
            No scheduled times are listed yet. Add times in My Medicines or ask your pharmacist.
          </div>
        ) : (
          <div
            className="divide-y divide-slate-100"
            role="region"
            aria-label="Hourly medication timeline"
          >
            {hours.map((hour) => {
              const hourSlots = slotsByHour.get(hour) ?? [];
              const isCurrentHour = isToday && hour === currentHour;
              const hourHasOpenMenu = hourSlots.some((s) => s.slotKey === openMenuSlotKey);

              return (
                <div
                  key={hour}
                  className={`relative flex items-stretch ${
                    hourHasOpenMenu ? 'z-30' : 'z-0'
                  } ${hourSlots.length > 0 ? 'min-h-[72px]' : 'min-h-[44px]'}`}
                >
                  {/* Left hourly time gutter */}
                  <div className="w-16 shrink-0 select-none pr-3 pt-2.5 text-right sm:w-20">
                    <span
                      className={`font-mono-tabular text-xs font-medium ${
                        isCurrentHour ? 'font-semibold text-[#0F766E]' : 'text-slate-400'
                      }`}
                    >
                      {formatHourAxisLabel(hour)}
                    </span>
                  </div>

                  {/* Right timeline slot */}
                  <div className="relative flex-1 border-l border-slate-200 px-3 py-1.5 sm:px-4">
                    {/* Subtle current-time hairline indicator (only when viewing Today) */}
                    {isCurrentHour && (
                      <div
                        className="pointer-events-none absolute left-0 right-0 z-10 flex items-center"
                        style={{ top: `${Math.min(92, Math.max(8, currentMinutePercent))}%` }}
                        aria-hidden="true"
                      >
                        <span className="-ml-[5px] h-2.5 w-2.5 rounded-full bg-[#0F766E]" />
                        <span className="h-[1.5px] flex-1 bg-[#0F766E]/45" />
                      </div>
                    )}

                    {hourSlots.length > 0 && (
                      <div
                        className={`relative z-20 grid gap-2 ${
                          hourSlots.length > 1 ? 'sm:grid-cols-2' : 'grid-cols-1'
                        }`}
                      >
                        {hourSlots.map((slot) => {
                          const doseLog = dayDoseMap.get(slot.slotKey);
                          const events = dayEventsMap.get(slot.slotKey) ?? [];
                          const currentStatus: DoseStatus = doseLog?.status ?? 'not_recorded';
                          const statusMeta = getDoseStatusMeta(currentStatus);
                          const historyLine = buildDoseHistoryLine(events, doseLog);
                          const isMenuOpen = openMenuSlotKey === slot.slotKey;
                          const isBusy = busySlotKey === slot.slotKey;

                          return (
                            <div
                              key={slot.slotKey}
                              className={`relative flex flex-col justify-center rounded-lg border border-l-4 px-3.5 py-2.5 transition-colors ${
                                statusMeta.eventClasses
                              } ${isMenuOpen ? 'z-40' : 'z-10'}`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2.5">
                                {/* Left: Time + Medicine Name · Strength */}
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                                    <span className="font-mono-tabular text-xs font-semibold text-slate-700">
                                      {formatTime12h(slot.scheduledTime)}
                                    </span>
                                    <span className="flex flex-wrap items-baseline gap-x-2 min-w-0">
                                      <span className="truncate text-sm font-semibold text-slate-900">
                                        {slot.medicationName}
                                      </span>
                                      {slot.strength && (
                                        <>
                                          <span className="text-slate-300" aria-hidden="true">
                                            ·
                                          </span>
                                          <span className="font-mono-tabular text-xs text-slate-600">
                                            {slot.strength}
                                          </span>
                                        </>
                                      )}
                                    </span>
                                  </div>

                                  {/* Log history line (snoozed, dismissed, marked taken from reminder / on app) */}
                                  {historyLine && (
                                    <p className="mt-1 text-xs text-slate-600 leading-snug">
                                      {historyLine}
                                    </p>
                                  )}
                                </div>

                                {/* Right: Inline Dose Status Dropdown + Reminder Bell Toggle */}
                                <div className="flex shrink-0 items-center gap-2">
                                  <div
                                    className="relative"
                                    ref={isMenuOpen ? openMenuRef : undefined}
                                  >
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      aria-haspopup="listbox"
                                      aria-expanded={isMenuOpen}
                                      aria-label={`Dose status for ${slot.medicationName} at ${formatTime12h(
                                        slot.scheduledTime
                                      )}`}
                                      onClick={() =>
                                        setOpenMenuSlotKey((cur) =>
                                          cur === slot.slotKey ? null : slot.slotKey
                                        )
                                      }
                                      className={`inline-flex min-h-[34px] min-w-[132px] items-center justify-between gap-2 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors focus:outline-none disabled:opacity-50 ${
                                        isMenuOpen
                                          ? 'border-[#0F766E] bg-white text-slate-900 ring-2 ring-[#0F766E]/15'
                                          : statusMeta.triggerClasses
                                      }`}
                                    >
                                      <span className="whitespace-nowrap">{statusMeta.label}</span>
                                      {isBusy ? (
                                        <Loader2
                                          className="h-3.5 w-3.5 animate-spin text-[#0F766E]"
                                          aria-hidden="true"
                                        />
                                      ) : (
                                        <ChevronDown
                                          className={`h-3.5 w-3.5 shrink-0 transition-transform ${
                                            isMenuOpen ? 'rotate-180 text-[#0F766E]' : statusMeta.chevronClass
                                          }`}
                                          aria-hidden="true"
                                        />
                                      )}
                                    </button>

                                    {isMenuOpen && (
                                      <ul
                                        role="listbox"
                                        aria-label={`Select status for ${slot.medicationName}`}
                                        className="absolute right-0 top-full z-50 mt-1.5 w-44 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg"
                                      >
                                        {DOSE_STATUS_OPTIONS.map((option) => {
                                          const isSelectedOption = option.value === currentStatus;
                                          return (
                                            <li
                                              key={option.value}
                                              role="option"
                                              aria-selected={isSelectedOption}
                                            >
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  handleSelectDoseStatus(slot, option.value)
                                                }
                                                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-sm font-medium transition-colors ${
                                                  isSelectedOption
                                                    ? 'bg-[#E6F5F3] text-slate-900'
                                                    : 'text-slate-800 hover:bg-slate-50'
                                                }`}
                                              >
                                                <span>{option.label}</span>
                                                {isSelectedOption && (
                                                  <Check
                                                    className="h-4 w-4 text-[#0F766E]"
                                                    aria-hidden="true"
                                                  />
                                                )}
                                              </button>
                                            </li>
                                          );
                                        })}
                                      </ul>
                                    )}
                                  </div>

                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleToggleSlotReminder(slot)}
                                    title={
                                      slot.reminderEnabled
                                        ? 'Mobile alert on — click to turn off'
                                        : 'Mobile alert off — click to turn on'
                                    }
                                    aria-label={
                                      slot.reminderEnabled
                                        ? `Turn off reminder for ${slot.medicationName}`
                                        : `Turn on reminder for ${slot.medicationName}`
                                    }
                                    className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-white/80 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/30 disabled:opacity-50 ${
                                      slot.reminderEnabled ? 'text-[#0F766E]' : 'text-slate-400'
                                    }`}
                                  >
                                    {slot.reminderEnabled ? (
                                      <Bell className="h-4 w-4" aria-hidden="true" />
                                    ) : (
                                      <BellOff className="h-4 w-4" aria-hidden="true" />
                                    )}
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Unscheduled medicines needing timing info */}
      {unscheduledSlots.length > 0 && (
        <section className="rounded-xl border border-amber-200 bg-[#FFFBEB] p-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#B45309]">
            <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Needs timing info</span>
          </div>
          <p className="mt-1 text-sm text-slate-700 prose-measure">
            These medicines do not have a scheduled time yet. Ask your pharmacist when to take them.
          </p>
          <ul className="mt-3 divide-y divide-amber-200/70">
            {unscheduledSlots.map((slot) => (
              <li
                key={slot.slotKey}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
              >
                <div>
                  <span className="font-medium text-slate-900">{slot.medicationName}</span>
                  {slot.strength && (
                    <span className="ml-2 font-mono-tabular text-xs text-slate-600">
                      {slot.strength}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onAskPharmacist(
                      `When should I take ${slot.medicationName}?`,
                      `${slot.medicationName} does not have a scheduled time listed in my plan. What time of day should I take it?`
                    )
                  }
                  className="text-xs font-semibold text-[#0F766E] hover:underline"
                >
                  Send a question to your pharmacist
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
