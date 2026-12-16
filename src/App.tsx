import {
  AlertTriangle,
  Building2,
  CalendarDays,
  HeartPulse,
  Home,
  Menu,
  Search,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  InteractionAnalysisResult,
  PatientProfile,
  ProfileBundle,
  ScheduleSlot,
} from '../shared/types.ts';
import { CheckerView } from './components/CheckerView.tsx';
import { DailyScheduleView } from './components/DailyScheduleView.tsx';
import { DashboardView, type DashboardTargetTab } from './components/DashboardView.tsx';
import { MyHealthView, type HealthSubTab } from './components/MyHealthView.tsx';
import { MyPharmacyView, type PharmacySubTab } from './components/MyPharmacyView.tsx';
import { OnboardingFlow } from './components/OnboardingFlow.tsx';
import { ProfileSelectionView } from './components/ProfileSelectionView.tsx';
import { ReminderToast, type ActiveReminderPopup } from './components/ReminderToast.tsx';
import { UrgentHelpModal } from './components/UrgentHelpModal.tsx';
import { api } from './lib/api.ts';
import {
  getLocalIsoTimestamp,
  getLocalTimeHHMM,
  getLocalTodayDate,
} from './lib/dateTime.ts';
import { playReminderChimeOnce } from './lib/sound.ts';

type WorkspaceTab = 'home' | 'checker' | 'health' | 'schedule' | 'pharmacy';

const NAV_ITEMS: Array<{ id: WorkspaceTab; label: string; Icon: typeof Search }> = [
  { id: 'home', label: 'Home', Icon: Home },
  { id: 'checker', label: 'Interaction Check', Icon: Search },
  { id: 'health', label: 'My Health', Icon: HeartPulse },
  { id: 'schedule', label: 'Daily Schedule', Icon: CalendarDays },
  { id: 'pharmacy', label: 'My Pharmacy', Icon: Building2 },
];

export default function App() {
  const [mode, setMode] = useState<'select' | 'onboarding' | 'workspace'>('select');
  const [profiles, setProfiles] = useState<PatientProfile[]>([]);
  const [loadingProfiles, setLoadingProfiles] = useState(true);
  const [profilesError, setProfilesError] = useState<string | null>(null);

  // Active patient workspace state
  const [bundle, setBundle] = useState<ProfileBundle | null>(null);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('home');
  const [healthTab, setHealthTab] = useState<HealthSubTab>('medicines');
  const [pharmacyTab, setPharmacyTab] = useState<PharmacySubTab>('notes');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [urgentHelpOpen, setUrgentHelpOpen] = useState(false);
  const [switchingError, setSwitchingError] = useState<string | null>(null);
  const [togglingAiMode, setTogglingAiMode] = useState(false);

  // Ephemeral checker state (always cleared when switching patients)
  const [checkerQuery, setCheckerQuery] = useState('');
  const [checkerItems, setCheckerItems] = useState<string[]>([]);
  const [checkerResult, setCheckerResult] = useState<InteractionAnalysisResult | null>(null);

  // Cross-view prefill for "Send a question to your pharmacist"
  const [pharmacistPrefill, setPharmacistPrefill] = useState<{
    subject: string;
    body: string;
    attachedSummary: string | null;
  } | null>(null);

  // In-app reminder popup & 15-second live scheduler state
  const [activeReminder, setActiveReminder] = useState<ActiveReminderPopup | null>(null);
  const [reminderActionBusy, setReminderActionBusy] = useState(false);
  const firedSlotsRef = useRef<Set<string>>(new Set());
  const snoozedSlotsRef = useRef<
    Map<string, { fireAtMs: number; slot: ScheduleSlot; snoozeCount: number; dateStr: string }>
  >(new Map());

  const loadProfiles = useCallback(async () => {
    setLoadingProfiles(true);
    setProfilesError(null);
    try {
      const data = await api.listProfiles();
      setProfiles(data.profiles);
    } catch (err: unknown) {
      setProfilesError(
        err instanceof Error ? err.message : 'Could not load patient profiles.'
      );
    } finally {
      setLoadingProfiles(false);
    }
  }, []);

  useEffect(() => {
    loadProfiles();
  }, [loadProfiles]);

  const openProfile = async (profileId: string) => {
    setProfilesError(null);
    try {
      const loaded = await api.getProfileBundle(profileId);
      setBundle(loaded);
      setCheckerQuery('');
      setCheckerItems([]);
      setCheckerResult(null);
      setActiveReminder(null);
      firedSlotsRef.current.clear();
      snoozedSlotsRef.current.clear();
      setActiveTab('home');
      setHealthTab('medicines');
      setPharmacyTab('notes');
      setMode('workspace');
    } catch (err: unknown) {
      setProfilesError(
        err instanceof Error ? err.message : 'Could not open patient profile.'
      );
    }
  };

  const refreshActiveBundle = useCallback(async () => {
    if (!bundle) return;
    const fresh = await api.getProfileBundle(bundle.profile.id);
    setBundle(fresh);
  }, [bundle]);

  const handleToggleAiMode = async () => {
    if (!bundle || togglingAiMode) return;
    const nextMode = bundle.aiMode === 'demo' ? 'live' : 'demo';
    setTogglingAiMode(true);
    setSwitchingError(null);
    try {
      await api.setAiMode(nextMode);
      const fresh = await api.getProfileBundle(bundle.profile.id);
      setBundle(fresh);
    } catch {
      setSwitchingError('Could not switch execution mode right now. Please try again.');
    } finally {
      setTogglingAiMode(false);
    }
  };

  const handleSwitchPatient = async () => {
    setSwitchingError(null);
    try {
      // Verify server connectivity / refresh profile list before switching away
      const data = await api.listProfiles();
      setProfiles(data.profiles);
      // Clear ephemeral checker state and stop active reminders for previous patient
      setCheckerQuery('');
      setCheckerItems([]);
      setCheckerResult(null);
      setActiveReminder(null);
      setPharmacistPrefill(null);
      firedSlotsRef.current.clear();
      snoozedSlotsRef.current.clear();
      setMobileMenuOpen(false);
      setBundle(null);
      setMode('select');
    } catch {
      setSwitchingError(
        'Could not sync your workspace right now. Please stay on this screen and try switching again in a moment.'
      );
    }
  };

  // Active 15-second in-app reminder scheduler (while MedClarity stays open in this tab)
  useEffect(() => {
    if (mode !== 'workspace' || !bundle) return;

    const checkDueDoses = () => {
      const now = new Date();
      const todayStr = getLocalTodayDate(now);
      const currentHHMM = getLocalTimeHHMM(now);
      const nowMs = now.getTime();

      // 1. Check any snoozed reminder that has reached its snoozeUntil time
      for (const [key, item] of snoozedSlotsRef.current.entries()) {
        if (nowMs >= item.fireAtMs) {
          snoozedSlotsRef.current.delete(key);
          playReminderChimeOnce();
          setActiveReminder({
            id: `live_snooze_${key}_${nowMs}`,
            isPreview: false,
            slot: item.slot,
            scheduledDate: item.dateStr,
            snoozeCount: item.snoozeCount,
          });
          return;
        }
      }

      // 2. Check enabled pharmacy schedule slots matching current HH:MM (at most once per slot per day)
      for (const slot of bundle.schedule) {
        if (!slot.reminderEnabled || !slot.scheduledTime) continue;
        if (slot.scheduledTime !== currentHHMM) continue;

        const dailyKey = `${bundle.profile.id}|${slot.slotKey}|${todayStr}`;
        if (firedSlotsRef.current.has(dailyKey)) continue;

        // Also skip if today's dose already has a confirmed status or reminder event
        const alreadyLogged = bundle.doseLogs.some(
          (d) =>
            d.medicationId === slot.medicationId &&
            d.scheduledDate === todayStr &&
            d.scheduledTime === slot.scheduledTime &&
            d.status !== 'not_recorded'
        );
        if (alreadyLogged) {
          firedSlotsRef.current.add(dailyKey);
          continue;
        }

        firedSlotsRef.current.add(dailyKey);
        playReminderChimeOnce();
        setActiveReminder({
          id: `live_${dailyKey}`,
          isPreview: false,
          slot,
          scheduledDate: todayStr,
          snoozeCount: 0,
        });
        return;
      }
    };

    const interval = window.setInterval(checkDueDoses, 15_000);
    return () => window.clearInterval(interval);
  }, [mode, bundle]);

  const handleShowPreviewReminder = (slot: ScheduleSlot) => {
    setActiveReminder({
      id: `preview_${Date.now()}`,
      isPreview: true,
      slot,
      scheduledDate: getLocalTodayDate(),
      snoozeCount: 0,
    });
  };

  const handleReminderMarkTaken = async (reminder: ActiveReminderPopup) => {
    if (reminder.isPreview || !bundle) {
      setActiveReminder(null);
      return;
    }
    setReminderActionBusy(true);
    try {
      const now = new Date();
      const resp = await api.recordReminderEvent(bundle.profile.id, {
        clientEventKey: `${reminder.id}:marked_taken`,
        medicationId: reminder.slot.medicationId,
        scheduledDate: reminder.scheduledDate,
        scheduledTime: reminder.slot.scheduledTime,
        eventType: 'marked_taken',
        occurredAt: getLocalIsoTimestamp(now),
        takenAt: getLocalTimeHHMM(now),
        clientToday: getLocalTodayDate(now),
      });
      setBundle(resp.bundle);
      setActiveReminder(null);
    } finally {
      setReminderActionBusy(false);
    }
  };

  const handleReminderSnooze = async (reminder: ActiveReminderPopup) => {
    if (reminder.isPreview || !bundle) {
      setActiveReminder(null);
      return;
    }
    setReminderActionBusy(true);
    try {
      const now = new Date();
      const snoozeUntilDate = new Date(now.getTime() + 15 * 60_000);
      const nextCount = reminder.snoozeCount + 1;
      const resp = await api.recordReminderEvent(bundle.profile.id, {
        clientEventKey: `${reminder.id}:snoozed:${nextCount}`,
        medicationId: reminder.slot.medicationId,
        scheduledDate: reminder.scheduledDate,
        scheduledTime: reminder.slot.scheduledTime,
        eventType: 'snoozed',
        occurredAt: getLocalIsoTimestamp(now),
        snoozeUntil: getLocalIsoTimestamp(snoozeUntilDate),
        clientToday: getLocalTodayDate(now),
      });
      setBundle(resp.bundle);
      snoozedSlotsRef.current.set(reminder.slot.slotKey, {
        fireAtMs: snoozeUntilDate.getTime(),
        slot: reminder.slot,
        snoozeCount: nextCount,
        dateStr: reminder.scheduledDate,
      });
      setActiveReminder(null);
    } finally {
      setReminderActionBusy(false);
    }
  };

  const handleReminderDismiss = async (reminder: ActiveReminderPopup) => {
    if (reminder.isPreview || !bundle) {
      setActiveReminder(null);
      return;
    }
    setReminderActionBusy(true);
    try {
      const now = new Date();
      const resp = await api.recordReminderEvent(bundle.profile.id, {
        clientEventKey: `${reminder.id}:dismissed`,
        medicationId: reminder.slot.medicationId,
        scheduledDate: reminder.scheduledDate,
        scheduledTime: reminder.slot.scheduledTime,
        eventType: 'dismissed',
        occurredAt: getLocalIsoTimestamp(now),
        clientToday: getLocalTodayDate(now),
      });
      setBundle(resp.bundle);
      setActiveReminder(null);
    } finally {
      setReminderActionBusy(false);
    }
  };

  const openPharmacistQuestion = (
    subject: string,
    body: string,
    attachedSummary: string | null = null
  ) => {
    setPharmacistPrefill({ subject, body, attachedSummary });
    setPharmacyTab('questions');
    setActiveTab('pharmacy');
  };

  const handleDashboardNavigate = (target: DashboardTargetTab) => {
    if (target === 'checker') {
      setActiveTab('checker');
    } else if (target === 'schedule') {
      setActiveTab('schedule');
    } else if (target === 'health:medicines') {
      setHealthTab('medicines');
      setActiveTab('health');
    } else if (target === 'health:conditions') {
      setHealthTab('conditions');
      setActiveTab('health');
    } else if (target === 'health:routine') {
      setHealthTab('routine');
      setActiveTab('health');
    } else if (target === 'health:diary') {
      setHealthTab('diary');
      setActiveTab('health');
    } else if (target === 'pharmacy:notes') {
      setPharmacyTab('notes');
      setActiveTab('pharmacy');
    } else if (target === 'pharmacy:questions') {
      setPharmacyTab('questions');
      setActiveTab('pharmacy');
    }
  };

  if (mode === 'select') {
    return (
      <ProfileSelectionView
        profiles={profiles}
        loading={loadingProfiles}
        error={profilesError}
        onSelectProfile={openProfile}
        onStartOnboarding={() => setMode('onboarding')}
      />
    );
  }

  if (mode === 'onboarding') {
    return (
      <OnboardingFlow
        onCancel={() => {
          loadProfiles();
          setMode('select');
        }}
        onComplete={(assignedBundle) => {
          setBundle(assignedBundle);
          setCheckerQuery('');
          setCheckerItems([]);
          setCheckerResult(null);
          setActiveTab('home');
          setHealthTab('medicines');
          setPharmacyTab('notes');
          setMode('workspace');
          loadProfiles();
        }}
      />
    );
  }

  if (!bundle) return null;

  return (
    <div className="min-h-screen bg-[#F8FAFC] lg:flex">
      {/* Desktop Left Sidebar (256px) */}
      <aside className="no-print hidden w-64 shrink-0 flex-col justify-between border-r border-slate-200 bg-white lg:flex">
        <div>
          <div className="flex h-16 items-center gap-2.5 border-b border-slate-200 px-6">
            <ShieldCheck className="h-5 w-5 text-[#0F766E]" aria-hidden="true" />
            <span className="font-semibold tracking-tight text-lg text-slate-900">
              MedClarity
            </span>
          </div>

          <nav className="p-4 space-y-1" aria-label="Main navigation">
            {NAV_ITEMS.map(({ id, label, Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  aria-current={active ? 'page' : undefined}
                  className={`flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-sm font-medium whitespace-nowrap ${
                    active
                      ? 'bg-[#0F766E]/10 text-[#0F766E]'
                      : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Always-reachable Get urgent help anchored at bottom of left sidebar */}
        <div className="border-t border-slate-200 p-4">
          <button
            type="button"
            onClick={() => setUrgentHelpOpen(true)}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-red-200 bg-[#FEF2F2] px-4 py-2.5 text-sm font-semibold text-[#DC2626] hover:bg-red-100 whitespace-nowrap"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Get urgent help</span>
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar (Active patient name beside Switch patient + Mobile Get urgent help) */}
        <header className="no-print sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((o) => !o)}
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 lg:hidden"
              aria-label="Open menu"
            >
              {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>

            <div className="flex items-baseline gap-2 min-w-0">
              <span className="truncate text-base font-semibold text-slate-900">
                {bundle.profile.name}
              </span>
              {bundle.profile.isDefaultDemo && (
                <>
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-xs font-medium text-slate-500 whitespace-nowrap">
                    Demo
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleToggleAiMode}
              disabled={togglingAiMode}
              title={
                bundle.aiMode === 'demo'
                  ? 'Using saved demo examples (0 live AI tokens). Click to switch to Live mode.'
                  : 'Using live AI mode with clinical guardrails. Click to switch to Demo mode.'
              }
              className={`hidden sm:inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap disabled:opacity-60 ${
                bundle.aiMode === 'demo'
                  ? 'border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100/70'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <span>
                {bundle.aiMode === 'demo' ? 'Demo mode · Saved examples' : 'Live mode'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setUrgentHelpOpen(true)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-red-200 bg-[#FEF2F2] px-3 py-1.5 text-xs font-semibold text-[#DC2626] hover:bg-red-100 whitespace-nowrap lg:hidden"
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Get urgent help</span>
            </button>

            <button
              type="button"
              onClick={handleSwitchPatient}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Users className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Switch patient</span>
            </button>
          </div>
        </header>

        {/* Mobile slide-down navigation drawer */}
        {mobileMenuOpen && (
          <nav
            className="no-print border-b border-slate-200 bg-white px-4 py-3 lg:hidden"
            aria-label="Mobile navigation"
          >
            <div className="space-y-1">
              {NAV_ITEMS.map(({ id, label, Icon }) => {
                const active = activeTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setActiveTab(id);
                      setMobileMenuOpen(false);
                    }}
                    aria-current={active ? 'page' : undefined}
                    className={`flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 py-2 text-sm font-medium ${
                      active
                        ? 'bg-[#0F766E]/10 text-[#0F766E]'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </nav>
        )}

        {switchingError && (
          <div
            role="alert"
            className="no-print mx-auto mt-4 w-full max-w-5xl px-4 sm:px-6"
          >
            <div className="rounded-lg border border-red-200 bg-[#FEF2F2] px-4 py-3 text-sm text-slate-900">
              {switchingError}
            </div>
          </div>
        )}

        <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-8">
          {activeTab === 'home' && (
            <DashboardView
              bundle={bundle}
              onNavigate={handleDashboardNavigate}
              onBundleUpdated={setBundle}
            />
          )}

          {activeTab === 'checker' && (
            <CheckerView
              profileId={bundle.profile.id}
              medications={bundle.medications}
              checks={bundle.checks}
              allergies={bundle.profile.allergies}
              dietaryPreferences={bundle.profile.dietaryPreferences}
              groceryReceipts={bundle.groceryReceipts}
              availableGroceries={bundle.availableGroceries}
              queryText={checkerQuery}
              onQueryTextChange={setCheckerQuery}
              selectedItems={checkerItems}
              onSelectedItemsChange={setCheckerItems}
              result={checkerResult}
              onResultChange={setCheckerResult}
              onCheckSaved={refreshActiveBundle}
              onBundleUpdated={setBundle}
              onAskPharmacist={(subj, b) => openPharmacistQuestion(subj, b, null)}
            />
          )}

          {activeTab === 'health' && (
            <MyHealthView
              bundle={bundle}
              activeTab={healthTab}
              onTabChange={setHealthTab}
              onBundleUpdated={setBundle}
              onSendSummaryToPharmacist={(summaryText, periodLabel) =>
                openPharmacistQuestion(
                  `Health diary follow-up (${periodLabel})`,
                  'I attached my health diary summary for your review. Could we go over any timing or dose questions?',
                  summaryText
                )
              }
            />
          )}

          {activeTab === 'schedule' && (
            <DailyScheduleView
              profile={bundle.profile}
              schedule={bundle.schedule}
              doseLogs={bundle.doseLogs}
              reminderEvents={bundle.reminderEvents}
              onBundleUpdated={setBundle}
              onShowPreviewReminder={handleShowPreviewReminder}
              onAskPharmacist={(subj, b) => openPharmacistQuestion(subj, b, null)}
            />
          )}

          {activeTab === 'pharmacy' && (
            <MyPharmacyView
              profile={bundle.profile}
              notes={bundle.notes}
              messages={bundle.messages}
              appointments={bundle.appointments}
              followUps={bundle.followUps}
              activeTab={pharmacyTab}
              onTabChange={setPharmacyTab}
              prefillQuestion={pharmacistPrefill}
              onClearPrefill={() => setPharmacistPrefill(null)}
              onBundleUpdated={setBundle}
            />
          )}
        </main>
      </div>

      <UrgentHelpModal
        open={urgentHelpOpen}
        onClose={() => setUrgentHelpOpen(false)}
        profile={bundle.profile}
        medications={bundle.medications}
      />

      <ReminderToast
        reminder={activeReminder}
        busy={reminderActionBusy}
        onClosePreview={() => setActiveReminder(null)}
        onMarkTaken={handleReminderMarkTaken}
        onSnooze={handleReminderSnooze}
        onDismiss={handleReminderDismiss}
      />
    </div>
  );
}
