import { AlertTriangle, Phone, X } from 'lucide-react';
import type { Medication, PatientProfile } from '../../shared/types.ts';

interface UrgentHelpModalProps {
  open: boolean;
  onClose: () => void;
  profile: PatientProfile | null;
  medications: Medication[];
}

export function UrgentHelpModal({
  open,
  onClose,
  profile,
  medications,
}: UrgentHelpModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="urgent-help-title"
    >
      <div className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-2.5 text-[#DC2626]">
            <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
            <h2 id="urgent-help-title" className="text-xl font-semibold text-slate-900">
              Get urgent help
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-[#0F766E]"
            aria-label="Close urgent help"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 rounded-lg border border-red-200 bg-[#FEF2F2] p-4">
          <p className="text-base font-semibold text-slate-900">
            Call 911 or your local emergency number right away if you have:
          </p>
          <ul className="mt-2.5 space-y-1.5 text-sm text-slate-800 list-disc pl-5">
            <li>Trouble breathing, wheezing, or swelling of the face, lips, tongue, or throat</li>
            <li>Chest pain, sudden severe weakness, fainting, or confusion</li>
            <li>Heavy or unusual bleeding, coughing up blood, or black tarry stools</li>
            <li>Severe allergic skin rash, hives spreading quickly, or sudden severe dizziness</li>
          </ul>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Phone className="h-4 w-4 text-[#DC2626]" aria-hidden="true" />
              <span>Emergency services</span>
            </div>
            <p className="mt-1 font-mono-tabular text-lg font-semibold text-slate-900">911</p>
            <p className="mt-0.5 text-xs text-slate-600">
              Available 24/7 for life-threatening symptoms.
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Phone className="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
              <span>US Poison Control</span>
            </div>
            <p className="mt-1 font-mono-tabular text-lg font-semibold text-slate-900">
              1-800-222-1222
            </p>
            <p className="mt-0.5 text-xs text-slate-600">
              Free, confidential help for accidental double doses or mix-ups.
            </p>
          </div>
        </div>

        {profile && (
          <div className="mt-5 border-t border-slate-200 pt-4">
            <h3 className="text-sm font-semibold text-slate-900">
              Saved medicines for {profile.name}
            </h3>
            <p className="mt-0.5 text-xs text-slate-600">
              Share this list if you speak with emergency staff or poison control.
            </p>
            <ul className="mt-3 divide-y divide-slate-200 border-t border-b border-slate-200">
              {medications.map((m) => (
                <li key={m.id} className="flex items-baseline justify-between gap-3 py-2 text-sm">
                  <span className="font-medium text-slate-900">{m.name}</span>
                  <span className="font-mono-tabular text-xs text-slate-600">
                    {m.strength || 'Strength not listed'}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="mt-6 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-slate-800 whitespace-nowrap"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
