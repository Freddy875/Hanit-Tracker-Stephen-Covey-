import React, { useMemo, useRef, useState } from 'react';
import { deleteDoc, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { Check, Mic, Plus, Square, X } from 'lucide-react';
import {
  COVEY_HABITS,
  COVEY_SOURCE_LABEL,
  type HabitDimension,
  type HabitFrequency,
} from '../../shared/knowledge';
import { apiFetch, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  addHabitToUserList,
  fileToBase64,
  setHabitActiveState,
} from '../lib/firestoreData';
import type { CommunityHabit, UserHabit } from '../types';

interface CommunityViewProps {
  uid: string;
  isAdmin: boolean;
  userHabits: UserHabit[];
  communityHabits: CommunityHabit[];
  onOpenNewHabit: (initialName?: string) => void;
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

export const CommunityView: React.FC<CommunityViewProps> = ({
  uid,
  isAdmin,
  userHabits,
  communityHabits,
  onOpenNewHabit,
}) => {
  const [newHabitInput, setNewHabitInput] = useState('');
  const [isListeningSpeech, setIsListeningSpeech] = useState(false);
  const [isRecordingAudio, setIsRecordingAudio] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [micError, setMicError] = useState('');

  const speechRef = useRef<SpeechRecognitionInstance | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const shouldSaveRecRef = useRef(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editBenefit, setEditBenefit] = useState('');
  const [editExample, setEditExample] = useState('');
  const [editDimension, setEditDimension] = useState<HabitDimension>('Mental');
  const [editFrequency, setEditFrequency] = useState<HabitFrequency>('daily');
  const [busyId, setBusyId] = useState<string | null>(null);

  const userHabitByCoveyId = useMemo(() => {
    const map = new Map<string, UserHabit>();
    for (const h of userHabits) {
      map.set(h.id, h);
    }
    return map;
  }, [userHabits]);

  const userHabitByCommunityId = useMemo(() => {
    const map = new Map<string, UserHabit>();
    for (const h of userHabits) {
      if (h.communityHabitId) {
        const prev = map.get(h.communityHabitId);
        // Prefer active match if duplicates ever existed
        if (!prev || h.active) {
          map.set(h.communityHabitId, h);
        }
      }
    }
    return map;
  }, [userHabits]);

  const visibleUserCommunityHabits = useMemo(
    () =>
      communityHabits.filter(
        (h) => !h.isCovey && (!h.hidden || isAdmin || h.authorId === uid),
      ),
    [communityHabits, isAdmin, uid],
  );

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newHabitInput.trim();
    if (!trimmed) return;
    setMicError('');
    setNewHabitInput('');
    onOpenNewHabit(trimmed);
  };

  const handleToggleMic = async () => {
    setMicError('');

    // If Web Speech API is currently listening, stop it
    if (isListeningSpeech && speechRef.current) {
      speechRef.current.stop();
      setIsListeningSpeech(false);
      return;
    }

    // Try browser Web Speech API first (instant, 0 tokens)
    const win = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    const SpeechCtor = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (SpeechCtor) {
      try {
        const recognition = new SpeechCtor();
        recognition.lang = 'es-MX';
        recognition.interimResults = false;
        recognition.maxAlternatives = 1;
        recognition.onresult = (ev) => {
          const transcript = ev.results?.[0]?.[0]?.transcript?.trim() || '';
          if (transcript) {
            setNewHabitInput((prev) =>
              prev.trim() ? `${prev.trim()} ${transcript}`.slice(0, 80) : transcript.slice(0, 80),
            );
          }
        };
        recognition.onerror = () => {
          setIsListeningSpeech(false);
          setMicError('No se pudo escuchar el micrófono. Revisa el permiso o escríbelo.');
        };
        recognition.onend = () => {
          setIsListeningSpeech(false);
        };
        speechRef.current = recognition;
        setIsListeningSpeech(true);
        recognition.start();
        return;
      } catch {
        setIsListeningSpeech(false);
      }
    }

    // Fallback: record audio and transcribe via free (0-token) endpoint
    if (!navigator.mediaDevices?.getUserMedia) {
      setMicError('Tu navegador no permite usar el micrófono aquí.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      chunksRef.current = [];
      shouldSaveRecRef.current = false;
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setIsRecordingAudio(false);
        if (!shouldSaveRecRef.current || chunksRef.current.length === 0) return;
        setTranscribing(true);
        try {
          const blob = new Blob(chunksRef.current, {
            type: rec.mimeType || 'audio/webm',
          });
          const base64Data = await fileToBase64(blob);
          const res = await apiFetch<{ text?: string; error?: string }>(
            '/api/habits/transcribe-free',
            {
              method: 'POST',
              body: JSON.stringify({
                base64Data,
                mimeType: blob.type || 'audio/webm',
              }),
            },
          );
          if (res.ok && res.data.text) {
            setNewHabitInput(res.data.text.slice(0, 80));
          } else {
            setMicError(res.data.error || 'No se pudo transcribir el dictado.');
          }
        } catch {
          setMicError('Error al transcribir el dictado.');
        } finally {
          setTranscribing(false);
        }
      };
      recorderRef.current = rec;
      rec.start();
      setIsRecordingAudio(true);
    } catch {
      setMicError('Permiso de micrófono denegado.');
    }
  };

  const stopAudioRecording = (save: boolean) => {
    shouldSaveRecRef.current = save;
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    } else {
      setIsRecordingAudio(false);
    }
  };

  const handleToggleCovey = async (seed: (typeof COVEY_HABITS)[number]) => {
    setBusyId(seed.id);
    try {
      const existing = userHabitByCoveyId.get(seed.id);
      if (existing) {
        // Flip active without deleting the habit doc or its history/notes
        await setHabitActiveState(uid, existing.id, !existing.active);
      } else {
        await addHabitToUserList({
          uid,
          existingHabits: userHabits,
          name: seed.name,
          benefit: seed.benefit,
          example: seed.example,
          dimension: seed.dimension,
          frequency: seed.frequency,
          source: 'covey',
          sourceLabel: COVEY_SOURCE_LABEL,
          fixedId: seed.id,
        });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleCommunityHabit = async (item: CommunityHabit) => {
    setBusyId(item.id);
    try {
      const existing = userHabitByCommunityId.get(item.id);
      if (existing) {
        // Flip active without deleting the habit doc or its history/notes
        await setHabitActiveState(uid, existing.id, !existing.active);
      } else {
        await addHabitToUserList({
          uid,
          existingHabits: userHabits,
          name: item.name,
          benefit: item.benefit,
          example: item.example,
          dimension: item.dimension,
          frequency: item.frequency,
          source: 'community',
          sourceLabel: `Compartido por ${item.authorDisplayName}`,
          communityHabitId: item.id,
        });
      }
    } finally {
      setBusyId(null);
    }
  };

  const startEditing = (item: CommunityHabit) => {
    setEditingId(item.id);
    setEditName(item.name);
    setEditBenefit(item.benefit);
    setEditExample(item.example);
    setEditDimension(item.dimension);
    setEditFrequency(item.frequency);
  };

  const saveEdit = async (item: CommunityHabit) => {
    setBusyId(item.id);
    try {
      await updateDoc(doc(db, 'communityHabits', item.id), {
        name: editName.trim().slice(0, 80),
        benefit: editBenefit.trim().slice(0, 300),
        example: editExample.trim().slice(0, 400),
        dimension: editDimension,
        frequency: editFrequency,
        updatedAt: serverTimestamp(),
      });
      setEditingId(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `communityHabits/${item.id}`);
    } finally {
      setBusyId(null);
    }
  };

  const toggleHide = async (item: CommunityHabit) => {
    setBusyId(item.id);
    try {
      await updateDoc(doc(db, 'communityHabits', item.id), {
        hidden: !item.hidden,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `communityHabits/${item.id}`);
    } finally {
      setBusyId(null);
    }
  };

  const withdrawHabit = async (item: CommunityHabit) => {
    setBusyId(item.id);
    try {
      await deleteDoc(doc(db, 'communityHabits', item.id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `communityHabits/${item.id}`);
    } finally {
      setBusyId(null);
    }
  };

  const renderToggleSwitch = (params: {
    checked: boolean;
    disabled: boolean;
    habitName: string;
    onToggle: () => void;
  }) => (
    <button
      type="button"
      role="switch"
      aria-checked={params.checked}
      aria-label={`${params.habitName}: ${params.checked ? 'En mi lista' : 'Agregar'}`}
      disabled={params.disabled}
      onClick={params.onToggle}
      className="inline-flex items-center gap-[10px] min-h-[44px] pr-[6px] rounded-[10px] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5F2D79] disabled:opacity-60 cursor-pointer"
    >
      <span
        className={`relative inline-flex w-[52px] h-[30px] rounded-full p-[3px] transition-colors duration-200 shrink-0 ${
          params.checked ? 'bg-[#D4AF37]' : 'bg-[#CBD5E1]'
        }`}
      >
        <span
          className={`w-[24px] h-[24px] rounded-full bg-[#FFFFFF] shadow-[0_1px_3px_rgba(0,0,0,0.3)] transition-transform duration-200 ${
            params.checked ? 'translate-x-[22px]' : 'translate-x-0'
          }`}
        />
      </span>
      <span className="text-[15px] font-bold text-[#3B2044] select-none">
        {params.checked ? 'En mi lista' : 'Agregar'}
      </span>
    </button>
  );

  return (
    <div className="space-y-[30px] max-w-[920px]">
      <header className="space-y-[6px]">
        <h1 className="text-[40px] leading-tight font-bold text-[#FFFFFF]">
          Comunidad
        </h1>
        <p className="text-[16px] text-[#FFFFFF]">
          Crea hábitos nuevos o activa y desactiva los que quieres ver en Hoy.
        </p>
      </header>

      {/* Top visible create-habit space (0 tokens) */}
      <section className="card-featured p-[20px] sm:p-[24px] space-y-[12px]">
        <div className="flex flex-wrap items-center justify-between gap-[8px]">
          <h2 className="text-[20px] font-bold text-[#3B2044]">
            Crear un hábito nuevo
          </h2>
          <span className="text-[13px] font-bold text-[#5F2D79]">Sin costo de tokens</span>
        </div>

        {isRecordingAudio ? (
          <div className="flex items-center justify-between gap-[10px] p-[10px] rounded-[12px] bg-[#5F2D79] text-[#FFFFFF]">
            <span className="text-[15px] font-bold">Grabando tu hábito...</span>
            <div className="flex items-center gap-[8px]">
              <button
                type="button"
                aria-label="Guardar dictado"
                onClick={() => stopAudioRecording(true)}
                className="btn-gold w-[44px] h-[44px] flex items-center justify-center"
              >
                <Check className="w-5 h-5" />
              </button>
              <button
                type="button"
                aria-label="Cancelar dictado"
                onClick={() => stopAudioRecording(false)}
                className="btn-outline-bronze w-[44px] h-[44px] flex items-center justify-center bg-[#FFFFFF]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleCreateSubmit} className="flex flex-col sm:flex-row gap-[10px]">
            <div className="flex-1 flex items-center gap-[8px]">
              <input
                type="text"
                value={newHabitInput}
                onChange={(e) => setNewHabitInput(e.target.value)}
                placeholder="¿Qué hábito quieres agregar?"
                maxLength={80}
                disabled={transcribing}
                className="flex-1 min-w-0 min-h-[48px] px-[14px] rounded-[12px] border-2 border-[#B08D57] bg-[#FFFFFF] text-[16px] text-[#3B2044] placeholder:text-[#3B2044]/60"
              />
              <button
                type="button"
                onClick={() => void handleToggleMic()}
                disabled={transcribing}
                aria-label={isListeningSpeech ? 'Detener micrófono' : 'Dictar hábito'}
                title={isListeningSpeech ? 'Detener micrófono' : 'Dictar hábito'}
                className={`w-[48px] h-[48px] rounded-[12px] flex items-center justify-center shrink-0 transition-colors ${
                  isListeningSpeech
                    ? 'bg-[#DC2626] text-[#FFFFFF] border-2 border-[#DC2626]'
                    : 'btn-outline-bronze'
                }`}
              >
                {isListeningSpeech ? (
                  <Square className="w-5 h-5 fill-current" />
                ) : (
                  <Mic className="w-5 h-5" />
                )}
              </button>
            </div>
            <button
              type="submit"
              disabled={!newHabitInput.trim() || transcribing}
              className="btn-gold min-h-[48px] px-[22px] inline-flex items-center justify-center gap-[8px] disabled:opacity-50 shrink-0"
            >
              <Plus className="w-5 h-5" />
              <span>{transcribing ? 'Transcribiendo...' : 'Agregar'}</span>
            </button>
          </form>
        )}

        {isListeningSpeech && (
          <p className="text-[14px] font-bold text-[#5F2D79]">
            Escuchando... di el nombre del hábito.
          </p>
        )}
        {micError && (
          <p role="alert" className="text-[14px] font-bold text-[#991B1B]">
            {micError}
          </p>
        )}
      </section>

      {/* First: The 12 habits with "Stephen Covey" */}
      <section className="space-y-[15px]">
        <h2 className="text-[28px] font-bold text-[#FFFFFF]">Stephen Covey</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-[15px]">
          {COVEY_HABITS.map((seed) => {
            const existing = userHabitByCoveyId.get(seed.id);
            const isInList = Boolean(existing?.active);
            return (
              <article
                key={seed.id}
                className="card-surface p-[20px] flex flex-col justify-between gap-[15px]"
              >
                <div className="space-y-[8px]">
                  <h3 className="text-[18px] font-bold text-[#3B2044]">
                    {seed.name}
                  </h3>
                  <p className="text-[15px] text-[#3B2044]">{seed.benefit}</p>
                  <p className="text-[14px] text-[#3B2044]/80">
                    {seed.dimension} · Stephen Covey
                  </p>
                </div>

                <div className="pt-[4px]">
                  {renderToggleSwitch({
                    checked: isInList,
                    disabled: busyId === seed.id,
                    habitName: seed.name,
                    onToggle: () => void handleToggleCovey(seed),
                  })}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Second: User-published habits */}
      <section className="space-y-[15px]">
        <h2 className="text-[28px] font-bold text-[#FFFFFF]">
          Compartidos por la comunidad
        </h2>

        {visibleUserCommunityHabits.length === 0 ? (
          <div className="card-surface p-[25px]">
            <p className="text-[16px] text-[#3B2044]">
              Aún no hay hábitos publicados por usuarios. Cuando agregues un hábito nuevo podrás compartirlo aquí.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-[15px]">
            {visibleUserCommunityHabits.map((item) => {
              const existing = userHabitByCommunityId.get(item.id);
              const isInList = Boolean(existing?.active);
              const isAuthor = item.authorId === uid;
              const isEditing = editingId === item.id;

              return (
                <article
                  key={item.id}
                  className="card-surface p-[20px] flex flex-col justify-between gap-[15px]"
                >
                  {isEditing ? (
                    <div className="space-y-[10px]">
                      <input
                        type="text"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        maxLength={80}
                        className="w-full min-h-[42px] px-[10px] rounded-[10px] border-2 border-[#B08D57]"
                      />
                      <textarea
                        value={editBenefit}
                        onChange={(e) => setEditBenefit(e.target.value)}
                        rows={2}
                        maxLength={300}
                        className="w-full p-[10px] rounded-[10px] border-2 border-[#B08D57]"
                      />
                      <select
                        value={editDimension}
                        onChange={(e) =>
                          setEditDimension(e.target.value as HabitDimension)
                        }
                        className="w-full min-h-[42px] px-[10px] rounded-[10px] border-2 border-[#B08D57] bg-[#FFFFFF]"
                      >
                        <option value="Físico">Físico</option>
                        <option value="Mental">Mental</option>
                        <option value="Espiritual">Espiritual</option>
                        <option value="Social">Social</option>
                      </select>
                      <div className="flex gap-[8px]">
                        <button
                          type="button"
                          onClick={() => void saveEdit(item)}
                          className="btn-gold px-[14px] py-[8px] text-[14px]"
                        >
                          Guardar
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="btn-outline-bronze px-[14px] py-[8px] text-[14px]"
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="space-y-[8px]">
                        <h3 className="text-[18px] font-bold text-[#3B2044]">
                          {item.name}
                        </h3>
                        <p className="text-[15px] text-[#3B2044]">{item.benefit}</p>
                        <p className="text-[14px] text-[#3B2044]/80">
                          {item.dimension} · {item.authorDisplayName}
                          {item.hidden ? ' · Oculto' : ''}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-[10px] pt-[4px]">
                        {renderToggleSwitch({
                          checked: isInList,
                          disabled: busyId === item.id,
                          habitName: item.name,
                          onToggle: () => void handleToggleCommunityHabit(item),
                        })}

                        <div className="flex flex-wrap items-center gap-[8px]">
                          {isAuthor && (
                            <>
                              <button
                                type="button"
                                onClick={() => startEditing(item)}
                                className="btn-outline-bronze px-[14px] py-[8px] text-[14px]"
                              >
                                Editar
                              </button>
                              <button
                                type="button"
                                disabled={busyId === item.id}
                                onClick={() => void withdrawHabit(item)}
                                className="btn-outline-bronze px-[14px] py-[8px] text-[14px]"
                              >
                                Retirar
                              </button>
                            </>
                          )}

                          {isAdmin && (
                            <button
                              type="button"
                              disabled={busyId === item.id}
                              onClick={() => void toggleHide(item)}
                              className="btn-purple-deep px-[14px] py-[8px] text-[14px]"
                            >
                              {item.hidden ? 'Mostrar' : 'Ocultar'}
                            </button>
                          )}
                        </div>
                      </div>
                    </>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
