import { Calendar, FileText, MessageSquare, Phone } from 'lucide-react';
import type {
  AgentFollowUp,
  ConsultationNote,
  PatientProfile,
  PharmacistMessage,
  PharmacyAppointment,
  ProfileBundle,
} from '../../shared/types.ts';
import { HorizontalTabs } from './HorizontalTabs.tsx';
import { PharmacistFollowUpSection } from './PharmacistFollowUpSection.tsx';
import { RecordsVisitsView } from './RecordsVisitsView.tsx';

export type PharmacySubTab = 'notes' | 'questions' | 'call' | 'appointments';

interface MyPharmacyViewProps {
  profile: PatientProfile;
  notes: ConsultationNote[];
  messages: PharmacistMessage[];
  appointments: PharmacyAppointment[];
  followUps: AgentFollowUp[];
  activeTab: PharmacySubTab;
  onTabChange: (tab: PharmacySubTab) => void;
  prefillQuestion: {
    subject: string;
    body: string;
    attachedSummary: string | null;
  } | null;
  onClearPrefill: () => void;
  onBundleUpdated: (bundle: ProfileBundle) => void;
}

export function MyPharmacyView({
  profile,
  notes,
  messages,
  appointments,
  followUps,
  activeTab,
  onTabChange,
  prefillQuestion,
  onClearPrefill,
  onBundleUpdated,
}: MyPharmacyViewProps) {
  const contactPanel: 'message' | 'call' | 'book' =
    activeTab === 'call' ? 'call' : activeTab === 'appointments' ? 'book' : 'message';

  return (
    <div className="space-y-6">
      <div className="no-print space-y-5">
        <h1 className="text-2xl font-semibold text-slate-900 sm:text-3xl">My Pharmacy</h1>

        <HorizontalTabs<PharmacySubTab>
          idPrefix="my-pharmacy"
          ariaLabel="My Pharmacy sections"
          activeId={activeTab}
          items={[
            { id: 'notes', label: 'Pharmacist Notes', icon: FileText },
            { id: 'questions', label: 'Questions', icon: MessageSquare },
            { id: 'call', label: 'Call Pharmacy', icon: Phone },
            { id: 'appointments', label: 'Appointments', icon: Calendar },
          ]}
          onChange={onTabChange}
        />
      </div>

      {activeTab === 'notes' ? (
        <div
          id="my-pharmacy-panel-notes"
          role="tabpanel"
          aria-labelledby="my-pharmacy-tab-notes"
        >
          <RecordsVisitsView profile={profile} notes={notes} embedded />
        </div>
      ) : (
        <div
          id={`my-pharmacy-panel-${activeTab}`}
          role="tabpanel"
          aria-labelledby={`my-pharmacy-tab-${activeTab}`}
        >
          <PharmacistFollowUpSection
            profile={profile}
            messages={messages}
            appointments={appointments}
            followUps={followUps}
            prefillQuestion={prefillQuestion}
            onClearPrefill={onClearPrefill}
            onBundleUpdated={onBundleUpdated}
            embedded
            controlledPanel={contactPanel}
            onControlledPanelChange={(panel) => {
              if (panel === 'message') onTabChange('questions');
              else if (panel === 'call') onTabChange('call');
              else onTabChange('appointments');
            }}
          />
        </div>
      )}
    </div>
  );
}
