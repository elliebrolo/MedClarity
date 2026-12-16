import {
  Activity,
  Bone,
  Brain,
  ChevronDown,
  ChevronUp,
  Droplet,
  Droplets,
  ExternalLink,
  Flame,
  Gauge,
  Heart,
  HeartPulse,
  Stethoscope,
  Sun,
  Wind,
  type LucideIcon,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { buildConditionEducationCards } from '../../shared/conditionEducation.ts';
import type { ConsultationNote, Medication, PatientProfile } from '../../shared/types.ts';

interface ConditionEducationCardsProps {
  profile: PatientProfile;
  medications: Medication[];
  notes: ConsultationNote[];
  compact?: boolean;
}

function getConditionIcon(conditionName: string): LucideIcon {
  const name = conditionName.toLowerCase();
  if (/hypothyroid|thyroid/.test(name)) return Gauge;
  if (/diabet|glucose|blood sugar/.test(name)) return Droplets;
  if (/blood pressure|hypertension/.test(name)) return HeartPulse;
  if (/atrial fibrillation|a-?fib|arrhythmia/.test(name)) return Activity;
  if (/coronary|heart/.test(name)) return Heart;
  if (/cholesterol|triglyceride|lipid|anemia|iron/.test(name)) return Droplet;
  if (/bone|osteopenia|osteoporosis|arthritis|joint/.test(name)) return Bone;
  if (/gerd|reflux|heartburn|gout/.test(name)) return Flame;
  if (/asthma|copd|lung|breathing/.test(name)) return Wind;
  if (/anxiety|depression|mood|nerve|neuropath|migraine/.test(name)) return Brain;
  if (/vitamin/.test(name)) return Sun;
  return Stethoscope;
}

/**
 * Simple sourced condition education cards with a condition-associated icon
 * on the left-hand side and expandable "Learn more" common questions.
 */
export function ConditionEducationCards({
  profile,
  medications,
  notes,
  compact = false,
}: ConditionEducationCardsProps) {
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});

  const cards = useMemo(
    () =>
      buildConditionEducationCards({
        diagnoses: profile.diagnoses,
        diagnosisSourceLabel: profile.pharmacyName
          ? `Recorded by ${profile.pharmacyName}`
          : undefined,
        medications,
        notes,
      }),
    [profile.diagnoses, profile.pharmacyName, medications, notes]
  );

  if (cards.length === 0) {
    return (
      <p className="text-sm text-slate-500">
        No health conditions are recorded in your pharmacy profile.
      </p>
    );
  }

  const toggleLearnMore = (key: string) => {
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className={`grid gap-4 ${compact ? 'sm:grid-cols-2' : 'md:grid-cols-2'}`}>
      {cards.map((card) => {
        const isOpen = Boolean(expandedKeys[card.conditionName]);
        const ConditionIcon = getConditionIcon(card.conditionName);
        return (
          <article
            key={card.conditionName}
            className="flex items-start gap-4 rounded-xl border border-slate-200 bg-white p-5"
          >
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#0F766E]/10 text-[#0F766E]"
              aria-hidden="true"
            >
              <ConditionIcon className="h-5 w-5" />
            </div>

            <div className="flex min-w-0 flex-1 flex-col justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {card.conditionName}
                </h3>
                <p className="mt-1.5 text-sm text-slate-700 leading-relaxed prose-measure">
                  {card.briefExplanation}
                </p>
                <a
                  href={card.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-[#0F766E] hover:underline"
                >
                  <span>Source: {card.sourceLabel}</span>
                  <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                </a>
              </div>

              {card.learnMoreQas.length > 0 && (
                <div className="mt-4 border-t border-slate-100 pt-3">
                  <button
                    type="button"
                    onClick={() => toggleLearnMore(card.conditionName)}
                    aria-expanded={isOpen}
                    className="inline-flex min-h-[34px] items-center gap-1.5 text-sm font-medium text-[#0F766E] hover:underline"
                  >
                    <span>{isOpen ? 'Hide common questions' : 'Learn more'}</span>
                    {isOpen ? (
                      <ChevronUp className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>

                  {isOpen && (
                    <div className="mt-3 space-y-3">
                      {card.learnMoreQas.map((qa, idx) => (
                        <div
                          key={idx}
                          className="rounded-lg border border-slate-200 bg-slate-50/80 p-3 text-sm"
                        >
                          <p className="font-medium text-slate-900">{qa.question}</p>
                          <p className="mt-1 text-xs text-slate-700 leading-relaxed">
                            {qa.answer}
                          </p>
                          <a
                            href={qa.sourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-[#0F766E] hover:underline"
                          >
                            <span>{qa.sourceLabel}</span>
                            <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                          </a>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}
