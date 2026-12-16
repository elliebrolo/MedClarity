import {
  CalendarDays,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ClipboardPlus,
  Mail,
  MessageSquare,
  NotebookText,
  Pill,
  Search,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { ProfileBundle } from '../../shared/types.ts';
import {
  formatTime12h,
  getLocalTimeHHMM,
  getLocalTodayDate,
} from '../lib/dateTime.ts';

export type DashboardTargetTab =
  | 'checker'
  | 'schedule'
  | 'health:medicines'
  | 'health:conditions'
  | 'health:routine'
  | 'health:diary'
  | 'pharmacy:notes'
  | 'pharmacy:questions';

interface DashboardViewProps {
  bundle: ProfileBundle;
  onNavigate: (target: DashboardTargetTab) => void;
}

function formatFullWeekdayDate(localDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(localDate)) return localDate;
  const [y, m, d] = localDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatLongMonthDay(localDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(localDate)) return localDate;
  const [y, m, d] = localDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
  });
}

export function DashboardView({ bundle, onNavigate }: DashboardViewProps) {
  const { profile, medications, schedule, doseLogs, notes } = bundle;
  const [conditionsOpen, setConditionsOpen] = useState(false);

  const todayStr = getLocalTodayDate();
  const currentHHMM = getLocalTimeHHMM();

  const overview = useMemo(() => {
    const timedSlots = schedule
      .filter((s) => Boolean(s.scheduledTime))
      .sort((a, b) => a.scheduledTime.localeCompare(b.scheduledTime));

    const todayLogs = doseLogs.filter((d) => d.scheduledDate === todayStr);

    const recordedToday = timedSlots.filter((slot) =>
      todayLogs.some(
        (d) =>
          d.medicationId === slot.medicationId &&
          d.scheduledTime === slot.scheduledTime &&
          d.status !== 'not_recorded'
      )
    ).length;

    const nextTodaySlot =
      timedSlots.find((slot) => {
        if (slot.scheduledTime < currentHHMM) return false;
        const alreadyRecorded = todayLogs.some(
          (d) =>
            d.medicationId === slot.medicationId &&
            d.scheduledTime === slot.scheduledTime &&
            d.status !== 'not_recorded'
        );
        return !alreadyRecorded;
      }) ?? null;

    const nextDose = nextTodaySlot
      ? {
          label: 'Next scheduled dose',
          time: formatTime12h(nextTodaySlot.scheduledTime),
          medicationName: nextTodaySlot.medicationName,
        }
      : timedSlots.length > 0
      ? {
          label: 'Next scheduled dose (tomorrow)',
          time: formatTime12h(timedSlots[0].scheduledTime),
          medicationName: timedSlots[0].medicationName,
        }
      : null;

    const latestNote =
      [...notes].sort((a, b) => b.noteDate.localeCompare(a.noteDate))[0] ?? null;

    return {
      timedSlotsCount: timedSlots.length,
      recordedToday,
      nextDose,
      latestNote,
    };
  }, [schedule, doseLogs, todayStr, currentHHMM, notes]);

  const otherTools: Array<{
    id: DashboardTargetTab;
    title: string;
    subtitle: string;
    Icon: typeof Pill;
  }> = [
    {
      id: 'health:medicines',
      title: 'My Medicines',
      subtitle:
        medications.length === 1
          ? '1 current medicine'
          : `${medications.length} current medicines`,
      Icon: Pill,
    },
    {
      id: 'health:diary',
      title: 'Health Diary',
      subtitle: 'Record how you’re feeling',
      Icon: NotebookText,
    },
    {
      id: 'pharmacy:notes',
      title: 'Pharmacist Notes',
      subtitle: overview.latestNote
        ? `Latest consultation: ${formatLongMonthDay(overview.latestNote.noteDate)}`
        : 'Review consultation notes',
      Icon: MessageSquare,
    },
    {
      id: 'pharmacy:questions',
      title: 'Contact Pharmacy',
      subtitle: 'Message, call, or request an appointment',
      Icon: Mail,
    },
  ];

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-bold tracking-tight text-slate-900">Dashboard</h1>
        <p className="mt-1 text-base text-slate-600">{formatFullWeekdayDate(todayStr)}</p>
      </div>

      {/* Primary priority cards: Interaction Check & Today's Schedule */}
      <div className="grid gap-5 md:grid-cols-2 items-stretch">
        <section className="flex flex-col justify-between gap-6 rounded-xl border border-slate-200 bg-white p-6">
          <div>
            <Search
              className="h-8 w-8 text-[#0F766E]"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <h2 className="mt-4 text-xl font-bold text-slate-900">Interaction Check</h2>
            <p className="mt-2 text-sm text-slate-600">
              Check a food, drink, or medicine.
            </p>
          </div>

          <div>
            <button
              type="button"
              onClick={() => onNavigate('checker')}
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[#0F766E] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#0D5F59] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F766E] whitespace-nowrap"
            >
              Start a check
            </button>
          </div>
        </section>

        <section className="flex flex-col justify-between gap-6 rounded-xl border border-slate-200 bg-white p-6">
          <div>
            <CalendarDays
              className="h-8 w-8 text-[#0F766E]"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <h2 className="mt-4 text-xl font-bold text-slate-900">Today’s Schedule</h2>

            {overview.nextDose ? (
              <div className="mt-2 space-y-1">
                <p className="text-sm text-slate-600">{overview.nextDose.label}</p>
                <p className="text-lg font-bold text-slate-900 tabular-nums">
                  {overview.nextDose.time}
                  <span className="mx-1.5 text-slate-400" aria-hidden="true">
                    ·
                  </span>
                  {overview.nextDose.medicationName}
                </p>
                <p className="text-sm text-slate-600 tabular-nums">
                  {overview.recordedToday} of {overview.timedSlotsCount} doses recorded today
                </p>
              </div>
            ) : (
              <p className="mt-2 text-sm text-slate-600">
                No scheduled doses recorded for today yet.
              </p>
            )}
          </div>

          <div>
            <button
              type="button"
              onClick={() => onNavigate('schedule')}
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[#0F766E] bg-white px-5 py-2.5 text-sm font-semibold text-[#0F766E] hover:bg-[#0F766E]/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F766E] whitespace-nowrap"
            >
              View schedule
            </button>
          </div>
        </section>
      </div>

      {/* Collapsible Your health conditions card */}
      {profile.diagnoses.length > 0 && (
        <section
          aria-labelledby="health-conditions-heading"
          className="rounded-xl border border-slate-200 bg-white"
        >
          <button
            type="button"
            onClick={() => setConditionsOpen((open) => !open)}
            aria-expanded={conditionsOpen}
            aria-controls="health-conditions-panel"
            className="flex min-h-[72px] w-full items-center justify-between gap-4 rounded-xl px-5 py-4 text-left hover:bg-slate-50/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F766E]"
          >
            <div className="flex min-w-0 items-center gap-3.5">
              <span
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#0F766E]/10 text-[#0F766E]"
                aria-hidden="true"
              >
                <ClipboardPlus className="h-5 w-5" strokeWidth={1.75} />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <h2
                    id="health-conditions-heading"
                    className="text-base font-semibold text-slate-900"
                  >
                    Your health conditions
                  </h2>
                  {conditionsOpen && (
                    <span className="text-sm text-slate-500 tabular-nums">
                      · {profile.diagnoses.length} recorded
                    </span>
                  )}
                </div>
                {!conditionsOpen && (
                  <p className="mt-0.5 text-sm text-slate-600 tabular-nums">
                    {profile.diagnoses.length} recorded
                  </p>
                )}
              </div>
            </div>

            <span className="inline-flex shrink-0 items-center gap-1.5 text-sm font-medium text-[#0F766E] whitespace-nowrap">
              <span>{conditionsOpen ? 'Hide conditions' : 'View conditions'}</span>
              {conditionsOpen ? (
                <ChevronUp className="h-4 w-4" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              )}
            </span>
          </button>

          {conditionsOpen && (
            <div
              id="health-conditions-panel"
              className="border-t border-slate-100 px-5 pb-5 pt-4"
            >
              <ul className="grid gap-x-8 gap-y-2 sm:grid-cols-2">
                {profile.diagnoses.map((diagnosis) => (
                  <li
                    key={diagnosis}
                    className="flex items-center gap-2.5 text-sm text-slate-800"
                  >
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#0F766E]"
                      aria-hidden="true"
                    />
                    <span>{diagnosis}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-4 border-t border-slate-100 pt-3 text-xs italic text-slate-500">
                From your medical and pharmacy records.
              </p>
            </div>
          )}
        </section>
      )}

      {/* Compact shortcuts for the remaining sections */}
      <section aria-labelledby="other-tools-heading" className="space-y-4">
        <h2
          id="other-tools-heading"
          className="text-lg font-bold text-slate-900"
        >
          Your other tools
        </h2>

        <div className="grid gap-4 sm:grid-cols-2">
          {otherTools.map(({ id, title, subtitle, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => onNavigate(id)}
              className="group flex min-h-[76px] w-full items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-5 py-4 text-left hover:border-[#0F766E]/50 hover:bg-slate-50/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F766E]"
            >
              <div className="flex min-w-0 items-center gap-4">
                <Icon
                  className="h-6 w-6 shrink-0 text-[#0F766E]"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <div className="text-base font-semibold text-slate-900">
                    {title}
                  </div>
                  <div className="mt-0.5 truncate text-sm text-slate-600 tabular-nums">
                    {subtitle}
                  </div>
                </div>
              </div>
              <ChevronRight
                className="h-5 w-5 shrink-0 text-[#0F766E] transition-transform group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
