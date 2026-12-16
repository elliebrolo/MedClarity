import {
  Calendar,
  Check,
  Loader2,
  MapPin,
  MessageSquare,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Volume2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type {
  AgentFollowUp,
  PatientProfile,
  PharmacistMessage,
  PharmacyAppointment,
  ProfileBundle,
} from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { formatTime12h, getLocalTodayDate } from '../lib/dateTime.ts';
import { HorizontalTabs } from './HorizontalTabs.tsx';

interface PharmacistFollowUpSectionProps {
  profile: PatientProfile;
  messages: PharmacistMessage[];
  appointments: PharmacyAppointment[];
  followUps?: AgentFollowUp[];
  prefillQuestion: {
    subject: string;
    body: string;
    attachedSummary: string | null;
  } | null;
  onClearPrefill: () => void;
  onBundleUpdated: (bundle: ProfileBundle) => void;
  embedded?: boolean;
  controlledPanel?: 'message' | 'call' | 'book';
  onControlledPanelChange?: (panel: 'message' | 'call' | 'book') => void;
}

const PHARMACY_MAP_SRC = '/src/assets/images/pharmacy_map_clean_1796963602968.jpg';

export function PharmacistFollowUpSection({
  profile,
  messages,
  appointments,
  followUps = [],
  prefillQuestion,
  onClearPrefill,
  onBundleUpdated,
  embedded = false,
  controlledPanel,
  onControlledPanelChange,
}: PharmacistFollowUpSectionProps) {
  const [internalActionPanel, setInternalActionPanel] = useState<'message' | 'call' | 'book'>(
    'message'
  );
  const actionPanel = controlledPanel ?? internalActionPanel;
  const setActionPanel = (next: 'message' | 'call' | 'book') => {
    setInternalActionPanel(next);
    onControlledPanelChange?.(next);
  };
  const [mapLoadFailed, setMapLoadFailed] = useState(false);

  // Asynchronous simulated message composer (zero LLM chatbot)
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [attachedSummary, setAttachedSummary] = useState<string | null>(null);
  const [includeSummary, setIncludeSummary] = useState(false);
  const [sending, setSending] = useState(false);
  const [sentConfirmation, setSentConfirmation] = useState<string | null>(null);
  const [simulatingId, setSimulatingId] = useState<string | null>(null);

  // Simulated appointment state
  const [apptType, setApptType] = useState('Medication timing review');
  const [apptDate, setApptDate] = useState(getLocalTodayDate());
  const [apptTime, setApptTime] = useState('10:00');
  const [apptNotes, setApptNotes] = useState('');
  const [booking, setBooking] = useState(false);
  const [bookingConfirmation, setBookingConfirmation] = useState<string | null>(null);

  // Simulated pharmacy call modal state
  const [callModalOpen, setCallModalOpen] = useState(false);
  const [callPhase, setCallPhase] = useState<'calling' | 'connected'>('calling');
  const [callSeconds, setCallSeconds] = useState(0);
  const [callMuted, setCallMuted] = useState(false);
  const [callSpeaker, setCallSpeaker] = useState(false);

  const [error, setError] = useState<string | null>(null);

  // Unsent pharmacist draft state (never sent without explicit patient click)
  const pendingDrafts = followUps.filter(
    (f) => f.status === 'pending' && f.surface === 'pharmacy_draft'
  );
  const [draftEdits, setDraftEdits] = useState<Record<string, { subject: string; body: string }>>(
    {}
  );
  const [draftBusyId, setDraftBusyId] = useState<string | null>(null);

  const getDraftValues = (draft: AgentFollowUp) => {
    const edited = draftEdits[draft.id];
    if (edited) return edited;
    const payloadSubject =
      typeof draft.payload?.subject === 'string' && draft.payload.subject.trim()
        ? draft.payload.subject.trim()
        : draft.title;
    const payloadBody =
      typeof draft.payload?.body === 'string' && draft.payload.body.trim()
        ? draft.payload.body.trim()
        : draft.body;
    return { subject: payloadSubject, body: payloadBody };
  };

  const handleSendDraft = async (draft: AgentFollowUp) => {
    const values = getDraftValues(draft);
    if (!values.body.trim()) {
      setError('Please write a message before sending this draft.');
      return;
    }
    setDraftBusyId(draft.id);
    setError(null);
    setSentConfirmation(null);
    try {
      const resp = await api.sendDraftFollowUp(profile.id, draft.id, {
        subject: values.subject.trim() || 'Medication question',
        body: values.body.trim(),
      });
      onBundleUpdated(resp.bundle);
      setSentConfirmation('Draft sent to your pharmacist.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not send pharmacist draft.');
    } finally {
      setDraftBusyId(null);
    }
  };

  const handleDiscardDraft = async (draft: AgentFollowUp) => {
    setDraftBusyId(draft.id);
    setError(null);
    try {
      const resp = await api.resolveFollowUp(profile.id, draft.id, { action: 'dismiss' });
      onBundleUpdated(resp.bundle);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not discard draft.');
    } finally {
      setDraftBusyId(null);
    }
  };

  useEffect(() => {
    if (!callModalOpen) return;
    setCallPhase('calling');
    setCallSeconds(0);
    setCallMuted(false);
    setCallSpeaker(false);

    let tickInterval: number | null = null;
    const connectTimer = window.setTimeout(() => {
      setCallPhase('connected');
      tickInterval = window.setInterval(() => {
        setCallSeconds((prev) => prev + 1);
      }, 1000);
    }, 2000);

    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCallModalOpen(false);
      }
    };
    document.addEventListener('keydown', handleEsc);

    return () => {
      window.clearTimeout(connectTimer);
      if (tickInterval !== null) window.clearInterval(tickInterval);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [callModalOpen]);

  const formattedCallDuration = `${String(Math.floor(callSeconds / 60)).padStart(2, '0')}:${String(
    callSeconds % 60
  ).padStart(2, '0')}`;

  useEffect(() => {
    if (prefillQuestion) {
      setInternalActionPanel('message');
      onControlledPanelChange?.('message');
      setSubject(prefillQuestion.subject || '');
      setBody(prefillQuestion.body || '');
      if (prefillQuestion.attachedSummary) {
        setAttachedSummary(prefillQuestion.attachedSummary);
        setIncludeSummary(true);
      } else {
        setAttachedSummary(null);
        setIncludeSummary(false);
      }
      setSentConfirmation(null);
      onClearPrefill();
    }
  }, [prefillQuestion, onClearPrefill, onControlledPanelChange]);

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!body.trim()) {
      setError('Please write a question before sending.');
      return;
    }
    setSending(true);
    setError(null);
    setSentConfirmation(null);
    try {
      const summaryToSend = includeSummary && attachedSummary ? attachedSummary : null;
      const resp = await api.sendPharmacistMessage(profile.id, {
        subject: subject.trim() || 'Medication question',
        body: body.trim(),
        attachedSummary: summaryToSend,
      });
      onBundleUpdated(resp.bundle);
      setSentConfirmation(resp.confirmationTitle);
      setSubject('');
      setBody('');
      setAttachedSummary(null);
      setIncludeSummary(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not send message.');
    } finally {
      setSending(false);
    }
  };

  const handleSimulateReply = async (messageId: string) => {
    setSimulatingId(messageId);
    setError(null);
    try {
      const resp = await api.simulatePharmacistReply(profile.id, messageId);
      onBundleUpdated(resp.bundle);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not load simulated reply.');
    } finally {
      setSimulatingId(null);
    }
  };

  const handleBookAppointment = async (e: React.FormEvent) => {
    e.preventDefault();
    setBooking(true);
    setError(null);
    setBookingConfirmation(null);
    try {
      const resp = await api.bookAppointment(profile.id, {
        appointmentType: apptType,
        requestedDate: apptDate,
        requestedTime: apptTime,
        notes: apptNotes,
      });
      onBundleUpdated(resp.bundle);
      setBookingConfirmation(
        `Demo appointment booked for ${apptDate} at ${formatTime12h(apptTime)}.`
      );
      setApptNotes('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not book appointment.');
    } finally {
      setBooking(false);
    }
  };

  return (
    <div className="space-y-6">
      {!embedded && (
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 sm:text-3xl">Contact Pharmacy</h1>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-[#FEF2F2] px-4 py-3 text-sm text-slate-900"
        >
          {error}
        </div>
      )}

      {!embedded && (
        <HorizontalTabs<'message' | 'call' | 'book'>
          idPrefix="pharmacy-contact"
          ariaLabel="Contact pharmacy options"
          activeId={actionPanel}
          items={[
            { id: 'message', label: 'Send a question to your pharmacist', icon: MessageSquare },
            { id: 'call', label: 'Call your pharmacy', icon: Phone },
            { id: 'book', label: 'Book an appointment', icon: Calendar },
          ]}
          onChange={setActionPanel}
        />
      )}

      {actionPanel === 'message' && (
        <section
          id={embedded ? undefined : 'pharmacy-contact-panel-message'}
          role={embedded ? undefined : 'tabpanel'}
          aria-labelledby={embedded ? undefined : 'pharmacy-contact-tab-message'}
          className="rounded-xl border border-slate-200 bg-white p-6 space-y-5"
        >
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Send a question to your pharmacist
            </h2>
            <p className="mt-1 text-sm text-slate-600 prose-measure">
              This is not a live chat.
            </p>
          </div>

          {pendingDrafts.length > 0 && (
            <div className="space-y-4">
              {pendingDrafts.map((draft) => {
                const values = getDraftValues(draft);
                const busy = draftBusyId === draft.id;
                return (
                  <div
                    key={draft.id}
                    className="rounded-xl border border-teal-200 bg-[#0F766E]/[0.04] p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center rounded-md bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">
                        Draft — not sent
                      </span>
                      <span className="text-xs text-slate-600">
                        Review and edit before sending
                      </span>
                    </div>

                    <div className="space-y-2.5">
                      <label className="block">
                        <span className="text-xs font-medium text-slate-700">Topic</span>
                        <input
                          type="text"
                          value={values.subject}
                          onChange={(e) =>
                            setDraftEdits((prev) => ({
                              ...prev,
                              [draft.id]: { ...values, subject: e.target.value },
                            }))
                          }
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F766E] focus:outline-none"
                        />
                      </label>

                      <label className="block">
                        <span className="text-xs font-medium text-slate-700">Draft message</span>
                        <textarea
                          rows={3}
                          value={values.body}
                          onChange={(e) =>
                            setDraftEdits((prev) => ({
                              ...prev,
                              [draft.id]: { ...values, body: e.target.value },
                            }))
                          }
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F766E] focus:outline-none"
                        />
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleDiscardDraft(draft)}
                        className="inline-flex min-h-[38px] items-center rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                      >
                        Discard draft
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleSendDraft(draft)}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#0F766E] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#0D5F59] disabled:opacity-60"
                      >
                        {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                        <span>Send to pharmacist</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {sentConfirmation && (
            <div
              role="status"
              className="rounded-lg border border-emerald-200 bg-[#F0FDF4] p-4 text-sm text-slate-900"
            >
              <div className="flex items-center gap-2 font-semibold text-[#15803D]">
                <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{sentConfirmation}</span>
              </div>
              <p className="mt-1 text-slate-700">
                Status: <span className="font-medium">Awaiting review</span> · This is not a live
                chat. You’ll be notified when a pharmacist replies.
              </p>
            </div>
          )}

          <form onSubmit={handleSendMessage} className="space-y-4">
            <label className="block">
              <span className="text-sm font-medium text-slate-800">Topic</span>
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="For example: Dose timing, food question, or refill"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F766E] focus:outline-none"
              />
            </label>

            <label className="block">
              <span className="text-sm font-medium text-slate-800">Your question</span>
              <textarea
                rows={4}
                required
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Ask about dose timing, food questions, or anything you logged in your diary."
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#0F766E] focus:outline-none"
              />
            </label>

            {attachedSummary && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2">
                <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-800">
                  <input
                    type="checkbox"
                    checked={includeSummary}
                    onChange={(e) => setIncludeSummary(e.target.checked)}
                    className="h-4 w-4 accent-[#0F766E]"
                  />
                  <span>Attach reviewed health diary summary</span>
                </label>
                {includeSummary && (
                  <pre className="whitespace-pre-wrap font-sans text-xs text-slate-700 leading-relaxed">
                    {attachedSummary}
                  </pre>
                )}
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={sending}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#0F766E] px-5 py-2 text-sm font-medium text-white hover:bg-[#0D5F59] disabled:opacity-60 whitespace-nowrap"
              >
                {sending && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>Send message</span>
              </button>
            </div>
          </form>

          {messages.length > 0 && (
            <div className="border-t border-slate-200 pt-5 space-y-4">
              <h3 className="text-base font-semibold text-slate-900">Your messages</h3>
              <ul className="divide-y divide-slate-200 border-t border-slate-200">
                {messages.map((msg) => (
                  <li key={msg.id} className="py-4 space-y-2.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h4 className="text-sm font-semibold text-slate-900">{msg.subject}</h4>
                      <span className="text-xs font-medium text-slate-600">
                        {msg.status === 'answered' ? 'Answered' : 'Awaiting review'}
                      </span>
                    </div>
                    <p className="text-sm text-slate-700 prose-measure">{msg.body}</p>
                    {msg.attachedSummary && (
                      <details className="text-xs text-slate-600">
                        <summary className="cursor-pointer font-medium text-[#0F766E]">
                          Attached diary summary
                        </summary>
                        <pre className="mt-2 whitespace-pre-wrap rounded-md bg-slate-50 p-3 font-sans text-xs text-slate-700">
                          {msg.attachedSummary}
                        </pre>
                      </details>
                    )}

                    {msg.status === 'awaiting_review' ? (
                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <p className="text-xs text-slate-500">
                          This is not a live chat. You’ll be notified when a pharmacist replies.
                        </p>
                        <button
                          type="button"
                          disabled={simulatingId === msg.id}
                          onClick={() => handleSimulateReply(msg.id)}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                        >
                          {simulatingId === msg.id && (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          )}
                          <span>Simulate pharmacy reply</span>
                        </button>
                      </div>
                    ) : (
                      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
                        <p className="text-xs font-semibold text-slate-800">
                          {msg.replyPharmacistName || 'Pharmacist reply'}
                        </p>
                        <p className="mt-1 text-sm text-slate-700 prose-measure">
                          {msg.replyBody}
                        </p>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {actionPanel === 'call' && (
        <section
          id={embedded ? undefined : 'pharmacy-contact-panel-call'}
          role={embedded ? undefined : 'tabpanel'}
          aria-labelledby={embedded ? undefined : 'pharmacy-contact-tab-call'}
          className="rounded-xl border border-slate-200 bg-white p-6 space-y-5"
        >
          <h2 className="text-lg font-semibold text-slate-900">Call your pharmacy</h2>

          <div className="overflow-hidden rounded-lg border border-slate-200 bg-slate-50 sm:flex sm:items-stretch">
            {/* Non-interactive realistic location map on the left-hand side */}
            <div className="relative h-44 w-full shrink-0 border-b border-slate-200 bg-slate-100 sm:h-auto sm:w-56 sm:border-b-0 sm:border-r pointer-events-none select-none">
              {!mapLoadFailed ? (
                <img
                  src={PHARMACY_MAP_SRC}
                  alt={`Map showing the neighborhood location of ${profile.pharmacyName}`}
                  referrerPolicy="no-referrer"
                  onError={() => setMapLoadFailed(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-slate-100 p-4 text-center text-xs text-slate-600">
                  <MapPin className="h-5 w-5 text-[#0F766E]" aria-hidden="true" />
                  <span>{profile.pharmacyName}</span>
                </div>
              )}
            </div>

            <div className="flex flex-1 flex-col justify-center p-5">
              <p className="text-base font-semibold text-slate-900">{profile.pharmacyName}</p>
              <p className="mt-1 font-mono-tabular text-lg font-semibold text-[#0F766E]">
                {profile.pharmacyPhone}
              </p>
              <p className="mt-2 text-xs text-slate-600">
                Hours of operation: Mon–Fri 8:30 am – 6:30 pm · Sat 9:00 am – 3:00 pm
              </p>
            </div>
          </div>

          <div>
            <button
              type="button"
              onClick={() => setCallModalOpen(true)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#0F766E] px-5 py-2 text-sm font-medium text-white hover:bg-[#0D5F59] whitespace-nowrap"
            >
              <Phone className="h-4 w-4" aria-hidden="true" />
              <span>Start call</span>
            </button>
          </div>
        </section>
      )}

      {actionPanel === 'book' && (
        <section
          id={embedded ? undefined : 'pharmacy-contact-panel-book'}
          role={embedded ? undefined : 'tabpanel'}
          aria-labelledby={embedded ? undefined : 'pharmacy-contact-tab-book'}
          className="rounded-xl border border-slate-200 bg-white p-6 space-y-5"
        >
          <h2 className="text-lg font-semibold text-slate-900">Book an appointment</h2>

          {bookingConfirmation && (
            <div
              role="status"
              className="rounded-lg border border-emerald-200 bg-[#F0FDF4] px-4 py-3 text-sm text-slate-900"
            >
              {bookingConfirmation}
            </div>
          )}

          <form onSubmit={handleBookAppointment} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <label className="block">
                <span className="text-sm font-medium text-slate-700">Visit type</span>
                <select
                  value={apptType}
                  onChange={(e) => setApptType(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="Medication timing review">Medication timing review</option>
                  <option value="Food and supplement check">Food and supplement check</option>
                  <option value="Side effects follow-up">Side effects follow-up</option>
                </select>
              </label>
              <label className="block">
                <span className="text-sm font-medium text-slate-700">Preferred date</span>
                <input
                  type="date"
                  required
                  value={apptDate}
                  onChange={(e) => setApptDate(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono-tabular"
                />
              </label>
              <label className="block">
                <span className="text-sm font-medium text-slate-700">Preferred time</span>
                <input
                  type="time"
                  required
                  value={apptTime}
                  onChange={(e) => setApptTime(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono-tabular"
                />
              </label>
            </div>

            <label className="block">
              <span className="text-sm font-medium text-slate-700">
                What would you like to discuss? (optional)
              </span>
              <input
                type="text"
                value={apptNotes}
                onChange={(e) => setApptNotes(e.target.value)}
                placeholder="For example: Confirming morning calcium timing"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm"
              />
            </label>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={booking}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#0F766E] px-5 py-2 text-sm font-medium text-white hover:bg-[#0D5F59] disabled:opacity-60 whitespace-nowrap"
              >
                {booking && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>Request appointment</span>
              </button>
            </div>
          </form>

          {appointments.length > 0 && (
            <div className="border-t border-slate-200 pt-4">
              <h3 className="text-sm font-semibold text-slate-900">Saved demo appointments</h3>
              <ul className="mt-2 divide-y divide-slate-200">
                {appointments.map((a) => (
                  <li key={a.id} className="py-2.5 text-sm">
                    <span className="font-medium text-slate-900">{a.appointmentType}</span> ·{' '}
                    <span className="font-mono-tabular text-slate-700">
                      {a.requestedDate} at {formatTime12h(a.requestedTime)}
                    </span>{' '}
                    · <span className="text-slate-600">{a.status}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* Simulated Pharmacy Phone Call Modal */}
      {callModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="simulated-call-title"
        >
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white px-6 py-8 text-center shadow-2xl">
            <p className="text-xs font-medium text-slate-500">
              Demo simulation · No real call is placed
            </p>

            <div className="mt-6 flex justify-center">
              <div
                className={`flex h-20 w-20 items-center justify-center rounded-full ${
                  callPhase === 'calling'
                    ? 'bg-teal-50 text-[#0F766E] animate-pulse'
                    : 'bg-[#0F766E] text-white'
                }`}
              >
                <Phone className="h-8 w-8" aria-hidden="true" />
              </div>
            </div>

            <h2
              id="simulated-call-title"
              className="mt-5 text-xl font-semibold text-slate-900"
            >
              {profile.pharmacyName}
            </h2>
            <p className="mt-1 font-mono-tabular text-sm text-slate-600">
              {profile.pharmacyPhone}
            </p>

            <p className="mt-3 text-sm font-medium text-[#0F766E]">
              {callPhase === 'calling' ? (
                <span>Calling…</span>
              ) : (
                <span className="font-mono-tabular">Connected · {formattedCallDuration}</span>
              )}
            </p>

            <div className="mt-7 flex items-center justify-center gap-4">
              <button
                type="button"
                onClick={() => setCallMuted((m) => !m)}
                aria-pressed={callMuted}
                className={`flex flex-col items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-medium ${
                  callMuted
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {callMuted ? (
                  <MicOff className="h-5 w-5" aria-hidden="true" />
                ) : (
                  <Mic className="h-5 w-5" aria-hidden="true" />
                )}
                <span>{callMuted ? 'Muted' : 'Mute'}</span>
              </button>

              <button
                type="button"
                onClick={() => setCallSpeaker((s) => !s)}
                aria-pressed={callSpeaker}
                className={`flex flex-col items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-medium ${
                  callSpeaker
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <Volume2 className="h-5 w-5" aria-hidden="true" />
                <span>Speaker</span>
              </button>
            </div>

            <div className="mt-7">
              <button
                type="button"
                onClick={() => setCallModalOpen(false)}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#DC2626] px-5 py-3 text-sm font-semibold text-white hover:bg-red-700"
              >
                <PhoneOff className="h-4 w-4" aria-hidden="true" />
                <span>End call</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
