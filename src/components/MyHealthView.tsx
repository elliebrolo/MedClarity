import {
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardPlus,
  Clock,
  Edit3,
  Loader2,
  NotebookText,
  Pill,
  Plus,
  Trash2,
  Utensils,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type {
  MemoryProvenance,
  PatientMemory,
  ProfileBundle,
} from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { formatTime12h } from '../lib/dateTime.ts';
import { ConditionEducationCards } from './ConditionEducationCards.tsx';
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

function getProvenanceLabel(sourceType: MemoryProvenance, status: PatientMemory['status']): string {
  if (sourceType === 'pharmacy_record') return 'Pharmacy record';
  if (sourceType === 'template_default') {
    return status === 'confirmed' ? 'Confirmed by you' : 'Starter default · Not yet confirmed';
  }
  if (sourceType === 'patient_confirmed') return 'Confirmed by you';
  return status === 'confirmed' ? 'Confirmed by you' : 'Suggested from recent meals';
}

export function MyHealthView({
  bundle,
  activeTab,
  onTabChange,
  onBundleUpdated,
  onSendSummaryToPharmacist,
}: MyHealthViewProps) {
  const { profile, medications, symptoms, diaryNotes, memories, confirmedMeals } = bundle;

  // Routine form state backed by existing profile preferences columns & endpoint
  const [breakfastTime, setBreakfastTime] = useState(profile.breakfastTime);
  const [lunchTime, setLunchTime] = useState(profile.lunchTime);
  const [dinnerTime, setDinnerTime] = useState(profile.dinnerTime);
  const [bedtime, setBedtime] = useState(profile.bedtime);
  const [habitsNotes, setHabitsNotes] = useState(profile.habitsNotes);
  const [savingRoutine, setSavingRoutine] = useState(false);
  const [routineSaved, setRoutineSaved] = useState(false);
  const [routineError, setRoutineError] = useState<string | null>(null);
  const [showMealTimeEditor, setShowMealTimeEditor] = useState(false);

  // Habits / traceable memory state
  const [showAddHabit, setShowAddHabit] = useState(false);
  const [newHabitText, setNewHabitText] = useState('');
  const [newHabitTime, setNewHabitTime] = useState('');
  const [habitBusyId, setHabitBusyId] = useState<string | null>(null);
  const [habitError, setHabitError] = useState<string | null>(null);
  const [editingMemoryId, setEditingMemoryId] = useState<string | null>(null);
  const [editMemoryText, setEditMemoryText] = useState('');
  const [editMemoryTime, setEditMemoryTime] = useState('');

  // Confirmed meals collapsible list
  const [showConfirmedMeals, setShowConfirmedMeals] = useState(false);
  const [deletingMealId, setDeletingMealId] = useState<string | null>(null);

  useEffect(() => {
    setBreakfastTime(profile.breakfastTime);
    setLunchTime(profile.lunchTime);
    setDinnerTime(profile.dinnerTime);
    setBedtime(profile.bedtime);
    setHabitsNotes(profile.habitsNotes);
    setRoutineSaved(false);
    setRoutineError(null);
    setHabitError(null);
    setEditingMemoryId(null);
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
      const resp = await api.updatePreferences(profile.id, {
        breakfastTime,
        lunchTime,
        dinnerTime,
        bedtime,
        habitsNotes,
      });
      if (resp.bundle) {
        onBundleUpdated(resp.bundle);
      } else {
        const fresh = await api.getProfileBundle(profile.id);
        onBundleUpdated(fresh);
      }
      setRoutineSaved(true);
    } catch (err: unknown) {
      setRoutineError(err instanceof Error ? err.message : 'Could not save routine details.');
    } finally {
      setSavingRoutine(false);
    }
  };

  const handleAddHabit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newHabitText.trim()) {
      setHabitError('Please enter a short description of your usual habit.');
      return;
    }
    setHabitBusyId('new');
    setHabitError(null);
    try {
      const resp = await api.addManualMemory(profile.id, {
        summaryText: newHabitText.trim(),
        category: newHabitTime ? 'meal_time' : 'preference',
        time: newHabitTime || undefined,
      });
      onBundleUpdated(resp.bundle);
      setNewHabitText('');
      setNewHabitTime('');
      setShowAddHabit(false);
    } catch (err: unknown) {
      setHabitError(err instanceof Error ? err.message : 'Could not save habit.');
    } finally {
      setHabitBusyId(null);
    }
  };

  const handleConfirmMemory = async (memory: PatientMemory) => {
    setHabitBusyId(memory.id);
    setHabitError(null);
    try {
      const resp = await api.updateMemory(profile.id, memory.id, {
        action: 'confirm',
      });
      onBundleUpdated(resp.bundle);
    } catch (err: unknown) {
      setHabitError(err instanceof Error ? err.message : 'Could not confirm habit.');
    } finally {
      setHabitBusyId(null);
    }
  };

  const handleDismissMemory = async (memory: PatientMemory) => {
    setHabitBusyId(memory.id);
    setHabitError(null);
    try {
      const resp = await api.updateMemory(profile.id, memory.id, {
        action: 'dismiss',
      });
      onBundleUpdated(resp.bundle);
    } catch (err: unknown) {
      setHabitError(err instanceof Error ? err.message : 'Could not dismiss suggestion.');
    } finally {
      setHabitBusyId(null);
    }
  };

  const startEditMemory = (memory: PatientMemory) => {
    const existingTime =
      typeof memory.structuredValue?.time === 'string'
        ? memory.structuredValue.time
        : typeof memory.structuredValue?.typicalTime === 'string'
          ? memory.structuredValue.typicalTime
          : '';
    setEditingMemoryId(memory.id);
    setEditMemoryText(memory.summaryText);
    setEditMemoryTime(existingTime);
    setHabitError(null);
  };

  const handleSaveEditMemory = async (memoryId: string) => {
    if (!editMemoryText.trim()) {
      setHabitError('Habit description cannot be empty.');
      return;
    }
    setHabitBusyId(memoryId);
    setHabitError(null);
    try {
      const resp = await api.updateMemory(profile.id, memoryId, {
        action: 'confirm',
        summaryText: editMemoryText.trim(),
        time: editMemoryTime || undefined,
      });
      onBundleUpdated(resp.bundle);
      setEditingMemoryId(null);
    } catch (err: unknown) {
      setHabitError(err instanceof Error ? err.message : 'Could not update habit.');
    } finally {
      setHabitBusyId(null);
    }
  };

  const handleDeleteMemory = async (memoryId: string) => {
    setHabitBusyId(memoryId);
    setHabitError(null);
    try {
      const resp = await api.deleteMemory(profile.id, memoryId);
      onBundleUpdated(resp.bundle);
    } catch (err: unknown) {
      setHabitError(err instanceof Error ? err.message : 'Could not remove habit.');
    } finally {
      setHabitBusyId(null);
    }
  };

  const handleDeleteConfirmedMeal = async (mealId: string) => {
    setDeletingMealId(mealId);
    setHabitError(null);
    try {
      const resp = await api.deleteConfirmedMeal(profile.id, mealId);
      onBundleUpdated(resp.bundle);
    } catch (err: unknown) {
      setHabitError(err instanceof Error ? err.message : 'Could not remove confirmed meal.');
    } finally {
      setDeletingMealId(null);
    }
  };

  const pendingSuggestions = memories.filter(
    (m) => m.status === 'unconfirmed' && m.sourceType === 'inferred_pattern'
  );
  const activeHabits = memories.filter(
    (m) =>
      m.status !== 'dismissed' &&
      m.status !== 'stale' &&
      !(m.status === 'unconfirmed' && m.sourceType === 'inferred_pattern')
  );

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
            { id: 'conditions', label: 'Conditions', icon: ClipboardPlus },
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
          <section className="space-y-4">
            <h2 className="text-lg font-semibold text-slate-900">Recorded health conditions</h2>

            <ConditionEducationCards
              profile={profile}
              medications={medications}
              notes={bundle.notes}
            />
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
          {/* Compact editable "Your usual habits" summary */}
          <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Your usual habits</h2>
                <p className="mt-1 text-sm text-slate-600 prose-measure">
                  Confirmed routine details help personalize spacing tips and meal ideas. Starter
                  defaults and suggestions are labelled clearly until you confirm them.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowAddHabit((prev) => !prev);
                  setHabitError(null);
                }}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
              >
                {showAddHabit ? (
                  <>
                    <X className="h-4 w-4" aria-hidden="true" />
                    <span>Cancel</span>
                  </>
                ) : (
                  <>
                    <Plus className="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
                    <span>Add habit</span>
                  </>
                )}
              </button>
            </div>

            {habitError && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-[#FEF2F2] px-4 py-3 text-sm text-slate-900"
              >
                {habitError}
              </div>
            )}

            {showAddHabit && (
              <form
                onSubmit={handleAddHabit}
                className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3"
              >
                <div className="grid gap-3 sm:grid-cols-3">
                  <label className="block sm:col-span-2">
                    <span className="block text-xs font-medium text-slate-700">Usual habit</span>
                    <input
                      type="text"
                      required
                      value={newHabitText}
                      onChange={(e) => setNewHabitText(e.target.value)}
                      placeholder="e.g., Morning coffee with milk, or evening oatmeal"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F766E] focus:outline-none"
                    />
                  </label>
                  <label className="block">
                    <span className="block text-xs font-medium text-slate-700">
                      Usual time (optional)
                    </span>
                    <input
                      type="time"
                      value={newHabitTime}
                      onChange={(e) => setNewHabitTime(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono-tabular text-slate-900 focus:border-[#0F766E] focus:outline-none"
                    />
                  </label>
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={habitBusyId === 'new'}
                    className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-medium text-white hover:bg-[#0D5F59] disabled:opacity-60"
                  >
                    {habitBusyId === 'new' && (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    )}
                    <span>Save habit</span>
                  </button>
                </div>
              </form>
            )}

            {/* Pending inferred patterns needing confirmation */}
            {pendingSuggestions.length > 0 && (
              <div className="space-y-2.5">
                <p className="text-xs font-semibold uppercase tracking-wide text-[#0F766E]">
                  Patterns to confirm
                </p>
                {pendingSuggestions.map((memory) => {
                  const busy = habitBusyId === memory.id;
                  return (
                    <div
                      key={memory.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-teal-200 bg-[#0F766E]/[0.04] p-3.5"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-sm font-medium text-slate-900">{memory.summaryText}</p>
                        <p className="text-xs text-slate-600">
                          {getProvenanceLabel(memory.sourceType, memory.status)}
                          {memory.relevantDates.length > 0
                            ? ` · Based on ${memory.relevantDates.length} days`
                            : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleConfirmMemory(memory)}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#0F766E] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0D5F59] disabled:opacity-60"
                        >
                          {busy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>Confirm</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleDismissMemory(memory)}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                        >
                          <span>Not usual</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Active habits list */}
            {activeHabits.length === 0 ? (
              <p className="text-sm text-slate-500">
                No routine habits saved yet. Add a habit or confirm your meal times below.
              </p>
            ) : (
              <ul className="divide-y divide-slate-200 border-t border-slate-200">
                {activeHabits.map((memory) => {
                  const isEditing = editingMemoryId === memory.id;
                  const busy = habitBusyId === memory.id;
                  const provenanceLabel = getProvenanceLabel(memory.sourceType, memory.status);
                  const isStarterDefault =
                    memory.sourceType === 'template_default' && memory.status !== 'confirmed';

                  return (
                    <li key={memory.id} className="py-3.5">
                      {isEditing ? (
                        <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5">
                          <div className="grid gap-3 sm:grid-cols-3">
                            <input
                              type="text"
                              value={editMemoryText}
                              onChange={(e) => setEditMemoryText(e.target.value)}
                              className="sm:col-span-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F766E] focus:outline-none"
                              aria-label="Habit description"
                            />
                            <input
                              type="time"
                              value={editMemoryTime}
                              onChange={(e) => setEditMemoryTime(e.target.value)}
                              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono-tabular text-slate-900 focus:border-[#0F766E] focus:outline-none"
                              aria-label="Usual time"
                            />
                          </div>
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingMemoryId(null)}
                              className="inline-flex min-h-[36px] items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleSaveEditMemory(memory.id)}
                              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#0F766E] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0D5F59] disabled:opacity-60"
                            >
                              {busy && (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              )}
                              <span>Save</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0 space-y-0.5">
                            <p className="text-sm font-medium text-slate-900">
                              {memory.summaryText}
                            </p>
                            <p className="text-xs text-slate-500">
                              <span>{provenanceLabel}</span>
                              {memory.relevantDates.length > 0 && (
                                <span>
                                  {' '}
                                  · Updated{' '}
                                  {memory.relevantDates[memory.relevantDates.length - 1]}
                                </span>
                              )}
                            </p>
                          </div>

                          <div className="flex items-center gap-1.5">
                            {isStarterDefault && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleConfirmMemory(memory)}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-teal-200 bg-teal-50/70 px-2.5 py-1 text-xs font-medium text-[#0F766E] hover:bg-teal-50 disabled:opacity-60"
                              >
                                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Confirm</span>
                              </button>
                            )}
                            {memory.sourceType !== 'pharmacy_record' && (
                              <>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => startEditMemory(memory)}
                                  className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                  aria-label={`Edit ${memory.summaryText}`}
                                >
                                  <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Edit</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleDeleteMemory(memory.id)}
                                  className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-[#DC2626]"
                                  aria-label={`Remove ${memory.summaryText}`}
                                >
                                  {busy ? (
                                    <Loader2
                                      className="h-3.5 w-3.5 animate-spin"
                                      aria-hidden="true"
                                    />
                                  ) : (
                                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  )}
                                  <span>Remove</span>
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Meal times & daily schedule editor */}
          <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Meal times and daily notes
                </h2>
                <p className="mt-0.5 text-xs text-slate-600">
                  Breakfast {formatTime12h(profile.breakfastTime)} · Lunch{' '}
                  {formatTime12h(profile.lunchTime)} · Dinner {formatTime12h(profile.dinnerTime)} ·
                  Bedtime {formatTime12h(profile.bedtime)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowMealTimeEditor((prev) => !prev)}
                aria-expanded={showMealTimeEditor}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <span>{showMealTimeEditor ? 'Hide editor' : 'Edit meal times'}</span>
                {showMealTimeEditor ? (
                  <ChevronUp className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>

            {routineSaved && (
              <div
                role="status"
                className="rounded-lg border border-emerald-200 bg-[#F0FDF4] px-4 py-3 text-sm text-slate-900"
              >
                <div className="flex items-center gap-2 font-medium text-[#15803D]">
                  <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Routine preferences saved and marked as confirmed by you.</span>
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

            {showMealTimeEditor && (
              <form onSubmit={handleSaveRoutine} className="space-y-4 pt-2 border-t border-slate-100">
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
                    {savingRoutine && (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    )}
                    <span>Save routine</span>
                  </button>
                </div>
              </form>
            )}
          </section>

          {/* Compact collapsible Confirmed Meals log */}
          <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Utensils className="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Confirmed meals ({confirmedMeals.length})
                  </h2>
                  <p className="text-xs text-slate-500">
                    Only meals you explicitly marked as eaten are recorded here. Searches and
                    grocery lists do not count as eaten meals.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowConfirmedMeals((prev) => !prev)}
                aria-expanded={showConfirmedMeals}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <span>{showConfirmedMeals ? 'Hide meals' : 'View meals'}</span>
                {showConfirmedMeals ? (
                  <ChevronUp className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>

            {showConfirmedMeals && (
              <div className="border-t border-slate-100 pt-3">
                {confirmedMeals.length === 0 ? (
                  <p className="text-sm text-slate-500">
                    No meals have been marked as eaten yet. After checking a meal photo or making a
                    meal idea, use “Mark as eaten” to record it with the time you ate.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-200">
                    {confirmedMeals.slice(0, 15).map((meal) => (
                      <li
                        key={meal.id}
                        className="flex flex-wrap items-start justify-between gap-3 py-3"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <p className="text-sm font-medium text-slate-900">{meal.mealLabel}</p>
                          <p className="text-xs text-slate-600">
                            Eaten {meal.eatenDate} at {formatTime12h(meal.eatenTime)} ·{' '}
                            {meal.confirmedIngredients.join(', ')}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={deletingMealId === meal.id}
                          onClick={() => handleDeleteConfirmedMeal(meal.id)}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-[#DC2626] disabled:opacity-50"
                          aria-label={`Remove ${meal.mealLabel}`}
                        >
                          {deletingMealId === meal.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>Remove</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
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
