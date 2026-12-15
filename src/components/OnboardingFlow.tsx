import { ArrowLeft, Building2, Check, ChevronRight, Loader2, ShieldCheck } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { ProfileBundle } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { formatTime12h } from '../lib/dateTime.ts';

interface OnboardingFlowProps {
  onCancel: () => void;
  onComplete: (bundle: ProfileBundle) => void;
}

export function OnboardingFlow({ onCancel, onComplete }: OnboardingFlowProps) {
  // Stable key for this onboarding attempt so retries return the exact same workspace
  const idempotencyKey = useMemo(() => {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `onboard_${crypto.randomUUID()}`;
    }
    return `onboard_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }, []);

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [bundle, setBundle] = useState<ProfileBundle | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [poolExhausted, setPoolExhausted] = useState(false);

  // Optional step 3 fields (kept separate from imported pharmacy records)
  const [breakfastTime, setBreakfastTime] = useState('08:00');
  const [lunchTime, setLunchTime] = useState('12:00');
  const [dinnerTime, setDinnerTime] = useState('18:00');
  const [bedtime, setBedtime] = useState('21:30');
  const [habitsNotes, setHabitsNotes] = useState('');

  const handleConnectPharmacy = async () => {
    if (bundle) {
      setStep(2);
      return;
    }
    setConnecting(true);
    setError(null);
    setPoolExhausted(false);
    try {
      const assigned = await api.connectPharmacy(idempotencyKey);
      setBundle(assigned);
      setBreakfastTime(assigned.profile.breakfastTime);
      setLunchTime(assigned.profile.lunchTime);
      setDinnerTime(assigned.profile.dinnerTime);
      setBedtime(assigned.profile.bedtime);
      setHabitsNotes(assigned.profile.habitsNotes);
      setStep(2);
    } catch (err: unknown) {
      const e = err as Error & { status?: number; code?: string };
      if (e.code === 'POOL_EXHAUSTED' || e.status === 409) {
        setPoolExhausted(true);
        setError('No new demo profiles are available right now.');
      } else {
        setError(e.message || 'Could not load pharmacy records. Please try again.');
      }
    } finally {
      setConnecting(false);
    }
  };

  const handleSaveAndOpen = async () => {
    if (!bundle) return;
    setSavingPrefs(true);
    setError(null);
    try {
      await api.updatePreferences(bundle.profile.id, {
        breakfastTime,
        lunchTime,
        dinnerTime,
        bedtime,
        habitsNotes,
      });
      const fresh = await api.getProfileBundle(bundle.profile.id);
      onComplete(fresh);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not save daily habits.');
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleSkipForNow = () => {
    if (!bundle) return;
    onComplete(bundle);
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC]">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-6 px-6 py-4">
          <div className="flex items-center gap-2.5 whitespace-nowrap">
            <ShieldCheck className="h-5 w-5 text-[#0F766E]" aria-hidden="true" />
            <span className="font-semibold tracking-tight text-lg text-slate-900">
              MedClarity
            </span>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex min-h-[40px] items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to profiles</span>
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-6 py-10">
        <div className="mb-8 flex items-center gap-3 text-sm text-slate-600">
          <span className={step === 1 ? 'font-semibold text-slate-900' : ''}>
            1. Connect pharmacy
          </span>
          <ChevronRight className="h-4 w-4 text-slate-400" aria-hidden="true" />
          <span className={step === 2 ? 'font-semibold text-slate-900' : ''}>
            2. Review medicines
          </span>
          <ChevronRight className="h-4 w-4 text-slate-400" aria-hidden="true" />
          <span className={step === 3 ? 'font-semibold text-slate-900' : ''}>
            3. Daily habits
          </span>
        </div>

        {step === 1 && (
          <section className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
            <h1 className="text-2xl font-semibold text-slate-900">
              Connect your pharmacy record
            </h1>
            <p className="mt-2 text-base text-slate-600 prose-measure">
              Load your medicine list and pharmacy schedule into a new patient workspace.
            </p>

            {poolExhausted ? (
              <div className="mt-6 rounded-lg border border-amber-200 bg-[#FFFBEB] p-5">
                <p className="text-base font-medium text-slate-900">
                  No new demo profiles are available right now.
                </p>
                <p className="mt-1 text-sm text-slate-600">
                  You can open any saved patient profile from the profiles screen.
                </p>
                <button
                  type="button"
                  onClick={onCancel}
                  className="mt-4 inline-flex min-h-[44px] items-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                >
                  Back to profiles
                </button>
              </div>
            ) : (
              <div className="mt-6 flex flex-col items-start gap-4 sm:flex-row sm:items-center">
                <button
                  type="button"
                  onClick={handleConnectPharmacy}
                  disabled={connecting}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#0F766E] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#0D5F59] disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  {connecting ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Building2 className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>{connecting ? 'Connecting…' : 'Connect my pharmacy'}</span>
                </button>
                <p className="text-sm text-slate-600 prose-measure">
                  Demo only: this loads fictional pharmacy records. No real pharmacy connection is
                  made.
                </p>
              </div>
            )}

            {error && !poolExhausted && (
              <p role="alert" className="mt-4 text-sm text-[#DC2626]">
                {error}
              </p>
            )}
          </section>
        )}

        {step === 2 && bundle && (
          <section className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
            <h1 className="text-2xl font-semibold text-slate-900">
              Review your pharmacy medicines
            </h1>
            <p className="mt-2 text-base text-slate-600 prose-measure">
              Here is the schedule imported for {bundle.profile.name} from{' '}
              {bundle.profile.pharmacyName}.
            </p>

            {bundle.profile.conditionSummary && (
              <p className="mt-3 text-sm text-slate-700 prose-measure">
                <span className="font-semibold text-slate-900">Recorded conditions:</span>{' '}
                {bundle.profile.conditionSummary}
              </p>
            )}

            <ul className="mt-6 divide-y divide-slate-200 border-t border-b border-slate-200">
              {bundle.medications.map((med) => (
                <li key={med.id} className="py-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div className="flex items-baseline gap-2">
                      <span className="text-base font-semibold text-slate-900">{med.name}</span>
                      {med.strength && (
                        <span className="font-mono-tabular text-sm text-slate-600">
                          {med.strength}
                        </span>
                      )}
                    </div>
                    <span className="font-mono-tabular text-sm text-slate-700">
                      {med.scheduledTimes.length > 0
                        ? med.scheduledTimes.map((t) => formatTime12h(t)).join(', ')
                        : 'Time not listed'}
                    </span>
                  </div>
                  {med.recordedPurpose && (
                    <p className="mt-1 text-sm text-slate-700">{med.recordedPurpose}</p>
                  )}
                  <p className="mt-1 text-sm text-slate-600">{med.directions}</p>
                </li>
              ))}
            </ul>

            <div className="mt-6 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setStep(3)}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#0F766E] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#0D5F59] whitespace-nowrap"
              >
                <span>Continue</span>
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </section>
        )}

        {step === 3 && bundle && (
          <section className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
            <h1 className="text-2xl font-semibold text-slate-900">
              Meal times and daily habits
            </h1>
            <p className="mt-2 text-base text-slate-600 prose-measure">
              Optional details saved separately from your pharmacy record.
            </p>

            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="block text-sm font-medium text-slate-700">Breakfast time</span>
                <input
                  type="time"
                  value={breakfastTime}
                  onChange={(e) => setBreakfastTime(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F766E] focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="block text-sm font-medium text-slate-700">Lunch time</span>
                <input
                  type="time"
                  value={lunchTime}
                  onChange={(e) => setLunchTime(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F766E] focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="block text-sm font-medium text-slate-700">Dinner time</span>
                <input
                  type="time"
                  value={dinnerTime}
                  onChange={(e) => setDinnerTime(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F766E] focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="block text-sm font-medium text-slate-700">Bedtime</span>
                <input
                  type="time"
                  value={bedtime}
                  onChange={(e) => setBedtime(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F766E] focus:outline-none"
                />
              </label>
            </div>

            <label className="mt-4 block">
              <span className="block text-sm font-medium text-slate-700">
                Daily foods or drinks (optional)
              </span>
              <span className="block text-xs text-slate-500">
                For example: morning coffee, grapefruit, dairy, or herbal tea.
              </span>
              <textarea
                rows={3}
                value={habitsNotes}
                onChange={(e) => setHabitsNotes(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F766E] focus:outline-none"
              />
            </label>

            {error && (
              <p role="alert" className="mt-3 text-sm text-[#DC2626]">
                {error}
              </p>
            )}

            <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>Back</span>
              </button>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleSkipForNow}
                  className="inline-flex min-h-[44px] items-center rounded-lg px-4 py-2 text-sm font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                >
                  Skip for now
                </button>
                <button
                  type="button"
                  onClick={handleSaveAndOpen}
                  disabled={savingPrefs}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#0F766E] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#0D5F59] disabled:opacity-60 whitespace-nowrap"
                >
                  {savingPrefs ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Check className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>Save and open</span>
                </button>
              </div>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
