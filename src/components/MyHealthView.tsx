import {
  Check,
  ClipboardPlus,
  Clock,
  Loader2,
  NotebookText,
  Pill,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ProfileBundle } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { HorizontalTabs } from './HorizontalTabs.tsx';
import { MedicationDiaryView } from './MedicationDiaryView.tsx';
import { MyMedicinesView } from './MyMedicinesView.tsx';

export type HealthSubTab = 'medicines' | 'conditions' | 'routine' | 'diary';

interface MyHealthViewProps {
  bundle: ProfileBundle;
  activeTab: HealthSubTab;
  onTabChange: (tab: HealthSubTab) => void;
  onBundleUpdated: (bundle: ProfileBundle) => void;
  onSendSummaryToPharmacist: (summaryText: string, periodLabel: string) => void;
}

export function MyHealthView({
  bundle,
  activeTab,
  onTabChange,
  onBundleUpdated,
  onSendSummaryToPharmacist,
}: MyHealthViewProps) {
  const { profile, medications, symptoms, diaryNotes } = bundle;

  // Routine form state backed by existing profile preferences columns & endpoint
  const [breakfastTime, setBreakfastTime] = useState(profile.breakfastTime);
  const [lunchTime, setLunchTime] = useState(profile.lunchTime);
  const [dinnerTime, setDinnerTime] = useState(profile.dinnerTime);
  const [bedtime, setBedtime] = useState(profile.bedtime);
  const [habitsNotes, setHabitsNotes] = useState(profile.habitsNotes);
  const [savingRoutine, setSavingRoutine] = useState(false);
  const [routineSaved, setRoutineSaved] = useState(false);
  const [routineError, setRoutineError] = useState<string | null>(null);

  useEffect(() => {
    setBreakfastTime(profile.breakfastTime);
    setLunchTime(profile.lunchTime);
    setDinnerTime(profile.dinnerTime);
    setBedtime(profile.bedtime);
    setHabitsNotes(profile.habitsNotes);
    setRoutineSaved(false);
    setRoutineError(null);
  }, [
    profile.id,
    profile.breakfastTime,
    profile.lunchTime,
    profile.dinnerTime,
    profile.bedtime,
    profile.habitsNotes,
  ]);

  const handleSaveRoutine = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingRoutine(true);
    setRoutineError(null);
    setRoutineSaved(false);
    try {
      await api.updatePreferences(profile.id, {
        breakfastTime,
        lunchTime,
        dinnerTime,
        bedtime,
        habitsNotes,
      });
      const fresh = await api.getProfileBundle(profile.id);
      onBundleUpdated(fresh);
      setRoutineSaved(true);
    } catch (err: unknown) {
      setRoutineError(err instanceof Error ? err.message : 'Could not save routine details.');
    } finally {
      setSavingRoutine(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="no-print space-y-5">
        <h1 className="text-2xl font-semibold text-slate-900 sm:text-3xl">My Health</h1>

        <HorizontalTabs<HealthSubTab>
          idPrefix="my-health"
          ariaLabel="My Health sections"
          activeId={activeTab}
          items={[
            { id: 'medicines', label: 'Medicines', icon: Pill },
            { id: 'conditions', label: 'Conditions & Allergies', icon: ClipboardPlus },
            { id: 'routine', label: 'Routine', icon: Clock },
            { id: 'diary', label: 'Diary', icon: NotebookText },
          ]}
          onChange={onTabChange}
        />
      </div>

      {activeTab === 'medicines' && (
        <div
          id="my-health-panel-medicines"
          role="tabpanel"
          aria-labelledby="my-health-tab-medicines"
        >
          <MyMedicinesView
            profileId={profile.id}
            medications={medications}
            onBundleUpdated={onBundleUpdated}
            embedded
          />
        </div>
      )}

      {activeTab === 'conditions' && (
        <div
          id="my-health-panel-conditions"
          role="tabpanel"
          aria-labelledby="my-health-tab-conditions"
          className="space-y-6"
        >
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <h2 className="text-lg font-semibold text-slate-900">Recorded health conditions</h2>
            <p className="mt-1 text-sm text-slate-600 prose-measure">
              Diagnoses explicitly listed in your medical and pharmacy history.
            </p>

            {profile.diagnoses.length === 0 ? (
              <p className="mt-4 text-sm text-slate-500">
                No health conditions are recorded in your pharmacy profile.
              </p>
            ) : (
              <ul className="mt-4 grid gap-x-8 gap-y-2.5 sm:grid-cols-2">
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
            )}

            <p className="mt-5 border-t border-slate-100 pt-3 text-xs italic text-slate-500">
              From your medical and pharmacy records.
            </p>
          </section>
        </div>
      )}

      {activeTab === 'routine' && (
        <div
          id="my-health-panel-routine"
          role="tabpanel"
          aria-labelledby="my-health-tab-routine"
          className="space-y-6"
        >
          <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                Meal times and daily habits
              </h2>
              <p className="mt-1 text-sm text-slate-600 prose-measure">
                Optional details saved separately from your pharmacy record.
              </p>
            </div>

            {routineSaved && (
              <div
                role="status"
                className="rounded-lg border border-emerald-200 bg-[#F0FDF4] px-4 py-3 text-sm text-slate-900"
              >
                <div className="flex items-center gap-2 font-medium text-[#15803D]">
                  <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Routine preferences saved.</span>
                </div>
              </div>
            )}

            {routineError && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-[#FEF2F2] px-4 py-3 text-sm text-slate-900"
              >
                {routineError}
              </div>
            )}

            <form onSubmit={handleSaveRoutine} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="block text-sm font-medium text-slate-700">Breakfast time</span>
                  <input
                    type="time"
                    value={breakfastTime}
                    onChange={(e) => {
                      setBreakfastTime(e.target.value);
                      setRoutineSaved(false);
                    }}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 font-mono-tabular focus:border-[#0F766E] focus:outline-none"
                  />
                </label>

                <label className="block">
                  <span className="block text-sm font-medium text-slate-700">Lunch time</span>
                  <input
                    type="time"
                    value={lunchTime}
                    onChange={(e) => {
                      setLunchTime(e.target.value);
                      setRoutineSaved(false);
                    }}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 font-mono-tabular focus:border-[#0F766E] focus:outline-none"
                  />
                </label>

                <label className="block">
                  <span className="block text-sm font-medium text-slate-700">Dinner time</span>
                  <input
                    type="time"
                    value={dinnerTime}
                    onChange={(e) => {
                      setDinnerTime(e.target.value);
                      setRoutineSaved(false);
                    }}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 font-mono-tabular focus:border-[#0F766E] focus:outline-none"
                  />
                </label>

                <label className="block">
                  <span className="block text-sm font-medium text-slate-700">Bedtime</span>
                  <input
                    type="time"
                    value={bedtime}
                    onChange={(e) => {
                      setBedtime(e.target.value);
                      setRoutineSaved(false);
                    }}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 font-mono-tabular focus:border-[#0F766E] focus:outline-none"
                  />
                </label>
              </div>

              <label className="block">
                <span className="block text-sm font-medium text-slate-700">
                  Daily foods or drinks (optional)
                </span>
                <span className="block text-xs text-slate-500">
                  For example: morning coffee, grapefruit, dairy, or herbal tea.
                </span>
                <textarea
                  rows={3}
                  value={habitsNotes}
                  onChange={(e) => {
                    setHabitsNotes(e.target.value);
                    setRoutineSaved(false);
                  }}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F766E] focus:outline-none"
                />
              </label>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingRoutine}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#0F766E] px-5 py-2 text-sm font-medium text-white hover:bg-[#0D5F59] disabled:opacity-60 whitespace-nowrap"
                >
                  {savingRoutine && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                  <span>Save routine</span>
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {activeTab === 'diary' && (
        <div
          id="my-health-panel-diary"
          role="tabpanel"
          aria-labelledby="my-health-tab-diary"
        >
          <MedicationDiaryView
            profile={profile}
            symptoms={symptoms}
            diaryNotes={diaryNotes}
            onBundleUpdated={onBundleUpdated}
            onSendSummaryToPharmacist={onSendSummaryToPharmacist}
            embedded
          />
        </div>
      )}
    </div>
  );
}
