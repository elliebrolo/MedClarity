import { ArrowRight, Plus, ShieldCheck } from 'lucide-react';
import type { PatientProfile } from '../../shared/types.ts';

interface ProfileSelectionViewProps {
  profiles: PatientProfile[];
  loading: boolean;
  error: string | null;
  onSelectProfile: (profileId: string) => void;
  onStartOnboarding: () => void;
}

export function ProfileSelectionView({
  profiles,
  loading,
  error,
  onSelectProfile,
  onStartOnboarding,
}: ProfileSelectionViewProps) {
  return (
    <div className="min-h-screen bg-[#F8FAFC]">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-8 px-6 py-4">
          <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <ShieldCheck className="h-5 w-5 text-[#0F766E]" aria-hidden="true" />
            <span className="font-semibold tracking-tight text-lg text-slate-900">
              MedClarity
            </span>
          </div>
          <button
            type="button"
            onClick={onStartOnboarding}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-medium text-white hover:bg-[#0D5F59] whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Add new profile</span>
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-6 py-10 sm:py-14">
        <div className="max-w-2xl">
          <h1 className="text-3xl font-semibold text-slate-900 sm:text-4xl">
            Choose a patient profile
          </h1>
          <p className="mt-2 text-base text-slate-600 prose-measure">
            Pick a saved profile to check foods and medicines, or add a new patient profile.
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="mt-6 rounded-lg border border-red-200 bg-[#FEF2F2] px-4 py-3 text-sm text-slate-900"
          >
            {error}
          </div>
        )}

        {loading ? (
          <div className="mt-8 grid gap-4 sm:grid-cols-2">
            {[1, 2].map((i) => (
              <div
                key={i}
                className="h-36 animate-pulse rounded-xl border border-slate-200 bg-white p-6"
              />
            ))}
          </div>
        ) : (
          <div className="mt-8 grid gap-4 sm:grid-cols-2">
            {profiles.map((profile) => {
              const medCount = profile.medicationCount ?? 0;
              return (
                <button
                  key={profile.id}
                  type="button"
                  onClick={() => onSelectProfile(profile.id)}
                  className="group flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6 text-left hover:border-[#0F766E] focus-visible:outline-2 focus-visible:outline-[#0F766E]"
                >
                  <div>
                    <div className="flex items-baseline justify-between gap-3">
                      <h2 className="text-lg font-semibold text-slate-900 group-hover:text-[#0F766E]">
                        {profile.name}
                      </h2>
                      <ArrowRight
                        className="h-4 w-4 shrink-0 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-[#0F766E]"
                        aria-hidden="true"
                      />
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-slate-600">
                      {profile.age !== null && (
                        <>
                          <span className="tabular-nums">Age {profile.age}</span>
                          <span aria-hidden="true">·</span>
                        </>
                      )}
                      <span className="tabular-nums">
                        {medCount} {medCount === 1 ? 'medicine' : 'medicines'}
                      </span>
                      {profile.isDefaultDemo && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-slate-700">Demo</span>
                        </>
                      )}
                    </div>

                    {profile.conditionSummary ? (
                      <p className="mt-3 text-sm text-slate-700 leading-relaxed">
                        <span className="font-medium text-slate-900">Conditions:</span>{' '}
                        {profile.conditionSummary}
                      </p>
                    ) : null}
                  </div>
                </button>
              );
            })}

            <button
              type="button"
              onClick={onStartOnboarding}
              className="flex flex-col items-start justify-center rounded-xl border border-dashed border-slate-300 bg-white/70 p-6 text-left hover:border-[#0F766E] hover:bg-white focus-visible:outline-2 focus-visible:outline-[#0F766E]"
            >
              <div className="flex items-center gap-2 text-base font-semibold text-[#0F766E]">
                <Plus className="h-5 w-5" aria-hidden="true" />
                <span>Add new profile</span>
              </div>
              <p className="mt-2 text-sm text-slate-600">
                Connect a pharmacy record to create a separate patient workspace.
              </p>
            </button>
          </div>
        )}
      </main>
    </div>
  );
}
