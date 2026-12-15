import {
  Activity,
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Loader2,
  Plus,
  Printer,
  RotateCcw,
  SquarePen,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  DiaryNote,
  DiarySummaryResponse,
  PatientProfile,
  ProfileBundle,
  SymptomEntry,
  SymptomImpact,
  SymptomOngoing,
  SymptomSeverity,
} from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import {
  addDaysToLocalDate,
  extractHHMMFromIso,
  formatReadableDate,
  formatShortDateLabel,
  formatTime12h,
  getLocalTimeHHMM,
  getLocalTodayDate,
} from '../lib/dateTime.ts';

interface MedicationDiaryViewProps {
  profile: PatientProfile;
  symptoms: SymptomEntry[];
  diaryNotes: DiaryNote[];
  onBundleUpdated: (bundle: ProfileBundle) => void;
  onSendSummaryToPharmacist: (summaryText: string, periodLabel: string) => void;
}

type FeedItem =
  | {
      kind: 'symptom';
      id: string;
      sortTime: string;
      createdAt: string;
      displayTime: string;
      symptom: SymptomEntry;
    }
  | {
      kind: 'note';
      id: string;
      sortTime: string;
      createdAt: string;
      displayTime: string;
      note: DiaryNote;
    };

function getMondayOfWeek(localDate: string): string {
  const [y, m, d] = localDate.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  const day = dt.getDay(); // 0=Sun, 1=Mon, ...
  const diffToMonday = day === 0 ? -6 : 1 - day;
  dt.setDate(dt.getDate() + diffToMonday);
  return getLocalTodayDate(dt);
}

function formatMonthYear(localDate: string): string {
  const [y, m, d] = localDate.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  return dt.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

function formatWeekdayShort(localDate: string): string {
  const [y, m, d] = localDate.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  return dt.toLocaleDateString(undefined, { weekday: 'short' });
}

export function MedicationDiaryView({
  profile,
  symptoms,
  diaryNotes = [],
  onBundleUpdated,
  onSendSummaryToPharmacist,
}: MedicationDiaryViewProps) {
  const profileId = profile.id;
  const todayStr = getLocalTodayDate();

  const [selectedDate, setSelectedDate] = useState<string>(todayStr);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const [y, m] = todayStr.split('-').map(Number);
    return { year: y, month: m - 1 };
  });

  // "Add an entry" dropdown + contextual form state (hidden until user chooses an entry type)
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [activeForm, setActiveForm] = useState<'none' | 'note' | 'symptom'>('none');
  const addMenuRef = useRef<HTMLDivElement | null>(null);
  const calendarRef = useRef<HTMLDivElement | null>(null);

  // Note form state
  const [noteContent, setNoteContent] = useState('');
  const [noteTime, setNoteTime] = useState(() => getLocalTimeHHMM());
  const [noteTimeUnknown, setNoteTimeUnknown] = useState(false);
  const [savingNote, setSavingNote] = useState(false);

  // Symptom form state
  const [symptomText, setSymptomText] = useState('');
  const [onsetUnknown, setOnsetUnknown] = useState(false);
  const [onsetTime, setOnsetTime] = useState('09:00');
  const [severity, setSeverity] = useState<SymptomSeverity>('Mild');
  const [dailyImpact, setDailyImpact] = useState<SymptomImpact>('A little');
  const [ongoing, setOngoing] = useState<SymptomOngoing>('Yes');
  const [savingSymptom, setSavingSymptom] = useState(false);

  const [diaryError, setDiaryError] = useState<string | null>(null);
  const [diaryNotice, setDiaryNotice] = useState<string | null>(null);

  // Summary modal dialog
  const [summaryModalOpen, setSummaryModalOpen] = useState(false);
  const [summaryPeriod, setSummaryPeriod] = useState<'7' | '14' | '30' | 'all'>('all');
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [summaryResult, setSummaryResult] = useState<DiarySummaryResponse | null>(null);
  const [editableSummaryText, setEditableSummaryText] = useState('');
  const summaryRequestIdRef = useRef(0);

  // Close menus/popovers/modal on outside click or Escape
  useEffect(() => {
    if (!addMenuOpen && !calendarOpen && !summaryModalOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (addMenuOpen && addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setAddMenuOpen(false);
      }
      if (calendarOpen && calendarRef.current && !calendarRef.current.contains(e.target as Node)) {
        setCalendarOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAddMenuOpen(false);
        setCalendarOpen(false);
        setSummaryModalOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [addMenuOpen, calendarOpen, summaryModalOpen]);

  const isToday = selectedDate === todayStr;

  // Map of dates that have recorded symptoms or notes
  const entryCountsByDate = useMemo(() => {
    const counts = new Map<string, number>();
    const bump = (d: string) => counts.set(d, (counts.get(d) ?? 0) + 1);
    symptoms.forEach((s) => bump(s.logDate));
    diaryNotes.forEach((n) => bump(n.logDate));
    return counts;
  }, [symptoms, diaryNotes]);

  // 7-day Monday–Sunday week strip around selectedDate
  const weekDays = useMemo(() => {
    const monday = getMondayOfWeek(selectedDate);
    return Array.from({ length: 7 }, (_, i) => {
      const dateStr = addDaysToLocalDate(monday, i);
      return {
        dateStr,
        weekday: formatWeekdayShort(dateStr),
        shortLabel: formatShortDateLabel(dateStr),
        isFuture: dateStr > todayStr,
        isSelected: dateStr === selectedDate,
        hasEntries: (entryCountsByDate.get(dateStr) ?? 0) > 0,
      };
    });
  }, [selectedDate, todayStr, entryCountsByDate]);

  // Combined chronological feed of symptoms + notes for selectedDate
  const dailyFeed = useMemo<FeedItem[]>(() => {
    const items: FeedItem[] = [];

    for (const sym of symptoms) {
      if (sym.logDate !== selectedDate) continue;
      const isSpecificTime = /^\d{2}:\d{2}$/.test(sym.onsetTime);
      const sortTime = isSpecificTime ? sym.onsetTime : extractHHMMFromIso(sym.createdAt) || '23:59';
      items.push({
        kind: 'symptom',
        id: sym.id,
        sortTime,
        createdAt: sym.createdAt,
        displayTime: isSpecificTime ? formatTime12h(sym.onsetTime) : 'Time not sure',
        symptom: sym,
      });
    }

    for (const note of diaryNotes) {
      if (note.logDate !== selectedDate) continue;
      const isSpecificTime = /^\d{2}:\d{2}$/.test(note.loggedTime);
      const fallbackHHMM = extractHHMMFromIso(note.createdAt);
      const sortTime = isSpecificTime ? note.loggedTime : fallbackHHMM || '23:59';
      items.push({
        kind: 'note',
        id: note.id,
        sortTime,
        createdAt: note.createdAt,
        displayTime: isSpecificTime
          ? formatTime12h(note.loggedTime)
          : fallbackHHMM
          ? formatTime12h(fallbackHHMM)
          : 'Note',
        note,
      });
    }

    items.sort(
      (a, b) => a.sortTime.localeCompare(b.sortTime) || a.createdAt.localeCompare(b.createdAt)
    );
    return items;
  }, [symptoms, diaryNotes, selectedDate]);

  // Recent historical entries across other dates (shown when the selected day has no entries yet)
  const recentHistoryEntries = useMemo(() => {
    const all: Array<{
      id: string;
      kind: 'symptom' | 'note';
      logDate: string;
      displayTime: string;
      text: string;
      meta?: string;
      sortKey: string;
    }> = [];

    for (const sym of symptoms) {
      const isSpecific = /^\d{2}:\d{2}$/.test(sym.onsetTime);
      all.push({
        id: `sym_${sym.id}`,
        kind: 'symptom',
        logDate: sym.logDate,
        displayTime: isSpecific ? formatTime12h(sym.onsetTime) : 'Time not sure',
        text: sym.description,
        meta: `${sym.severity} · Impact: ${sym.dailyImpact} · Ongoing: ${sym.ongoing}`,
        sortKey: `${sym.logDate}T${isSpecific ? sym.onsetTime : '23:59'}`,
      });
    }

    for (const note of diaryNotes) {
      const isSpecific = /^\d{2}:\d{2}$/.test(note.loggedTime);
      const fallbackHHMM = extractHHMMFromIso(note.createdAt);
      all.push({
        id: `note_${note.id}`,
        kind: 'note',
        logDate: note.logDate,
        displayTime: isSpecific
          ? formatTime12h(note.loggedTime)
          : fallbackHHMM
          ? formatTime12h(fallbackHHMM)
          : '',
        text: note.content,
        sortKey: `${note.logDate}T${isSpecific ? note.loggedTime : fallbackHHMM || '23:59'}`,
      });
    }

    return all
      .filter((entry) => entry.logDate !== selectedDate)
      .sort((a, b) => b.sortKey.localeCompare(a.sortKey))
      .slice(0, 6);
  }, [symptoms, diaryNotes, selectedDate]);

  // Compact month calendar grid for older entries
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
    setDiaryError(null);
    setDiaryNotice(null);
    const [y, m] = nextDate.split('-').map(Number);
    setCalendarMonth({ year: y, month: m - 1 });
  };

  const shiftCalendarMonth = (delta: number) => {
    const next = new Date(calendarMonth.year, calendarMonth.month + delta, 1);
    setCalendarMonth({ year: next.getFullYear(), month: next.getMonth() });
  };

  const openEntryForm = (formType: 'note' | 'symptom') => {
    setAddMenuOpen(false);
    setDiaryError(null);
    setDiaryNotice(null);
    if (formType === 'note') {
      setNoteTime(getLocalTimeHHMM());
    }
    setActiveForm(formType);
  };

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteContent.trim()) {
      setDiaryError('Please write a note before saving.');
      return;
    }
    setSavingNote(true);
    setDiaryError(null);
    try {
      const resp = await api.addDiaryNote(profileId, {
        logDate: selectedDate,
        content: noteContent.trim(),
        loggedTime: noteTimeUnknown ? '' : noteTime,
        clientToday: todayStr,
      });
      onBundleUpdated(resp.bundle);
      setNoteContent('');
      setActiveForm('none');
      setDiaryNotice(`Saved note for ${formatShortDateLabel(selectedDate)}.`);
    } catch (err: unknown) {
      setDiaryError(err instanceof Error ? err.message : 'Could not save note.');
    } finally {
      setSavingNote(false);
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    try {
      const resp = await api.deleteDiaryNote(profileId, noteId);
      onBundleUpdated(resp.bundle);
    } catch (err: unknown) {
      setDiaryError(err instanceof Error ? err.message : 'Could not remove note.');
    }
  };

  const handleSaveSymptom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!symptomText.trim()) {
      setDiaryError('Please describe how you have been feeling.');
      return;
    }
    setSavingSymptom(true);
    setDiaryError(null);
    try {
      const resp = await api.addSymptom(profileId, {
        logDate: selectedDate,
        description: symptomText.trim(),
        onsetTime: onsetUnknown ? 'Not sure' : onsetTime || 'Not sure',
        severity,
        dailyImpact,
        ongoing,
        clientToday: todayStr,
      });
      onBundleUpdated(resp.bundle);
      setSymptomText('');
      setActiveForm('none');
      setDiaryNotice(`Saved symptom entry for ${formatShortDateLabel(selectedDate)}.`);
    } catch (err: unknown) {
      setDiaryError(err instanceof Error ? err.message : 'Could not save symptom entry.');
    } finally {
      setSavingSymptom(false);
    }
  };

  const handleDeleteSymptom = async (symptomId: string) => {
    try {
      const resp = await api.deleteSymptom(profileId, symptomId);
      onBundleUpdated(resp.bundle);
    } catch (err: unknown) {
      setDiaryError(err instanceof Error ? err.message : 'Could not remove symptom entry.');
    }
  };

  const handleGenerateSummary = async (periodOverride?: '7' | '14' | '30' | 'all') => {
    const targetPeriod = periodOverride ?? summaryPeriod;
    const requestId = ++summaryRequestIdRef.current;
    setSummaryLoading(true);
    setSummaryError(null);
    try {
      let startDate = '2020-01-01';
      let periodLabel = 'All entries';
      if (targetPeriod === '7') {
        startDate = addDaysToLocalDate(todayStr, -6);
        periodLabel = 'Last 7 days';
      } else if (targetPeriod === '14') {
        startDate = addDaysToLocalDate(todayStr, -13);
        periodLabel = 'Last 14 days';
      } else if (targetPeriod === '30') {
        startDate = addDaysToLocalDate(todayStr, -29);
        periodLabel = 'Last 30 days';
      }
      const res = await api.summarizeDiary({
        profileId,
        periodLabel,
        startDate,
        endDate: todayStr,
      });
      if (requestId !== summaryRequestIdRef.current) return;
      setSummaryResult(res);
      setEditableSummaryText(res.draftText);
    } catch (err: unknown) {
      if (requestId !== summaryRequestIdRef.current) return;
      setSummaryError(err instanceof Error ? err.message : 'Could not create summary.');
    } finally {
      if (requestId === summaryRequestIdRef.current) {
        setSummaryLoading(false);
      }
    }
  };

  const handleOpenSummaryModal = () => {
    setAddMenuOpen(false);
    setSummaryPeriod('all');
    setSummaryModalOpen(true);
    void handleGenerateSummary('all');
  };

  const handleSelectSummaryPeriod = (nextPeriod: '7' | '14' | '30' | 'all') => {
    setSummaryPeriod(nextPeriod);
    void handleGenerateSummary(nextPeriod);
  };

  const handlePrintSummary = () => {
    window.print();
  };

  const handleDownloadSummary = () => {
    if (!editableSummaryText.trim()) return;
    const periodHeading = summaryResult ? summaryResult.periodLabel : 'All entries';
    const lines: string[] = [
      'MedClarity — Health Diary Summary',
      `Patient: ${profile.name}${profile.age !== null ? ` (Age ${profile.age})` : ''}`,
      ...(profile.diagnoses.length > 0
        ? [`Recorded conditions: ${profile.diagnoses.join(', ')}`]
        : []),
      `Period: ${periodHeading}`,
      `Prepared: ${todayStr}`,
      '',
      editableSummaryText.trim(),
      '',
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const safeName = profile.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    link.download = `medclarity-diary-summary-${safeName}-${todayStr}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const pastDateLabel = formatShortDateLabel(selectedDate);

  return (
    <>
      <div className="no-print space-y-6">
        {/* Page Header: Title & Subtitle */}
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 sm:text-3xl">Health Diary</h1>
          <p className="mt-1.5 text-base text-slate-600 prose-measure">
            A daily record of your medicines, how you feel, and anything you want to remember.
          </p>
        </div>

      {/* Compact Week Strip + Month Calendar Button for older entries */}
      <section className="relative rounded-xl border border-slate-200 bg-white p-2 sm:p-2.5">
        <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2" ref={calendarRef}>
            <div className="relative">
              <button
                type="button"
                onClick={() => setCalendarOpen((o) => !o)}
                aria-expanded={calendarOpen}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-50 whitespace-nowrap"
              >
                <Calendar className="h-4 w-4 text-slate-700" aria-hidden="true" />
                <span>{formatMonthYear(selectedDate)}</span>
                <ChevronDown
                  className={`h-4 w-4 text-slate-500 transition-transform ${
                    calendarOpen ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>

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
                      const count = entryCountsByDate.get(cell.dateStr) ?? 0;
                      const hasEntries = count > 0;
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
                            hasEntries ? `, ${count} entries recorded` : ', no entries'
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
                          {hasEntries && (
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
                    Days marked with ▪ have saved notes or symptoms. Future dates cannot be logged.
                  </p>
                </div>
              )}
            </div>

            <div className="hidden h-8 w-px bg-slate-200 lg:block" aria-hidden="true" />

            <div className="grid flex-1 grid-cols-7 gap-1" role="group" aria-label="Week days">
              {weekDays.map((day) => (
                <button
                  key={day.dateStr}
                  type="button"
                  disabled={day.isFuture}
                  onClick={() => selectDateSafe(day.dateStr)}
                  aria-current={day.isSelected ? 'date' : undefined}
                  className={`flex min-w-[60px] flex-col items-center justify-center rounded-lg px-2 py-2 text-center transition-colors ${
                    day.isSelected
                      ? 'bg-[#0F766E] text-white shadow-xs'
                      : day.isFuture
                      ? 'cursor-not-allowed text-slate-300'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <span
                    className={`text-xs font-medium ${
                      day.isSelected
                        ? 'text-teal-50'
                        : day.isFuture
                        ? 'text-slate-300'
                        : 'text-slate-500'
                    }`}
                  >
                    {day.weekday}
                  </span>
                  <span
                    className={`mt-0.5 text-xs font-semibold sm:text-sm ${
                      day.isSelected
                        ? 'text-white'
                        : day.isFuture
                        ? 'text-slate-300'
                        : 'text-slate-800'
                    }`}
                  >
                    {day.shortLabel}
                  </span>
                  {day.hasEntries && (
                    <span
                      aria-hidden="true"
                      className={`mt-0.5 h-1.5 w-1.5 rounded-full ${
                        day.isSelected ? 'bg-teal-100' : 'bg-[#0F766E]'
                      }`}
                    />
                  )}
                </button>
              ))}
            </div>
          </div>

          {!isToday && (
            <div className="flex justify-end lg:pl-2">
              <button
                type="button"
                onClick={() => selectDateSafe(todayStr)}
                className="min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-semibold text-[#0F766E] hover:bg-teal-50 whitespace-nowrap"
              >
                Back to today
              </button>
            </div>
          )}
        </div>
      </section>

      {diaryError && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-[#FEF2F2] px-4 py-3 text-sm text-slate-900"
        >
          {diaryError}
        </div>
      )}

      {diaryNotice && (
        <div
          role="status"
          className="rounded-lg border border-emerald-200 bg-[#F0FDF4] px-4 py-3 text-sm text-slate-900"
        >
          {diaryNotice}
        </div>
      )}

      {/* Chronological Daily Feed (Symptoms + Notes combined) */}
      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900">
              Entries for {formatReadableDate(selectedDate, todayStr)}
            </h2>
            <p className="mt-0.5 text-xs font-medium text-slate-500">
              {dailyFeed.length} {dailyFeed.length === 1 ? 'entry' : 'entries'}
            </p>
          </div>

          <div className="relative" ref={addMenuRef}>
            <button
              type="button"
              onClick={() => setAddMenuOpen((o) => !o)}
              aria-haspopup="menu"
              aria-expanded={addMenuOpen}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-medium text-white hover:bg-[#0D5F59] whitespace-nowrap"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add an entry</span>
              <ChevronDown
                className={`h-4 w-4 transition-transform ${addMenuOpen ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>

            {addMenuOpen && (
              <div
                role="menu"
                className="absolute right-0 top-full z-30 mt-2 w-56 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => openEntryForm('note')}
                  className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium text-slate-800 hover:bg-slate-50"
                >
                  <SquarePen className="h-4 w-4 text-slate-600" aria-hidden="true" />
                  <span>Write a note</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => openEntryForm('symptom')}
                  className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium text-slate-800 hover:bg-slate-50"
                >
                  <Activity className="h-4 w-4 text-slate-600" aria-hidden="true" />
                  <span>Record a symptom</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Contextual Entry Form: Write a note (unfolds inside the selected day's card) */}
        {activeForm === 'note' && (
          <div className="border-b border-slate-200 bg-slate-50/60 p-5 sm:p-6 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Write a note</h3>
                <p className="mt-0.5 text-sm text-slate-600">
                  Saving for{' '}
                  <span className="font-medium text-slate-900">
                    {formatReadableDate(selectedDate, todayStr)}
                  </span>
                  .
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveForm('none')}
                aria-label="Close note form"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveNote} className="space-y-4">
              <label className="block">
                <span className="text-sm font-medium text-slate-800">Note</span>
                <textarea
                  rows={3}
                  value={noteContent}
                  onChange={(e) => setNoteContent(e.target.value)}
                  placeholder="For example: Picked up refill at pharmacy, or remembered to wait 30 minutes before coffee."
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#0F766E] focus:outline-none"
                />
              </label>

              <div className="max-w-xs">
                <span className="block text-xs font-medium text-slate-700">Time (optional)</span>
                <input
                  type="time"
                  disabled={noteTimeUnknown}
                  value={noteTime}
                  onChange={(e) => setNoteTime(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-mono-tabular disabled:bg-slate-100 disabled:text-slate-400"
                />
                <label className="mt-1.5 inline-flex items-center gap-1.5 text-xs text-slate-600">
                  <input
                    type="checkbox"
                    checked={noteTimeUnknown}
                    onChange={(e) => setNoteTimeUnknown(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[#0F766E]"
                  />
                  <span>No specific time</span>
                </label>
              </div>

              <div className="flex justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setActiveForm('none')}
                  className="min-h-[42px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingNote}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#0F766E] px-5 py-2 text-sm font-medium text-white hover:bg-[#0D5F59] disabled:opacity-60 whitespace-nowrap"
                >
                  {savingNote && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>{isToday ? 'Save note' : `Add note for ${pastDateLabel}`}</span>
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Contextual Entry Form: Record a symptom (unfolds inside the selected day's card) */}
        {activeForm === 'symptom' && (
          <div className="border-b border-slate-200 bg-slate-50/60 p-5 sm:p-6 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Record a symptom</h3>
                <p className="mt-0.5 text-sm text-slate-600">
                  Saving for{' '}
                  <span className="font-medium text-slate-900">
                    {formatReadableDate(selectedDate, todayStr)}
                  </span>
                  . If you have severe or sudden symptoms, use Get urgent help right away.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveForm('none')}
                aria-label="Close symptom form"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveSymptom} className="space-y-4">
              <label className="block">
                <span className="text-sm font-medium text-slate-800">
                  Tell us what happened, in your own words.
                </span>
                <textarea
                  rows={3}
                  value={symptomText}
                  onChange={(e) => setSymptomText(e.target.value)}
                  placeholder="For example: Mild stomach upset after breakfast, or felt dizzy when standing up."
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#0F766E] focus:outline-none"
                />
              </label>

              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <span className="block text-xs font-medium text-slate-700">
                    When did it start?
                  </span>
                  <div className="mt-1 flex items-center gap-2">
                    <input
                      type="time"
                      disabled={onsetUnknown}
                      value={onsetTime}
                      onChange={(e) => setOnsetTime(e.target.value)}
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-mono-tabular disabled:bg-slate-100 disabled:text-slate-400"
                    />
                  </div>
                  <label className="mt-1.5 inline-flex items-center gap-1.5 text-xs text-slate-600">
                    <input
                      type="checkbox"
                      checked={onsetUnknown}
                      onChange={(e) => setOnsetUnknown(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[#0F766E]"
                    />
                    <span>Not sure</span>
                  </label>
                </div>

                <label className="block">
                  <span className="text-xs font-medium text-slate-700">How strong is it?</span>
                  <select
                    value={severity}
                    onChange={(e) => setSeverity(e.target.value as SymptomSeverity)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900"
                  >
                    <option value="Mild">Mild</option>
                    <option value="Moderate">Moderate</option>
                    <option value="Severe">Severe</option>
                  </select>
                </label>

                <label className="block">
                  <span className="text-xs font-medium text-slate-700">
                    How much did it affect your day?
                  </span>
                  <select
                    value={dailyImpact}
                    onChange={(e) => setDailyImpact(e.target.value as SymptomImpact)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900"
                  >
                    <option value="Not at all">Not at all</option>
                    <option value="A little">A little</option>
                    <option value="Quite a bit">Quite a bit</option>
                    <option value="A lot">A lot</option>
                  </select>
                </label>

                <label className="block">
                  <span className="text-xs font-medium text-slate-700">Is it still happening?</span>
                  <select
                    value={ongoing}
                    onChange={(e) => setOngoing(e.target.value as SymptomOngoing)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900"
                  >
                    <option value="Yes">Yes</option>
                    <option value="No">No</option>
                    <option value="Comes and goes">Comes and goes</option>
                  </select>
                </label>
              </div>

              <div className="flex justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setActiveForm('none')}
                  className="min-h-[42px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingSymptom}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#0F766E] px-5 py-2 text-sm font-medium text-white hover:bg-[#0D5F59] disabled:opacity-60 whitespace-nowrap"
                >
                  {savingSymptom && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>{isToday ? 'Save symptom' : `Add entry for ${pastDateLabel}`}</span>
                </button>
              </div>
            </form>
          </div>
        )}

        {dailyFeed.length === 0 ? (
          <div>
            <div className="px-5 py-8 text-center">
              <p className="text-sm font-medium text-slate-700">
                No notes or symptoms recorded for {formatReadableDate(selectedDate, todayStr)}.
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Use <span className="font-medium text-slate-700">Add an entry</span> above to write
                a note or record how you&apos;ve been feeling.
              </p>
            </div>

            {recentHistoryEntries.length > 0 && (
              <div className="border-t border-slate-200 px-5 py-5">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Recent diary entries
                </h3>
                <ul className="mt-3 divide-y divide-slate-100">
                  {recentHistoryEntries.map((entry) => (
                    <li key={entry.id} className="py-3 first:pt-1 last:pb-0">
                      <button
                        type="button"
                        onClick={() => selectDateSafe(entry.logDate)}
                        className="flex w-full items-start justify-between gap-4 rounded-lg p-1.5 -m-1.5 text-left transition-colors hover:bg-slate-50"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                            <span className="font-semibold text-slate-700">
                              {formatReadableDate(entry.logDate, todayStr)}
                            </span>
                            {entry.displayTime && (
                              <span className="font-mono-tabular text-slate-500">
                                {entry.displayTime}
                              </span>
                            )}
                            <span
                              className={`inline-flex items-center gap-1 font-medium ${
                                entry.kind === 'symptom' ? 'text-[#0F766E]' : 'text-slate-600'
                              }`}
                            >
                              {entry.kind === 'symptom' ? (
                                <Activity className="h-3 w-3" aria-hidden="true" />
                              ) : (
                                <SquarePen className="h-3 w-3" aria-hidden="true" />
                              )}
                              <span>{entry.kind === 'symptom' ? 'Symptom' : 'Note'}</span>
                            </span>
                          </div>
                          <p className="mt-1 text-sm text-slate-900 prose-measure">{entry.text}</p>
                          {entry.meta && (
                            <p className="mt-0.5 text-xs text-slate-500">{entry.meta}</p>
                          )}
                        </div>
                        <ChevronRight
                          className="mt-1 h-4 w-4 shrink-0 text-slate-400"
                          aria-hidden="true"
                        />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : (
          <ul className="divide-y divide-slate-200">
            {dailyFeed.map((item) => (
              <li key={`${item.kind}_${item.id}`} className="flex items-start gap-4 p-5">
                <div className="w-24 shrink-0 pt-0.5">
                  <span className="font-mono-tabular text-xs font-semibold text-slate-600">
                    {item.displayTime}
                  </span>
                </div>

                <div className="min-w-0 flex-1">
                  {item.kind === 'symptom' ? (
                    <>
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F766E]">
                        <Activity className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Symptom</span>
                      </div>
                      <p className="mt-1 text-sm font-medium text-slate-900 prose-measure">
                        {item.symptom.description}
                      </p>
                      <p className="mt-1 text-xs text-slate-600">
                        {item.symptom.severity} · Impact: {item.symptom.dailyImpact} · Ongoing:{' '}
                        {item.symptom.ongoing}
                      </p>
                    </>
                  ) : (
                    <>
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                        <SquarePen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Note</span>
                      </div>
                      <p className="mt-1 whitespace-pre-wrap text-sm text-slate-900 prose-measure">
                        {item.note.content}
                      </p>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() =>
                    item.kind === 'symptom'
                      ? handleDeleteSymptom(item.id)
                      : handleDeleteNote(item.id)
                  }
                  className="shrink-0 rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  aria-label={item.kind === 'symptom' ? 'Remove symptom entry' : 'Remove note'}
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Bottom Summary Section: Generate summary */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-5 py-4">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-900">
            Prepare a summary for your pharmacist
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            Turn your logged notes and symptoms into an editable summary to print or download.
          </p>
        </div>

        <button
          type="button"
          onClick={handleOpenSummaryModal}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
        >
          <FileText className="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
          <span>Generate summary</span>
        </button>
      </section>
      </div>

      {/* AI-Generated Medication Diary Summary Modal Dialog */}
      {summaryModalOpen && (
        <div
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="diary-summary-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSummaryModalOpen(false);
          }}
        >
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-5">
              <div>
                <h2
                  id="diary-summary-modal-title"
                  className="text-lg font-semibold text-slate-900"
                >
                  Health diary summary
                </h2>
                <p className="mt-1 text-sm text-slate-600">
                  Optionally review and edit this AI-generated summary, then download or print it
                  for your doctor or pharmacist.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSummaryModalOpen(false)}
                aria-label="Close summary dialog"
                className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
              {/* Timeframe Switcher */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-600">Time range</span>
                <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                  {(
                    [
                      ['all', 'All entries'],
                      ['30', '30 days'],
                      ['14', '14 days'],
                      ['7', '7 days'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      disabled={summaryLoading}
                      onClick={() => handleSelectSummaryPeriod(val)}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap disabled:opacity-60 ${
                        summaryPeriod === val
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {summaryLoading ? (
                <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50 px-6 py-12 text-center">
                  <Loader2 className="h-7 w-7 animate-spin text-[#0F766E]" aria-hidden="true" />
                  <p className="mt-3 text-sm font-medium text-slate-800">
                    Generating your summary…
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Organizing your logged notes, symptoms, and medication history.
                  </p>
                </div>
              ) : summaryError ? (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-[#FEF2F2] p-4 space-y-3"
                >
                  <p className="text-sm text-slate-900">{summaryError}</p>
                  <button
                    type="button"
                    onClick={() => void handleGenerateSummary(summaryPeriod)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
                  >
                    Try again
                  </button>
                </div>
              ) : summaryResult ? (
                <>
                  {/* Editable Summary Draft */}
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label
                        htmlFor="diary-summary-editor"
                        className="text-sm font-semibold text-slate-900"
                      >
                        Review and edit (optional)
                      </label>
                      {editableSummaryText !== summaryResult.draftText && (
                        <button
                          type="button"
                          onClick={() => setEditableSummaryText(summaryResult.draftText)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
                        >
                          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Reset to generated draft</span>
                        </button>
                      )}
                    </div>
                    <textarea
                      id="diary-summary-editor"
                      rows={13}
                      value={editableSummaryText}
                      onChange={(e) => setEditableSummaryText(e.target.value)}
                      className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-900 leading-relaxed focus:border-[#0F766E] focus:outline-none"
                    />
                  </div>

                  {/* Separated Confirmed Dose-Taking & Reminder Activity Totals */}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
                      <h3 className="text-xs font-semibold text-slate-900">
                        Confirmed dose-taking
                      </h3>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        Only doses you confirmed. Never inferred from snoozes or dismissals.
                      </p>
                      <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
                        <div>
                          <dt className="text-slate-500">Taken</dt>
                          <dd className="font-mono-tabular font-semibold text-slate-900">
                            {summaryResult.confirmedDoseTaking.taken}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">Taken late</dt>
                          <dd className="font-mono-tabular font-semibold text-slate-900">
                            {summaryResult.confirmedDoseTaking.takenLate}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">Missed</dt>
                          <dd className="font-mono-tabular font-semibold text-slate-900">
                            {summaryResult.confirmedDoseTaking.missed}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">Not recorded</dt>
                          <dd className="font-mono-tabular font-semibold text-slate-900">
                            {summaryResult.confirmedDoseTaking.notRecorded}
                          </dd>
                        </div>
                      </dl>
                    </div>

                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
                      <h3 className="text-xs font-semibold text-slate-900">Reminder activity</h3>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        Tracked separately from confirmed doses. Previews excluded.
                      </p>
                      <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
                        <div>
                          <dt className="text-slate-500">Taken from reminder</dt>
                          <dd className="font-mono-tabular font-semibold text-slate-900">
                            {summaryResult.reminderActivity.markedTakenDirectly}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">Snoozed doses</dt>
                          <dd className="font-mono-tabular font-semibold text-slate-900">
                            {summaryResult.reminderActivity.snoozedDoses} (
                            {summaryResult.reminderActivity.totalSnoozes}×)
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">Dismissed · not recorded</dt>
                          <dd className="font-mono-tabular font-semibold text-slate-900">
                            {summaryResult.reminderActivity.dismissedRemainingNotRecorded}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">Dismissed · later logged</dt>
                          <dd className="font-mono-tabular font-semibold text-slate-900">
                            {summaryResult.reminderActivity.dismissedLaterLoggedTaken} taken ·{' '}
                            {summaryResult.reminderActivity.dismissedLaterLoggedMissed} missed
                          </dd>
                        </div>
                      </dl>
                    </div>
                  </div>
                </>
              ) : null}
            </div>

            {/* Modal Footer: Optional Send to Pharmacist + Primary Print & Download */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/70 px-6 py-4">
              {summaryResult && !summaryLoading ? (
                <button
                  type="button"
                  disabled={!editableSummaryText.trim()}
                  onClick={() => {
                    setSummaryModalOpen(false);
                    onSendSummaryToPharmacist(editableSummaryText, summaryResult.periodLabel);
                  }}
                  className="text-xs font-medium text-[#0F766E] hover:underline disabled:opacity-50"
                >
                  Send with a question to your pharmacist
                </button>
              ) : (
                <span />
              )}

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={summaryLoading || !editableSummaryText.trim()}
                  onClick={handlePrintSummary}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                >
                  <Printer className="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
                  <span>Print</span>
                </button>
                <button
                  type="button"
                  disabled={summaryLoading || !editableSummaryText.trim()}
                  onClick={handleDownloadSummary}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-medium text-white hover:bg-[#0D5F59] disabled:opacity-50 whitespace-nowrap"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  <span>Download</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Clean Printable Medication Diary Summary (for window.print()) */}
      <div className="hidden print:block print-only-container space-y-5">
        <div className="border-b border-slate-300 pb-4">
          <h1 className="text-2xl font-bold text-slate-900">
            MedClarity — Health Diary Summary
          </h1>
          <p className="mt-1 text-sm text-slate-700">
            Patient: {profile.name}
            {profile.age !== null ? ` · Age ${profile.age}` : ''} · Prepared:{' '}
            {formatReadableDate(todayStr, todayStr)}
          </p>
          {profile.diagnoses.length > 0 && (
            <p className="mt-0.5 text-sm text-slate-700">
              Recorded health conditions: {profile.diagnoses.join(', ')}
            </p>
          )}
          <p className="mt-0.5 text-sm text-slate-700">
            Period: {summaryResult ? summaryResult.periodLabel : 'All entries'}
          </p>
        </div>

        <div className="whitespace-pre-wrap text-sm leading-relaxed text-slate-900">
          {editableSummaryText}
        </div>
      </div>
    </>
  );
}
