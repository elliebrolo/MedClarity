import {
  ChevronDown,
  ChevronUp,
  Download,
  Printer,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type {
  ConsultationNote,
  PatientProfile,
} from '../../shared/types.ts';
import { formatReadableDate, getLocalTodayDate } from '../lib/dateTime.ts';

interface RecordsVisitsViewProps {
  profile: PatientProfile;
  notes: ConsultationNote[];
  embedded?: boolean;
}

function renderStructuredNoteBody(fullText: string, printMode = false) {
  const blocks = fullText
    .split(/\n\n+/)
    .map((b) => b.trim())
    .filter(Boolean);

  const hasDapHeadings = blocks.some((b) => /^(Data|Assessment|Plan):/i.test(b));

  if (!hasDapHeadings) {
    return (
      <p
        className={`whitespace-pre-line text-sm leading-relaxed ${
          printMode ? 'text-slate-800' : 'text-slate-700 prose-measure'
        }`}
      >
        {fullText}
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {blocks.map((block, idx) => {
        const match = /^(Data|Assessment|Plan):\s*([\s\S]*)$/i.exec(block);
        if (!match) {
          return (
            <p
              key={idx}
              className={`whitespace-pre-line text-sm leading-relaxed ${
                printMode ? 'text-slate-800' : 'text-slate-700 prose-measure'
              }`}
            >
              {block}
            </p>
          );
        }
        const [, heading, body] = match;
        return (
          <div key={idx}>
            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-900">
              {heading}
            </h4>
            <p
              className={`mt-1 whitespace-pre-line text-sm leading-relaxed ${
                printMode ? 'text-slate-800' : 'text-slate-700 prose-measure'
              }`}
            >
              {body.trim()}
            </p>
          </div>
        );
      })}
    </div>
  );
}

export function RecordsVisitsView({
  profile,
  notes,
  embedded = false,
}: RecordsVisitsViewProps) {
  const [expandedNoteId, setExpandedNoteId] = useState<string | null>(null);
  const [selectedNoteIds, setSelectedNoteIds] = useState<Set<string>>(new Set());

  const sortedNotes = useMemo(
    () => [...notes].sort((a, b) => b.noteDate.localeCompare(a.noteDate)),
    [notes]
  );

  const toggleNoteSelection = (id: string) => {
    setSelectedNoteIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allSelected = sortedNotes.length > 0 && selectedNoteIds.size === sortedNotes.length;

  const handleToggleSelectAll = () => {
    if (allSelected) {
      setSelectedNoteIds(new Set());
    } else {
      setSelectedNoteIds(new Set(sortedNotes.map((n) => n.id)));
    }
  };

  // When nothing is specifically checked, Print / Download includes all notes (newest first);
  // when one or more notes are checked, Print / Download includes only the selected notes (newest first).
  const notesForExport = useMemo(() => {
    if (selectedNoteIds.size === 0) return sortedNotes;
    return sortedNotes.filter((n) => selectedNoteIds.has(n.id));
  }, [sortedNotes, selectedNoteIds]);

  const exportCountLabel =
    selectedNoteIds.size > 0
      ? `(${selectedNoteIds.size} selected)`
      : sortedNotes.length > 0
      ? '(all)'
      : '';

  const handlePrintNotes = () => {
    window.print();
  };

  const handleDownloadNotes = () => {
    if (notesForExport.length === 0) return;
    const lines: string[] = [
      `MedClarity — Appointment & Visit Notes`,
      `Patient: ${profile.name}${profile.age !== null ? ` (Age ${profile.age})` : ''}`,
      ...(profile.diagnoses.length > 0
        ? [`Recorded conditions: ${profile.diagnoses.join(', ')}`]
        : []),
      `Pharmacy: ${profile.pharmacyName} (${profile.pharmacyPhone})`,
      `Exported: ${getLocalTodayDate()}`,
      '',
    ];

    notesForExport.forEach((n, idx) => {
      lines.push(`${idx + 1}. ${formatReadableDate(n.noteDate)} (${n.noteDate})`);
      lines.push(`Pharmacist: ${n.pharmacistName} — ${n.pharmacyName}`);
      lines.push(`Visit reason: ${n.title}`);
      lines.push(`Summary: ${n.summary}`);
      lines.push('');
      lines.push(n.fullText);
      lines.push('');
      lines.push('------------------------------------------------------------');
      lines.push('');
    });

    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const safeName = profile.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    link.download = `medclarity-notes-${safeName}-${getLocalTodayDate()}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="no-print flex flex-wrap items-center justify-between gap-4">
        <div>
          {!embedded && (
            <h1 className="text-2xl font-semibold text-slate-900 sm:text-3xl">Pharmacist Notes</h1>
          )}
          <p className={`${embedded ? '' : 'mt-1.5 '}text-base text-slate-600 prose-measure`}>
            Review notes and instructions from your pharmacy consultations.
          </p>
        </div>

        {sortedNotes.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handlePrintNotes}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
            >
              <Printer className="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
              <span>Print notes {exportCountLabel}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadNotes}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-medium text-white hover:bg-[#0D5F59] whitespace-nowrap"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>Download notes {exportCountLabel}</span>
            </button>
          </div>
        )}
      </div>

      {/* Screen view: Consultation notes */}
      <div className="no-print space-y-6">
        <section className="rounded-xl border border-slate-200 bg-white p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Appointment & visit notes</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Select specific notes to print or download, or leave unchecked to include all notes.
              </p>
            </div>
            {sortedNotes.length > 1 && (
              <button
                type="button"
                onClick={handleToggleSelectAll}
                className="text-xs font-medium text-[#0F766E] hover:underline whitespace-nowrap"
              >
                {allSelected ? 'Clear selection' : 'Select all'}
              </button>
            )}
          </div>

          {sortedNotes.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500">No appointment or visit notes saved yet.</p>
          ) : (
            <ul className="mt-4 divide-y divide-slate-200 border-t border-slate-200">
              {sortedNotes.map((n) => {
                const expanded = expandedNoteId === n.id;
                const checked = selectedNoteIds.has(n.id);
                const formattedDate = formatReadableDate(n.noteDate);
                return (
                  <li key={n.id} className="py-4">
                    <div className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleNoteSelection(n.id)}
                        aria-label={`Select note from ${formattedDate}: ${n.title}`}
                        className="mt-1 h-4 w-4 shrink-0 rounded border-slate-300 accent-[#0F766E]"
                      />
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => setExpandedNoteId(expanded ? null : n.id)}
                          className="flex w-full items-start justify-between gap-4 text-left"
                          aria-expanded={expanded}
                        >
                          <div>
                            <h3 className="text-base font-semibold text-slate-900">
                              {formattedDate}
                            </h3>
                            <p className="mt-0.5 text-sm font-medium text-slate-700">
                              {n.pharmacistName} · {n.title}
                            </p>
                            <p className="mt-1.5 text-sm text-slate-600 prose-measure">
                              {n.summary}
                            </p>
                          </div>
                          {expanded ? (
                            <ChevronUp className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                          ) : (
                            <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                          )}
                        </button>
                        {expanded && (
                          <div className="mt-3.5 border-t border-slate-100 pt-3.5">
                            {renderStructuredNoteBody(n.fullText)}
                          </div>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {/* Print-only clean view of all or selected appointment notes (newest first) */}
      <section className="hidden print:block print-only-container space-y-6">
        <div className="border-b border-slate-300 pb-4">
          <h2 className="text-xl font-semibold text-slate-900">
            MedClarity appointment notes — {profile.name}
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            {profile.age !== null ? `Age ${profile.age} · ` : ''}
            {profile.pharmacyName} ({profile.pharmacyPhone}) · Printed {getLocalTodayDate()}
          </p>
          {profile.diagnoses.length > 0 && (
            <p className="mt-0.5 text-sm text-slate-600">
              Recorded health conditions: {profile.diagnoses.join(', ')}
            </p>
          )}
        </div>

        <ul className="divide-y divide-slate-200">
          {notesForExport.map((n) => (
            <li key={n.id} className="py-4 space-y-2">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {formatReadableDate(n.noteDate)}
                </h3>
                <p className="mt-0.5 text-sm font-medium text-slate-700">
                  {n.pharmacistName} · {n.title}
                </p>
              </div>
              <div className="pt-1">{renderStructuredNoteBody(n.fullText, true)}</div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
