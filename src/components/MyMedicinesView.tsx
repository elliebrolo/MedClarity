import {
  ChevronDown,
  ChevronUp,
  Edit2,
  ExternalLink,
  Info,
  Loader2,
  Pill,
  Plus,
  Trash2,
  X,
  ZoomIn,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Medication, ProfileBundle } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { formatTime12h } from '../lib/dateTime.ts';

interface MyMedicinesViewProps {
  profileId: string;
  medications: Medication[];
  onBundleUpdated: (bundle: ProfileBundle) => void;
  embedded?: boolean;
}

interface ReminderTimeValue {
  id: string;
  hour: string; // '1'..'12'
  minute: string; // '00'..'59'
  period: 'AM' | 'PM';
}

interface MedImageInfo {
  imageUrl: string | null;
  dailymedUrl: string | null;
  labelTitle: string | null;
  source: string | null;
  loading: boolean;
}

const HOURS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'];
const BASE_MINUTES = ['00', '05', '10', '15', '20', '25', '30', '35', '40', '45', '50', '55'];

// Module-level cache so DailyMed/openFDA photos remain instant across tab switches
const medImageCache = new Map<string, Omit<MedImageInfo, 'loading'>>();

function from24HourToPicker(hhmm: string, idx: number): ReminderTimeValue {
  const [hStr, mStr] = hhmm.split(':');
  const h24 = Number(hStr);
  const minute = (mStr || '00').padStart(2, '0');
  if (Number.isNaN(h24)) {
    return { id: `rem_${idx}_${Date.now()}`, hour: '8', minute: '00', period: 'AM' };
  }
  const period: 'AM' | 'PM' = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return {
    id: `rem_${idx}_${hhmm}`,
    hour: String(h12),
    minute,
    period,
  };
}

function to24HourString(val: ReminderTimeValue): string {
  const h12 = Number(val.hour) || 12;
  let h24 = h12 % 12;
  if (val.period === 'PM') h24 += 12;
  return `${String(h24).padStart(2, '0')}:${val.minute.padStart(2, '0')}`;
}

interface TimePickerListProps {
  times: ReminderTimeValue[];
  onChange: (next: ReminderTimeValue[]) => void;
}

function ReminderTimePickerList({ times, onChange }: TimePickerListProps) {
  const handleAddTime = () => {
    const defaultTime: ReminderTimeValue =
      times.length === 0
        ? { id: `rem_${Date.now()}`, hour: '8', minute: '00', period: 'AM' }
        : times.length === 1
        ? { id: `rem_${Date.now()}`, hour: '6', minute: '00', period: 'PM' }
        : { id: `rem_${Date.now()}`, hour: '12', minute: '00', period: 'PM' };
    onChange([...times, defaultTime]);
  };

  const handleUpdate = (id: string, patch: Partial<ReminderTimeValue>) => {
    onChange(times.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  };

  const handleRemove = (id: string) => {
    onChange(times.filter((t) => t.id !== id));
  };

  return (
    <div className="space-y-4">
      {times.map((t, index) => {
        const minuteOptions = BASE_MINUTES.includes(t.minute)
          ? BASE_MINUTES
          : [...BASE_MINUTES, t.minute].sort();

        return (
          <div key={t.id} className="space-y-2">
            <p className="text-sm font-semibold text-slate-900">Reminder {index + 1}</p>
            <div className="flex flex-wrap items-end gap-2">
              <label className="block">
                <span className="block text-xs text-slate-600">Hour</span>
                <select
                  aria-label={`Reminder ${index + 1} hour`}
                  value={t.hour}
                  onChange={(e) => handleUpdate(t.id, { hour: e.target.value })}
                  className="mt-1 min-h-[42px] min-w-[74px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 focus:border-[#0F766E] focus:outline-none"
                >
                  {HOURS.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </label>

              <span
                className="pb-2.5 text-base font-semibold text-slate-500"
                aria-hidden="true"
              >
                :
              </span>

              <label className="block">
                <span className="block text-xs text-slate-600">Minute</span>
                <select
                  aria-label={`Reminder ${index + 1} minute`}
                  value={t.minute}
                  onChange={(e) => handleUpdate(t.id, { minute: e.target.value })}
                  className="mt-1 min-h-[42px] min-w-[78px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 focus:border-[#0F766E] focus:outline-none"
                >
                  {minuteOptions.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="block text-xs text-slate-600">Period</span>
                <select
                  aria-label={`Reminder ${index + 1} AM or PM`}
                  value={t.period}
                  onChange={(e) =>
                    handleUpdate(t.id, { period: e.target.value as 'AM' | 'PM' })
                  }
                  className="mt-1 min-h-[42px] min-w-[82px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 focus:border-[#0F766E] focus:outline-none"
                >
                  <option value="AM">AM</option>
                  <option value="PM">PM</option>
                </select>
              </label>

              <button
                type="button"
                onClick={() => handleRemove(t.id)}
                aria-label={`Remove reminder ${index + 1}`}
                className="inline-flex h-[42px] w-[42px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-[#DC2626]"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        );
      })}

      <div>
        <button
          type="button"
          onClick={handleAddTime}
          className="inline-flex items-center gap-1 text-sm font-medium text-[#0F766E] underline underline-offset-4 hover:text-[#0D5F59]"
        >
          <span>{times.length === 0 ? '+ Add a reminder time' : '+ Add another reminder'}</span>
        </button>
      </div>
    </div>
  );
}

export function MyMedicinesView({
  profileId,
  medications,
  onBundleUpdated,
  embedded = false,
}: MyMedicinesViewProps) {
  const [showAddForm, setShowAddForm] = useState(false);
  const [headerInfoOpen, setHeaderInfoOpen] = useState(false);
  const headerInfoRef = useRef<HTMLDivElement | null>(null);
  const [addInfoOpen, setAddInfoOpen] = useState(false);
  const addInfoRef = useRef<HTMLDivElement | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [strength, setStrength] = useState('');
  const [reminderTimes, setReminderTimes] = useState<ReminderTimeValue[]>([]);
  const [directions, setDirections] = useState('');
  const [recordedPurpose, setRecordedPurpose] = useState('');
  const [timingNotes, setTimingNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [expandedMedIds, setExpandedMedIds] = useState<Set<string>>(new Set());
  const [imagesByMedId, setImagesByMedId] = useState<Record<string, MedImageInfo>>({});
  const [enlargedPhoto, setEnlargedPhoto] = useState<{
    medName: string;
    strength: string;
    imageUrl: string;
    dailymedUrl: string | null;
    labelTitle: string | null;
  } | null>(null);

  // Close info popovers on outside click or Escape
  useEffect(() => {
    if (!addInfoOpen && !headerInfoOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (addInfoOpen && addInfoRef.current && !addInfoRef.current.contains(e.target as Node)) {
        setAddInfoOpen(false);
      }
      if (
        headerInfoOpen &&
        headerInfoRef.current &&
        !headerInfoRef.current.contains(e.target as Node)
      ) {
        setHeaderInfoOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAddInfoOpen(false);
        setHeaderInfoOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [addInfoOpen, headerInfoOpen]);

  // Close enlarged photo lightbox on Escape
  useEffect(() => {
    if (!enlargedPhoto) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setEnlargedPhoto(null);
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [enlargedPhoto]);

  // Fetch official DailyMed / openFDA photos for each saved medicine
  useEffect(() => {
    let cancelled = false;

    const loadImages = async () => {
      for (const med of medications) {
        const cacheKey = `${med.name.toLowerCase()}|${med.strength.toLowerCase()}`;
        const cached = medImageCache.get(cacheKey);
        if (cached) {
          setImagesByMedId((prev) => ({
            ...prev,
            [med.id]: { ...cached, loading: false },
          }));
          continue;
        }

        setImagesByMedId((prev) =>
          prev[med.id]
            ? prev
            : {
                ...prev,
                [med.id]: {
                  imageUrl: null,
                  dailymedUrl: null,
                  labelTitle: null,
                  source: null,
                  loading: true,
                },
              }
        );

        api
          .getMedicationImage(med.name, med.strength)
          .then((res) => {
            const info = {
              imageUrl: res.imageUrl ?? null,
              dailymedUrl: res.dailymedUrl ?? null,
              labelTitle: res.labelTitle ?? null,
              source: res.source ?? null,
            };
            medImageCache.set(cacheKey, info);
            if (!cancelled) {
              setImagesByMedId((prev) => ({
                ...prev,
                [med.id]: { ...info, loading: false },
              }));
            }
          })
          .catch(() => {
            if (!cancelled) {
              setImagesByMedId((prev) => ({
                ...prev,
                [med.id]: {
                  imageUrl: null,
                  dailymedUrl: null,
                  labelTitle: null,
                  source: null,
                  loading: false,
                },
              }));
            }
          });
      }
    };

    loadImages();
    return () => {
      cancelled = true;
    };
  }, [medications]);

  const resetForm = () => {
    setName('');
    setStrength('');
    setReminderTimes([]); // Optional — blank by default
    setDirections('');
    setRecordedPurpose('');
    setTimingNotes('');
    setShowAddForm(false);
    setAddInfoOpen(false);
    setEditingId(null);
    setError(null);
  };

  const startEdit = (med: Medication) => {
    if (med.provenance === 'imported_pharmacy') return;
    setShowAddForm(false);
    setAddInfoOpen(false);
    setEditingId(med.id);
    setName(med.name);
    setStrength(med.strength);
    setReminderTimes(med.scheduledTimes.map((t, idx) => from24HourToPicker(t, idx)));
    setDirections(med.directions);
    setRecordedPurpose(med.recordedPurpose);
    setTimingNotes(med.timingNotes);
    setError(null);
  };

  const toggleMedExpanded = (medId: string) => {
    setExpandedMedIds((prev) => {
      const next = new Set(prev);
      if (next.has(medId)) next.delete(medId);
      else next.add(medId);
      return next;
    });
  };

  const serializePickerTimes = (): string[] => {
    const unique = new Set<string>();
    const out: string[] = [];
    for (const t of reminderTimes) {
      const hhmm = to24HourString(t);
      if (!unique.has(hhmm)) {
        unique.add(hhmm);
        out.push(hhmm);
      }
    }
    return out;
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Please enter a medicine name.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const resp = await api.addMedication(profileId, {
        name: name.trim(),
        strength: strength.trim(),
        directions: directions.trim(),
        recordedPurpose: recordedPurpose.trim(),
        timingNotes: timingNotes.trim(),
        scheduledTimes: serializePickerTimes(),
      });
      onBundleUpdated(resp.bundle);
      resetForm();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not save medicine.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingId) return;
    setSaving(true);
    setError(null);
    try {
      const resp = await api.updateMedication(profileId, editingId, {
        name: name.trim(),
        strength: strength.trim(),
        directions: directions.trim(),
        recordedPurpose: recordedPurpose.trim(),
        timingNotes: timingNotes.trim(),
        scheduledTimes: serializePickerTimes(),
      });
      onBundleUpdated(resp.bundle);
      resetForm();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not update medicine.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (med: Medication) => {
    if (med.provenance === 'imported_pharmacy') return;
    if (medications.length <= 1) {
      setError(
        'Each patient profile needs at least one saved medicine. Add another medicine first before removing this one.'
      );
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const resp = await api.deleteMedication(profileId, med.id);
      onBundleUpdated(resp.bundle);
      if (editingId === med.id) resetForm();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not remove medicine.');
    } finally {
      setSaving(false);
    }
  };

  const prescriptions = medications.filter((m) => m.provenance === 'imported_pharmacy');
  const patientEntered = medications.filter((m) => m.provenance !== 'imported_pharmacy');

  const renderMedicineCard = (med: Medication) => {
    const isPrescription = med.provenance === 'imported_pharmacy';
    const isEditing = editingId === med.id && !isPrescription;
    const isExpanded = expandedMedIds.has(med.id);
    const imgInfo = imagesByMedId[med.id];

    const accentClass = isPrescription
      ? 'border-l-[#0F766E] border-slate-200'
      : 'border-l-[#2563EB] border-blue-200/80';

    return (
      <article
        key={med.id}
        className={`rounded-xl border border-l-4 bg-white transition-colors ${accentClass}`}
      >
        {isEditing ? (
          <form onSubmit={handleSaveEdit} className="space-y-4 p-5 sm:p-6">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="text-xs font-medium text-slate-700">Medicine name</span>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-700">Strength</span>
                <input
                  type="text"
                  value={strength}
                  onChange={(e) => setStrength(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
                />
              </label>
            </div>

            <div className="space-y-2">
              <div>
                <span className="text-xs font-medium text-slate-700">When do you take it?</span>
                <span className="ml-1.5 text-xs text-slate-500">(optional)</span>
              </div>
              <ReminderTimePickerList times={reminderTimes} onChange={setReminderTimes} />
            </div>

            <label className="block">
              <span className="text-xs font-medium text-slate-700">
                Why you take it <span className="font-normal text-slate-500">(optional)</span>
              </span>
              <input
                type="text"
                value={recordedPurpose}
                onChange={(e) => setRecordedPurpose(e.target.value)}
                placeholder="Add the recorded reason you take this item"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
              />
            </label>

            <label className="block">
              <span className="text-xs font-medium text-slate-700">Directions</span>
              <input
                type="text"
                value={directions}
                onChange={(e) => setDirections(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
              />
            </label>

            <label className="block">
              <span className="text-xs font-medium text-slate-700">
                Food instructions <span className="font-normal text-slate-500">(optional)</span>
              </span>
              <input
                type="text"
                value={timingNotes}
                onChange={(e) => setTimingNotes(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
              />
            </label>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={resetForm}
                className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F766E] px-4 py-2 text-xs font-medium text-white hover:bg-[#0D5F59] disabled:opacity-60"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Save changes</span>
              </button>
            </div>
          </form>
        ) : (
          <div>
            {/* Collapsed Card Header: Photo + Name · Strength (+ Edit/Remove for Added by you) + Expand Chevron */}
            <div className="flex items-center justify-between gap-3 p-4 sm:px-6 sm:py-4">
              <div className="flex min-w-0 flex-1 items-center gap-3.5">
                {imgInfo?.imageUrl ? (
                  <button
                    type="button"
                    onClick={() =>
                      setEnlargedPhoto({
                        medName: med.name,
                        strength: med.strength,
                        imageUrl: imgInfo.imageUrl!,
                        dailymedUrl: imgInfo.dailymedUrl,
                        labelTitle: imgInfo.labelTitle,
                      })
                    }
                    aria-label={`Enlarge medication photo for ${med.name}`}
                    className="group relative h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/40"
                  >
                    <img
                      src={imgInfo.imageUrl}
                      alt={`${med.name} medication`}
                      className="h-full w-full object-cover transition-transform group-hover:scale-105"
                    />
                    <span className="absolute bottom-0.5 right-0.5 rounded bg-slate-900/65 p-0.5 text-white opacity-80 group-hover:opacity-100">
                      <ZoomIn className="h-2.5 w-2.5" aria-hidden="true" />
                    </span>
                  </button>
                ) : (
                  <div
                    className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border ${
                      isPrescription
                        ? 'border-[#0F766E]/20 bg-[#0F766E]/6 text-[#0F766E]'
                        : 'border-[#2563EB]/20 bg-[#2563EB]/6 text-[#2563EB]'
                    }`}
                    aria-hidden="true"
                  >
                    {imgInfo?.loading ? (
                      <Loader2 className="h-4 w-4 animate-spin opacity-60" />
                    ) : (
                      <Pill className="h-5 w-5" />
                    )}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => toggleMedExpanded(med.id)}
                  aria-expanded={isExpanded}
                  className="flex min-w-0 flex-1 items-center justify-between gap-3 rounded-lg py-1 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E]/40"
                >
                  <h3 className="flex flex-wrap items-baseline gap-x-2 text-lg font-semibold text-slate-900 sm:text-xl">
                    <span>{med.name}</span>
                    {med.strength && (
                      <>
                        <span className="font-normal text-slate-400" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono-tabular font-normal text-slate-700">
                          {med.strength}
                        </span>
                      </>
                    )}
                  </h3>

                  <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700">
                    {isExpanded ? (
                      <ChevronUp className="h-5 w-5" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-5 w-5" aria-hidden="true" />
                    )}
                  </span>
                </button>
              </div>

              {/* Only patient-entered medicines & supplements can be edited or removed */}
              {!isPrescription && (
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => startEdit(med)}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Edit2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Edit</span>
                  </button>
                  <button
                    type="button"
                    disabled={medications.length <= 1 || saving}
                    onClick={() => handleDelete(med)}
                    title={
                      medications.length <= 1
                        ? 'At least one medicine must remain saved.'
                        : 'Remove medicine'
                    }
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-red-50 hover:text-[#DC2626] disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Remove</span>
                  </button>
                </div>
              )}
            </div>

            {/* Expanded details: Why you take it -> How to take & When -> Food instructions */}
            {isExpanded && (
              <div className="border-t border-slate-100 px-5 pb-5 pt-4 sm:px-6 sm:pb-6">
                <div>
                  <p className="text-sm font-semibold text-slate-900">Why you take it</p>
                  {med.recordedPurpose ? (
                    <p className="mt-1 text-sm text-slate-700 prose-measure">
                      {med.recordedPurpose}
                    </p>
                  ) : (
                    <p className="mt-1 text-sm text-slate-500 prose-measure">
                      {isPrescription
                        ? 'Not recorded in your chart. Ask your doctor or pharmacist why this medicine was prescribed.'
                        : 'Not recorded — edit this entry to add why you take it.'}
                    </p>
                  )}
                </div>

                <div className="mt-4 grid gap-4 border-t border-slate-100 pt-4 sm:grid-cols-2">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">How to take</p>
                    <p className="mt-1 text-sm text-slate-700 prose-measure">
                      {med.directions || 'No directions listed.'}
                    </p>
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-slate-900">When</p>
                    <p className="mt-1 font-mono-tabular text-sm text-slate-700">
                      {med.scheduledTimes.length > 0
                        ? med.scheduledTimes.map((t) => formatTime12h(t)).join(', ')
                        : 'Not set'}
                    </p>
                  </div>
                </div>

                {med.timingNotes && (
                  <div className="mt-4 border-t border-slate-100 pt-4">
                    <p className="text-sm font-semibold text-slate-900">Food instructions</p>
                    <p className="mt-1 text-sm text-slate-700 prose-measure">{med.timingNotes}</p>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </article>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          {!embedded && (
            <h1 className="text-2xl font-semibold text-slate-900 sm:text-3xl">My Medicines</h1>
          )}
          <p className={`${embedded ? '' : 'mt-1.5 '}text-base text-slate-600 prose-measure`}>
            Understand what you take and why.
          </p>
        </div>
        <div className="relative flex items-center gap-2" ref={headerInfoRef}>
          <button
            type="button"
            onClick={() => {
              resetForm();
              setShowAddForm(true);
            }}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-medium text-white hover:bg-[#0D5F59] whitespace-nowrap"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Add medicine</span>
          </button>

          <button
            type="button"
            onClick={() => setHeaderInfoOpen((o) => !o)}
            aria-label="About adding medicines"
            aria-expanded={headerInfoOpen}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/40"
          >
            <Info className="h-4 w-4" aria-hidden="true" />
          </button>

          {headerInfoOpen && (
            <div
              role="tooltip"
              className="absolute right-0 top-full z-20 mt-2 w-80 max-w-[85vw] rounded-lg border border-slate-200 bg-white px-4 py-3 text-xs text-slate-700 shadow-lg leading-relaxed"
            >
              Add any over-the-counter medicines or supplements you currently take that aren&apos;t
              already listed. Prescription medicines must be added or updated through your pharmacy.
            </div>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-[#FEF2F2] px-4 py-3 text-sm text-slate-900"
        >
          {error}
        </div>
      )}

      {showAddForm && (
        <form
          onSubmit={handleAdd}
          className="rounded-xl border border-slate-200 bg-white p-6 space-y-5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="relative flex items-center gap-1.5" ref={addInfoRef}>
              <h2 className="text-base font-semibold text-slate-900">
                Add a medicine or supplement
              </h2>
              <button
                type="button"
                onClick={() => setAddInfoOpen((o) => !o)}
                aria-label="About adding medicines"
                aria-expanded={addInfoOpen}
                className="inline-flex h-6 w-6 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/40"
              >
                <Info className="h-4 w-4" aria-hidden="true" />
              </button>

              {addInfoOpen && (
                <div
                  role="tooltip"
                  className="absolute left-0 top-full z-20 mt-1.5 w-80 max-w-[85vw] rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs text-slate-700 shadow-md leading-relaxed"
                >
                  You can add over-the-counter medicines and supplements here. Prescription
                  medicines must be added or updated through your pharmacy.
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={resetForm}
              className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100"
              aria-label="Close form"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="text-sm font-medium text-slate-700">Medicine name</span>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="For example: Vitamin D3"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="text-sm font-medium text-slate-700">Strength</span>
              <input
                type="text"
                value={strength}
                onChange={(e) => setStrength(e.target.value)}
                placeholder="For example: 1000 IU"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
              />
            </label>
          </div>

          <div className="space-y-2.5">
            <div>
              <span className="text-sm font-medium text-slate-700">When do you take it?</span>
              <span className="ml-1.5 text-xs text-slate-500">(optional)</span>
            </div>
            <ReminderTimePickerList times={reminderTimes} onChange={setReminderTimes} />
          </div>

          <label className="block">
            <span className="text-sm font-medium text-slate-700">
              Why you take it <span className="font-normal text-slate-500">(optional)</span>
            </span>
            <input
              type="text"
              value={recordedPurpose}
              onChange={(e) => setRecordedPurpose(e.target.value)}
              placeholder="For example: Recommended by my doctor for low vitamin D"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
            />
          </label>

          <label className="block">
            <span className="text-sm font-medium text-slate-700">Directions</span>
            <input
              type="text"
              value={directions}
              onChange={(e) => setDirections(e.target.value)}
              placeholder="For example: Take 1 capsule daily with breakfast"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
            />
          </label>

          <label className="block">
            <span className="text-sm font-medium text-slate-700">
              Food instructions <span className="font-normal text-slate-500">(optional)</span>
            </span>
            <input
              type="text"
              value={timingNotes}
              onChange={(e) => setTimingNotes(e.target.value)}
              placeholder="For example: Take with a meal"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
            />
          </label>

          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={resetForm}
              className="min-h-[40px] rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-medium text-white hover:bg-[#0D5F59] disabled:opacity-60"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>Save medicine</span>
            </button>
          </div>
        </form>
      )}

      {/* Section 1: From your pharmacy */}
      <section className="space-y-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-700">
          <span className="h-2.5 w-2.5 rounded-full bg-[#0F766E]" aria-hidden="true" />
          <span>
            From your pharmacy · {prescriptions.length}{' '}
            {prescriptions.length === 1 ? 'item' : 'items'}
          </span>
        </h2>

        {prescriptions.length === 0 ? (
          <p className="rounded-xl border border-slate-200 bg-white px-5 py-4 text-sm text-slate-500">
            No prescriptions listed from your pharmacy.
          </p>
        ) : (
          <div className="space-y-3">{prescriptions.map(renderMedicineCard)}</div>
        )}
      </section>

      {/* Section 2: Added by you */}
      <section className="space-y-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-700">
          <span className="h-2.5 w-2.5 rounded-full bg-[#2563EB]" aria-hidden="true" />
          <span>
            Added by you · {patientEntered.length}{' '}
            {patientEntered.length === 1 ? 'item' : 'items'}
          </span>
        </h2>

        {patientEntered.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-200 bg-white/70 px-5 py-4 text-sm text-slate-500">
            No over-the-counter medicines or supplements added yet.
          </p>
        ) : (
          <div className="space-y-3">{patientEntered.map(renderMedicineCard)}</div>
        )}
      </section>

      {/* Tap-to-enlarge official medication photo lightbox */}
      {enlargedPhoto && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="med-photo-modal-title"
          onClick={() => setEnlargedPhoto(null)}
        >
          <div
            className="w-full max-w-lg overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-3.5">
              <div>
                <h2
                  id="med-photo-modal-title"
                  className="text-base font-semibold text-slate-900"
                >
                  {enlargedPhoto.medName}
                  {enlargedPhoto.strength ? ` · ${enlargedPhoto.strength}` : ''}
                </h2>
                <p className="text-xs text-slate-500">Medication appearance reference</p>
              </div>
              <button
                type="button"
                onClick={() => setEnlargedPhoto(null)}
                aria-label="Close photo"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex max-h-[65vh] items-center justify-center overflow-hidden bg-[#F4F3F1] p-5">
              <img
                src={enlargedPhoto.imageUrl}
                alt={`${enlargedPhoto.medName} medication photo`}
                className="max-h-[54vh] w-full max-w-sm rounded-lg object-contain shadow-sm"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-5 py-3 text-xs text-slate-600">
              <span>Actual pill color, shape, and imprint may vary by manufacturer.</span>
              {enlargedPhoto.dailymedUrl && (
                <a
                  href={enlargedPhoto.dailymedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-[#0F766E] hover:underline whitespace-nowrap"
                >
                  <span>Open on DailyMed</span>
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
