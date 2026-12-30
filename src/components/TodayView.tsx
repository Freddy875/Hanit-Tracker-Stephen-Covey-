import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  Brain,
  Camera,
  Check,
  CheckCircle2,
  Dumbbell,
  Edit3,
  Feather,
  HeartHandshake,
  Lightbulb,
  Mic,
  PenLine,
  Plus,
  RotateCcw,
  Send,
  Settings2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  COVEY_HABITS,
  COVEY_SOURCE_LABEL,
  formatMexicanDate,
  getCoveyHabitSeed,
  getPeriodKeyForFrequency,
  getTodayDateKey,
  type HabitDimension,
} from '../../shared/knowledge';
import { apiFetch } from '../lib/firebase';
import {
  addHabitToUserList,
  compressImageFile,
  fileToBase64,
  markHabitDoneFree,
  setHabitActiveState,
  swapHabitOrder,
  unmarkHabitClient,
  updateHabitEntryNote,
} from '../lib/firestoreData';
import type {
  AppConfigResponse,
  HabitEntry,
  NavSection,
  TokenStateClient,
  UserHabit,
  UserProfile,
} from '../types';

function DimensionLineIcon({
  dimension,
  className = 'w-6 h-6 text-[#5F2D79] shrink-0',
}: {
  dimension: HabitDimension;
  className?: string;
}) {
  switch (dimension) {
    case 'Físico':
      return <Dumbbell className={className} />;
    case 'Mental':
      return <Brain className={className} />;
    case 'Social':
      return <HeartHandshake className={className} />;
    case 'Espiritual':
    default:
      return <Feather className={className} />;
  }
}

interface TodayViewProps {
  uid: string;
  profile: UserProfile | null;
  habits: UserHabit[];
  allHabits: UserHabit[];
  entries: HabitEntry[];
  config: AppConfigResponse | null;
  onTokenUpdate: (state: TokenStateClient) => void;
  onNavigate: (section: NavSection) => void;
  onOpenNewHabit: () => void;
}

export const TodayView: React.FC<TodayViewProps> = ({
  uid,
  profile,
  habits,
  allHabits,
  entries,
  config,
  onTokenUpdate,
  onNavigate,
  onOpenNewHabit,
}) => {
  const todayKey = getTodayDateKey();
  const formattedDate = formatMexicanDate(todayKey);

  const [selectedHabitId, setSelectedHabitId] = useState<string | null>(null);
  const [manageMode, setManageMode] = useState(false);

  // Habit completion states
  const [noteInput, setNoteInput] = useState('');
  const [editingNote, setEditingNote] = useState(false);
  const [editDraft, setEditDraft] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedbackBanner, setFeedbackBanner] = useState<{
    text: string;
    tokenFooter?: string;
    noTokens?: boolean;
    resetAt?: string;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  // Dictation (MediaRecorder) state
  const [isRecording, setIsRecording] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const shouldSaveRecordingRef = useRef(false);

  // File input refs
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  // MS To Do direct send & auto-connect state
  const [toDoStatus, setToDoStatus] = useState<
    'idle' | 'connecting' | 'sending' | 'success' | 'error'
  >('idle');
  const [toDoMessage, setToDoMessage] = useState('');
  const msPopupRef = useRef<Window | null>(null);
  const msPollRef = useRef<number | null>(null);
  const msCloseGraceRef = useRef<number | null>(null);
  const autoSendAfterConnectRef = useRef(false);

  const stopMsPolling = useCallback(() => {
    if (msPollRef.current !== null) {
      window.clearInterval(msPollRef.current);
      msPollRef.current = null;
    }
    if (msCloseGraceRef.current !== null) {
      window.clearTimeout(msCloseGraceRef.current);
      msCloseGraceRef.current = null;
    }
  }, []);

  // Map current period entries by habitId
  const currentEntryByHabitId = useMemo(() => {
    const map = new Map<string, HabitEntry>();
    for (const h of habits) {
      const periodKey = getPeriodKeyForFrequency(h.frequency, todayKey);
      const match = entries.find(
        (e) => e.habitId === h.id && e.periodKey === periodKey && e.completed,
      );
      if (match) map.set(h.id, match);
    }
    return map;
  }, [habits, entries, todayKey]);

  const completedCount = useMemo(
    () => habits.filter((h) => currentEntryByHabitId.has(h.id)).length,
    [habits, currentEntryByHabitId],
  );

  const selectedHabit = useMemo(
    () => habits.find((h) => h.id === selectedHabitId) || null,
    [habits, selectedHabitId],
  );

  const selectedEntry = selectedHabit
    ? currentEntryByHabitId.get(selectedHabit.id)
    : undefined;

  const isMissionHabit = Boolean(
    selectedHabit &&
      (selectedHabit.id === 'covey_03_mision' ||
        selectedHabit.name.toLowerCase().includes('declaración de misión')),
  );

  const missionHistoryNotes = useMemo(() => {
    if (!selectedHabit || !isMissionHabit) return [];
    return entries
      .filter((e) => e.habitId === selectedHabit.id && e.note.trim())
      .sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  }, [selectedHabit, isMissionHabit, entries]);

  const removedHabits = useMemo(
    () => allHabits.filter((h) => !h.active),
    [allHabits],
  );

  const missingCoveySeeds = useMemo(() => {
    const existingIds = new Set(allHabits.map((h) => h.id));
    return COVEY_HABITS.filter((c) => !existingIds.has(c.id));
  }, [allHabits]);

  const openHabitDetail = (habitId: string) => {
    setSelectedHabitId(habitId);
    setNoteInput('');
    setEditingNote(false);
    setEditDraft('');
    setFeedbackBanner(null);
    setErrorMsg('');
  };

  const handleCompleteWithAI = async (payload: {
    mode: 'text' | 'audio' | 'photo';
    text?: string;
    base64Data?: string;
    mimeType?: string;
  }) => {
    if (!selectedHabit) return;
    setErrorMsg('');
    setFeedbackBanner(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{
        confirmation?: string;
        tokenFooter?: string;
        tokenState?: TokenStateClient;
        error?: string;
        reason?: string;
      }>('/api/habits/complete-ai', {
        method: 'POST',
        body: JSON.stringify({
          habitId: selectedHabit.id,
          ...payload,
        }),
      });

      if (res.status === 402 && res.data.error === 'NO_TOKENS') {
        if (res.data.tokenState) onTokenUpdate(res.data.tokenState);
        setFeedbackBanner({
          text: 'Te quedaste sin tokens por ahora. Aún puedes marcar este hábito con "Hoy sí lo hice".',
          noTokens: true,
          resetAt:
            res.data.reason === 'weekly_limit'
              ? res.data.tokenState?.weeklyResetAt
              : res.data.tokenState?.dailyResetAt,
        });
        return;
      }

      if (!res.ok) {
        setErrorMsg(res.data.error || 'No se pudo guardar. No se cobraron tokens.');
        return;
      }

      if (res.data.tokenState) onTokenUpdate(res.data.tokenState);
      setNoteInput('');
      setFeedbackBanner({
        text: res.data.confirmation || `Listo, guardé ${selectedHabit.name}.`,
        tokenFooter: res.data.tokenFooter,
      });
    } catch {
      setErrorMsg('No se pudo conectar con el servidor. No se cobraron tokens.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDoneFree = async () => {
    if (!selectedHabit) return;
    setErrorMsg('');
    setSubmitting(true);
    try {
      await markHabitDoneFree(uid, selectedHabit, selectedEntry);
      const remaining = Math.max(
        0,
        habits.length - (selectedEntry ? completedCount : completedCount + 1),
      );
      setFeedbackBanner({
        text: `Listo, marqué ${selectedHabit.name}. Te faltan ${remaining}.`,
      });
    } catch {
      setErrorMsg('No se pudo marcar el hábito.');
    } finally {
      setSubmitting(false);
    }
  };

  const startDictation = async () => {
    setErrorMsg('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg('Tu navegador no permite grabar audio desde el micrófono.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      shouldSaveRecordingRef.current = false;

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setIsRecording(false);
        if (!shouldSaveRecordingRef.current || audioChunksRef.current.length === 0) {
          return;
        }
        const blob = new Blob(audioChunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        const base64Data = await fileToBase64(blob);
        await handleCompleteWithAI({
          mode: 'audio',
          base64Data,
          mimeType: blob.type || 'audio/webm',
        });
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
    } catch {
      setErrorMsg('Permite el acceso al micrófono para poder dictar.');
    }
  };

  const finishDictation = (save: boolean) => {
    shouldSaveRecordingRef.current = save;
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    } else {
      setIsRecording(false);
    }
  };

  const handleAudioUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const base64Data = await fileToBase64(file);
    await handleCompleteWithAI({
      mode: 'audio',
      base64Data,
      mimeType: file.type || 'audio/mpeg',
    });
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const compressed = await compressImageFile(file, 1200, 0.78);
      await handleCompleteWithAI({
        mode: 'photo',
        base64Data: compressed.base64,
        mimeType: compressed.mimeType,
      });
    } catch {
      setErrorMsg('No se pudo leer la foto seleccionada.');
    }
  };

  const sendPendingToMsTodoNow = useCallback(async () => {
    setToDoStatus('sending');
    setToDoMessage('');
    try {
      const res = await apiFetch<{
        sentCount?: number;
        listName?: string;
        error?: string;
      }>('/api/ms-todo/send', { method: 'POST' });
      if (!res.ok) {
        setToDoStatus('error');
        setToDoMessage(res.data.error || 'No se pudieron enviar tus hábitos a Microsoft To Do.');
      } else {
        const count = res.data.sentCount ?? 0;
        const label = count === 1 ? '1 hábito' : `${count} hábitos`;
        setToDoStatus('success');
        setToDoMessage(`Listo, envié ${label}`);
      }
    } catch {
      setToDoStatus('error');
      setToDoMessage('No se pudo conectar con Microsoft To Do.');
    }
  }, []);

  // Listen for OAuth popup completion & auto-send pending habits immediately
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!msPopupRef.current || event.source !== msPopupRef.current) return;
      if (event.data?.type === 'MS_TODO_OAUTH_SUCCESS') {
        stopMsPolling();
        msPopupRef.current = null;
        if (autoSendAfterConnectRef.current) {
          autoSendAfterConnectRef.current = false;
          void sendPendingToMsTodoNow();
        } else {
          setToDoStatus('idle');
        }
      } else if (event.data?.type === 'MS_TODO_OAUTH_ERROR') {
        stopMsPolling();
        msPopupRef.current = null;
        autoSendAfterConnectRef.current = false;
        setToDoStatus('error');
        setToDoMessage(
          event.data.error || 'No se pudo conectar con Microsoft To Do.',
        );
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      stopMsPolling();
    };
  }, [sendPendingToMsTodoNow, stopMsPolling]);

  // Fallback if COOP severed window.opener: Firestore profile flips msTodoConnected -> auto-send
  useEffect(() => {
    if (autoSendAfterConnectRef.current && profile?.msTodoConnected) {
      autoSendAfterConnectRef.current = false;
      stopMsPolling();
      try {
        if (msPopupRef.current && !msPopupRef.current.closed) {
          msPopupRef.current.close();
        }
      } catch {
        // Ignore cross-origin close restrictions
      }
      msPopupRef.current = null;
      void sendPendingToMsTodoNow();
    }
  }, [profile?.msTodoConnected, sendPendingToMsTodoNow, stopMsPolling]);

  const handleSendToMsTodo = async () => {
    if (toDoStatus === 'sending' || toDoStatus === 'connecting') return;

    if (profile?.msTodoConnected) {
      await sendPendingToMsTodoNow();
      return;
    }

    // Account not connected: open Microsoft OAuth window directly and auto-send once connected
    setToDoStatus('connecting');
    setToDoMessage('');
    autoSendAfterConnectRef.current = true;
    try {
      const res = await apiFetch<{ url?: string; error?: string }>(
        '/api/ms-todo/auth-url',
      );
      if (!res.ok || !res.data.url) {
        autoSendAfterConnectRef.current = false;
        setToDoStatus('error');
        setToDoMessage(res.data.error || 'No se pudo iniciar la conexión con Microsoft.');
        return;
      }

      const popup = window.open(
        res.data.url,
        'ms_todo_oauth',
        'width=600,height=700',
      );
      if (!popup) {
        autoSendAfterConnectRef.current = false;
        setToDoStatus('error');
        setToDoMessage(
          'Permite las ventanas emergentes en tu navegador para conectar Microsoft To Do.',
        );
        return;
      }

      msPopupRef.current = popup;
      stopMsPolling();
      msPollRef.current = window.setInterval(() => {
        if (!popup.closed) return;
        if (msPollRef.current !== null) {
          window.clearInterval(msPollRef.current);
          msPollRef.current = null;
        }
        msPopupRef.current = null;
        // Brief grace period for Firestore snapshot if COOP severed postMessage
        msCloseGraceRef.current = window.setTimeout(() => {
          if (autoSendAfterConnectRef.current) {
            autoSendAfterConnectRef.current = false;
            setToDoStatus('idle');
          }
        }, 1500);
      }, 500);
    } catch {
      autoSendAfterConnectRef.current = false;
      setToDoStatus('error');
      setToDoMessage('No se pudo conectar con Microsoft To Do.');
    }
  };

  // --- DETAIL VIEW OF A SINGLE HABIT (exact book/summary texts with line icons) ---
  if (selectedHabit) {
    const coveySeed = getCoveyHabitSeed(selectedHabit.id);
    const displayDimension = coveySeed?.dimension || selectedHabit.dimension;
    const displayBenefit = coveySeed?.benefit || selectedHabit.benefit;

    return (
      <div className="space-y-[25px] max-w-[780px]">
        <button
          type="button"
          onClick={() => {
            if (isRecording) finishDictation(false);
            setSelectedHabitId(null);
          }}
          className="inline-flex items-center gap-[10px] min-h-[44px] px-[15px] rounded-[10px] bg-[#5F2D79] text-[#FFFFFF] border-2 border-[#B08D57] font-bold"
        >
          <ArrowLeft className="w-5 h-5" />
          <span>Volver a Hoy</span>
        </button>

        {/* Habit card: name, benefit, book/summary idea + question (or personal example) using line icons */}
        <section className="card-featured p-[25px] space-y-[16px]">
          <div className="flex items-start gap-[12px]">
            <DimensionLineIcon
              dimension={displayDimension}
              className="w-7 h-7 text-[#5F2D79] shrink-0 mt-[4px]"
            />
            <h1 className="text-[28px] leading-snug font-bold text-[#3B2044]">
              {selectedHabit.name}
            </h1>
          </div>

          <div className="flex items-start gap-[10px]">
            <Lightbulb className="w-5 h-5 text-[#5F2D79] shrink-0 mt-[3px]" />
            <p className="text-[16px] text-[#3B2044]">{displayBenefit}</p>
          </div>

          {coveySeed ? (
            <div className="space-y-[12px] p-[16px] rounded-[12px] bg-[#FAF6F0] border-2 border-[#B08D57]">
              <div className="flex items-start gap-[10px]">
                <BookOpen className="w-5 h-5 text-[#5F2D79] shrink-0 mt-[3px]" />
                <p className="text-[16px] text-[#3B2044]">
                  <strong>{coveySeed.bookLabel}:</strong> {coveySeed.bookNote}
                </p>
              </div>
              <div className="flex items-start gap-[10px]">
                <PenLine className="w-5 h-5 text-[#5F2D79] shrink-0 mt-[3px]" />
                <p className="text-[16px] font-bold text-[#3B2044]">
                  {coveySeed.question} Escribe, manda audio o foto.
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-[10px] p-[16px] rounded-[12px] bg-[#FAF6F0] border-2 border-[#B08D57]">
              <div className="flex items-start gap-[10px]">
                <BookOpen className="w-5 h-5 text-[#5F2D79] shrink-0 mt-[3px]" />
                <p className="text-[16px] text-[#3B2044]">
                  <strong>Ejemplo:</strong> “{selectedHabit.example}”
                </p>
              </div>
              <div className="flex items-start gap-[10px]">
                <PenLine className="w-5 h-5 text-[#5F2D79] shrink-0 mt-[3px]" />
                <p className="text-[16px] font-bold text-[#3B2044]">
                  Escribe, manda audio o foto.
                </p>
              </div>
            </div>
          )}

          {/* Cumulative mission log for Habit #3 */}
          {isMissionHabit && missionHistoryNotes.length > 0 && (
            <div className="space-y-[10px] pt-[10px] border-t-2 border-[#B08D57]/30">
              <p className="text-[15px] font-bold text-[#3B2044]">
                Tu declaración acumulada
              </p>
              <div className="space-y-[8px]">
                {missionHistoryNotes.map((m) => (
                  <p key={m.id} className="text-[15px] text-[#3B2044] whitespace-pre-line">
                    • {m.note}
                  </p>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Current completion status + edit / delete note / unmark */}
        {selectedEntry && (
          <section className="card-completed p-[20px] space-y-[15px]">
            <div className="flex flex-wrap items-center justify-between gap-[15px]">
              <div className="flex items-center gap-[10px] text-[#3B2044] font-bold">
                <CheckCircle2 className="w-6 h-6 text-[#3B2044]" />
                <span>
                  {selectedHabit.frequency === 'weekly'
                    ? 'Completado esta semana (hasta el domingo)'
                    : 'Completado hoy'}
                </span>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await unmarkHabitClient(uid, selectedHabit, selectedEntry.id);
                  setFeedbackBanner(null);
                  setEditingNote(false);
                }}
                className="btn-outline-bronze px-[15px] py-[8px] text-[14px] inline-flex items-center gap-[8px]"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Desmarcar</span>
              </button>
            </div>

            {!editingNote ? (
              selectedEntry.note ? (
                <div className="space-y-[12px]">
                  <p className="text-[16px] text-[#3B2044] whitespace-pre-line bg-[#FAF6F0] p-[15px] rounded-[10px] border-2 border-[#D4AF37]">
                    {selectedEntry.note}
                  </p>
                  <div className="flex flex-wrap gap-[10px]">
                    <button
                      type="button"
                      onClick={() => {
                        setEditDraft(selectedEntry.note);
                        setEditingNote(true);
                      }}
                      className="btn-outline-bronze px-[15px] py-[8px] text-[14px] inline-flex items-center gap-[8px]"
                    >
                      <Edit3 className="w-4 h-4" />
                      <span>Editar nota</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await updateHabitEntryNote(uid, selectedHabit, selectedEntry, '');
                      }}
                      className="btn-outline-bronze px-[15px] py-[8px] text-[14px] inline-flex items-center gap-[8px]"
                    >
                      <Trash2 className="w-4 h-4" />
                      <span>Borrar nota</span>
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-[15px] text-[#3B2044]">
                  Marcado sin nota. Puedes agregar una nota abajo si lo deseas.
                </p>
              )
            ) : (
              <div className="space-y-[12px]">
                <textarea
                  value={editDraft}
                  onChange={(e) => setEditDraft(e.target.value)}
                  rows={3}
                  maxLength={2000}
                  className="w-full p-[15px] rounded-[10px] border-2 border-[#B08D57] text-[#3B2044] text-[16px]"
                />
                <div className="flex flex-wrap gap-[10px]">
                  <button
                    type="button"
                    onClick={async () => {
                      await updateHabitEntryNote(uid, selectedHabit, selectedEntry, editDraft);
                      setEditingNote(false);
                    }}
                    className="btn-gold px-[20px] py-[10px] text-[15px]"
                  >
                    Guardar cambios
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingNote(false)}
                    className="btn-outline-bronze px-[20px] py-[10px] text-[15px]"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        {/* Response composer: write, dictate, upload audio, upload photo, or free button */}
        <section className="card-surface p-[25px] space-y-[20px]">
          <label className="block space-y-[10px]">
            <span className="text-[16px] font-bold text-[#3B2044]">
              Cuenta qué hiciste
            </span>
            <textarea
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              rows={3}
              maxLength={2000}
              placeholder="Escribe aquí lo que hiciste..."
              className="w-full p-[15px] rounded-[10px] border-2 border-[#B08D57] text-[#3B2044] text-[16px] bg-[#FFFFFF]"
            />
          </label>

          {/* Dictation controls: Mic -> Check (save) / X (cancel) */}
          {isRecording ? (
            <div className="flex flex-wrap items-center justify-between gap-[15px] p-[15px] rounded-[12px] bg-[#5F2D79] text-[#FFFFFF]">
              <span className="text-[16px] font-bold">
                Escuchando... toca la palomita para guardar
              </span>
              <div className="flex items-center gap-[12px]">
                <button
                  type="button"
                  onClick={() => finishDictation(true)}
                  aria-label="Guardar dictado"
                  className="btn-gold px-[18px] py-[10px] inline-flex items-center gap-[8px]"
                >
                  <Check className="w-5 h-5" />
                  <span>Guardar</span>
                </button>
                <button
                  type="button"
                  onClick={() => finishDictation(false)}
                  aria-label="Cancelar dictado"
                  className="btn-outline-bronze px-[18px] py-[10px] inline-flex items-center gap-[8px]"
                >
                  <X className="w-5 h-5" />
                  <span>Cancelar</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-[12px]">
              <button
                type="button"
                disabled={submitting || !noteInput.trim()}
                onClick={() =>
                  void handleCompleteWithAI({ mode: 'text', text: noteInput.trim() })
                }
                className="btn-gold px-[20px] py-[10px] inline-flex items-center gap-[8px] disabled:opacity-50"
              >
                <Send className="w-5 h-5" />
                <span>{submitting ? 'Guardando...' : 'Guardar respuesta'}</span>
              </button>

              <button
                type="button"
                disabled={submitting}
                onClick={() => void startDictation()}
                aria-label="Dictar con micrófono"
                className="btn-outline-bronze px-[16px] py-[10px] inline-flex items-center gap-[8px]"
              >
                <Mic className="w-5 h-5" />
                <span>Dictar</span>
              </button>

              <button
                type="button"
                disabled={submitting}
                onClick={() => audioInputRef.current?.click()}
                aria-label="Subir archivo de audio"
                className="btn-outline-bronze px-[16px] py-[10px] inline-flex items-center gap-[8px]"
              >
                <Upload className="w-5 h-5" />
                <span>Audio</span>
              </button>

              <button
                type="button"
                disabled={submitting}
                onClick={() => photoInputRef.current?.click()}
                aria-label="Subir foto"
                className="btn-outline-bronze px-[16px] py-[10px] inline-flex items-center gap-[8px]"
              >
                <Camera className="w-5 h-5" />
                <span>Foto</span>
              </button>

              <input
                ref={audioInputRef}
                type="file"
                accept="audio/*"
                className="hidden"
                onChange={(e) => void handleAudioUpload(e)}
              />
              <input
                ref={photoInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void handlePhotoUpload(e)}
              />
            </div>
          )}

          {/* Free button: Hoy sí lo hice (0 tokens) */}
          <div className="pt-[15px] border-t-2 border-[#B08D57]/30 flex flex-wrap items-center justify-between gap-[15px]">
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleDoneFree()}
              className="btn-purple-deep px-[22px] py-[10px] inline-flex items-center gap-[10px]"
            >
              <Check className="w-5 h-5" />
              <span>Hoy sí lo hice</span>
            </button>
            <span className="text-[14px] text-[#3B2044]">
              Marca el hábito sin nota y sin gastar tokens.
            </span>
          </div>

          {feedbackBanner && (
            <div className="p-[15px] rounded-[12px] bg-[#5F2D79] text-[#FFFFFF] space-y-[8px]">
              <p className="text-[16px] font-bold">{feedbackBanner.text}</p>
              {feedbackBanner.tokenFooter && (
                <p className="text-[14px] text-[#D4AF37]">{feedbackBanner.tokenFooter}</p>
              )}
              {feedbackBanner.noTokens && (
                <div className="space-y-[10px] pt-[5px]">
                  {feedbackBanner.resetAt && (
                    <p className="text-[14px]">
                      Tus tokens se recargan el{' '}
                      {new Date(feedbackBanner.resetAt).toLocaleString('es-MX', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })}
                      .
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={() => onNavigate('planes')}
                    className="btn-gold px-[18px] py-[8px] text-[15px]"
                  >
                    Ver Premium
                  </button>
                </div>
              )}
            </div>
          )}

          {errorMsg && (
            <p
              role="alert"
              className="p-[15px] rounded-[10px] border-2 border-[#3B2044] bg-[#FAF0F5] text-[#3B2044] text-[15px] font-bold"
            >
              {errorMsg}
            </p>
          )}
        </section>
      </div>
    );
  }

  // --- MAIN TODAY LIST VIEW ---
  const progressPct = habits.length > 0 ? Math.round((completedCount / habits.length) * 100) : 0;

  return (
    <div className="space-y-[25px] max-w-[920px]">
      <header className="flex flex-wrap items-end justify-between gap-[20px]">
        <div className="space-y-[6px]">
          <h1 className="text-[40px] leading-tight font-bold text-[#FFFFFF]">Hoy</h1>
          <p className="text-[16px] text-[#FFFFFF]">{formattedDate}</p>
        </div>

        <div className="flex flex-wrap items-center gap-[12px]">
          <button
            type="button"
            onClick={onOpenNewHabit}
            className="btn-gold px-[18px] py-[10px] inline-flex items-center gap-[8px]"
          >
            <Plus className="w-5 h-5" />
            <span>Agregar hábito</span>
          </button>

          <button
            type="button"
            onClick={() => setManageMode((v) => !v)}
            className="min-h-[44px] px-[16px] rounded-[10px] border-2 border-[#B08D57] bg-[#5F2D79] text-[#FFFFFF] font-bold inline-flex items-center gap-[8px]"
          >
            <Settings2 className="w-5 h-5" />
            <span>{manageMode ? 'Listo' : 'Ordenar o quitar'}</span>
          </button>

          {config?.msTodoConfigured && (
            <button
              type="button"
              disabled={toDoStatus === 'sending' || toDoStatus === 'connecting'}
              onClick={() => void handleSendToMsTodo()}
              className="min-h-[44px] px-[16px] rounded-[10px] border-2 border-[#D4AF37] bg-[#3B2044] text-[#D4AF37] font-bold inline-flex items-center gap-[8px] disabled:opacity-70"
            >
              <Send className="w-4 h-4" />
              <span>
                {toDoStatus === 'sending'
                  ? 'Enviando…'
                  : toDoStatus === 'connecting'
                    ? 'Conectando…'
                    : 'Enviar a Microsoft To Do'}
              </span>
            </button>
          )}
        </div>
      </header>

      {toDoStatus === 'success' && toDoMessage && (
        <div
          role="status"
          className="p-[15px] rounded-[15px] bg-[#3B2044] text-[#FFFFFF] border-2 border-[#D4AF37] text-[15px] font-bold"
        >
          {toDoMessage}
        </div>
      )}

      {toDoStatus === 'error' && toDoMessage && (
        <div
          role="alert"
          className="p-[15px] rounded-[15px] bg-[#FAF0F5] text-[#3B2044] border-2 border-[#D4AF37] flex flex-wrap items-center justify-between gap-[12px]"
        >
          <p className="text-[15px] font-bold">{toDoMessage}</p>
          <button
            type="button"
            onClick={() => void handleSendToMsTodo()}
            className="btn-gold px-[16px] py-[8px] text-[14px] shrink-0"
          >
            Intentar de nuevo
          </button>
        </div>
      )}

      {/* Progress summary card */}
      <section className="p-[20px] rounded-[20px] bg-[#5F2D79] border-2 border-[#D4AF37] space-y-[12px]">
        <div className="flex items-center justify-between gap-[15px]">
          <span className="text-[18px] font-bold text-[#FFFFFF]">Avance de hoy</span>
          <span className="text-[22px] font-bold text-[#D4AF37] tabular-nums">
            {completedCount} de {habits.length}
          </span>
        </div>
        <div className="w-full h-[12px] rounded-full bg-[#3B2044] overflow-hidden">
          <div
            className="h-full bg-[#D4AF37] transition-all duration-200"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </section>

      {/* Active Habits List */}
      <section className="space-y-[15px]">
        {habits.length === 0 ? (
          <div className="card-surface p-[30px] text-center space-y-[15px]">
            <p className="text-[18px] font-bold text-[#3B2044]">
              Aún no tienes hábitos activos.
            </p>
            <button
              type="button"
              onClick={onOpenNewHabit}
              className="btn-gold px-[20px] py-[10px]"
            >
              Agregar mi primer hábito
            </button>
          </div>
        ) : (
          habits.map((habit, idx) => {
            const entry = currentEntryByHabitId.get(habit.id);
            const isDone = Boolean(entry);

            return (
              <div
                key={habit.id}
                className={`${isDone ? 'card-completed' : 'card-surface'} p-[20px] flex items-center justify-between gap-[15px]`}
              >
                <button
                  type="button"
                  onClick={() => openHabitDetail(habit.id)}
                  className="flex-1 text-left flex items-start gap-[15px] min-h-[44px]"
                >
                  <div
                    className={`w-[32px] h-[32px] rounded-full border-2 flex items-center justify-center shrink-0 mt-[2px] ${
                      isDone
                        ? 'bg-[#D4AF37] border-[#D4AF37] text-[#3B2044]'
                        : 'bg-[#FFFFFF] border-[#B08D57] text-transparent'
                    }`}
                    aria-hidden="true"
                  >
                    <Check className="w-5 h-5 stroke-[3]" />
                  </div>

                  <div className="space-y-[4px] min-w-0">
                    <h2 className="text-[18px] font-bold text-[#3B2044] leading-snug">
                      {habit.name}
                    </h2>
                    <p className="text-[14px] text-[#3B2044]/80">
                      {habit.dimension}
                      {' · '}
                      {habit.frequency === 'weekly'
                        ? 'Semanal (hasta el domingo)'
                        : 'Diario'}
                      {habit.sourceLabel ? ` · ${habit.sourceLabel}` : ''}
                    </p>
                    <p className="text-[14px] font-bold text-[#3B2044]">
                      {isDone ? 'Completado' : 'Pendiente'}
                    </p>
                    {entry?.note && (
                      <p className="text-[15px] text-[#3B2044] line-clamp-2 pt-[4px]">
                        “{entry.note}”
                      </p>
                    )}
                  </div>
                </button>

                {manageMode && (
                  <div className="flex items-center gap-[6px] shrink-0">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => void swapHabitOrder(uid, habit, habits[idx - 1])}
                      aria-label={`Subir ${habit.name}`}
                      className="btn-outline-bronze w-[44px] h-[44px] flex items-center justify-center disabled:opacity-40"
                    >
                      <ArrowUp className="w-5 h-5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === habits.length - 1}
                      onClick={() => void swapHabitOrder(uid, habit, habits[idx + 1])}
                      aria-label={`Bajar ${habit.name}`}
                      className="btn-outline-bronze w-[44px] h-[44px] flex items-center justify-center disabled:opacity-40"
                    >
                      <ArrowDown className="w-5 h-5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void setHabitActiveState(uid, habit.id, false)}
                      aria-label={`Quitar ${habit.name}`}
                      className="btn-outline-bronze w-[44px] h-[44px] flex items-center justify-center"
                    >
                      <Trash2 className="w-5 h-5" />
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </section>

      {/* Restore removed habits when in manageMode */}
      {manageMode && (removedHabits.length > 0 || missingCoveySeeds.length > 0) && (
        <section className="card-surface p-[20px] space-y-[15px]">
          <h2 className="text-[20px] font-bold text-[#3B2044]">
            Hábitos que quitaste (puedes volver a agregarlos)
          </h2>
          <div className="space-y-[10px]">
            {removedHabits.map((h) => (
              <div
                key={h.id}
                className="flex flex-wrap items-center justify-between gap-[10px] py-[10px] border-b border-[#B08D57]/30 last:border-b-0"
              >
                <div>
                  <p className="text-[16px] font-bold text-[#3B2044]">{h.name}</p>
                  <p className="text-[14px] text-[#3B2044]/80">{h.dimension}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void setHabitActiveState(uid, h.id, true)}
                  className="btn-gold px-[15px] py-[8px] text-[14px]"
                >
                  Volver a agregar
                </button>
              </div>
            ))}
            {missingCoveySeeds.map((seed) => (
              <div
                key={seed.id}
                className="flex flex-wrap items-center justify-between gap-[10px] py-[10px] border-b border-[#B08D57]/30 last:border-b-0"
              >
                <div>
                  <p className="text-[16px] font-bold text-[#3B2044]">{seed.name}</p>
                  <p className="text-[14px] text-[#3B2044]/80">
                    {seed.dimension} · {COVEY_SOURCE_LABEL}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void addHabitToUserList({
                      uid,
                      existingHabits: allHabits,
                      name: seed.name,
                      benefit: seed.benefit,
                      example: seed.example,
                      dimension: seed.dimension,
                      frequency: seed.frequency,
                      source: 'covey',
                      sourceLabel: COVEY_SOURCE_LABEL,
                      fixedId: seed.id,
                    })
                  }
                  className="btn-gold px-[15px] py-[8px] text-[14px]"
                >
                  Agregar
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
