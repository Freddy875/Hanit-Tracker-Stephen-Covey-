import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Brain,
  Camera,
  Check,
  Dumbbell,
  Feather,
  GripHorizontal,
  HeartHandshake,
  Lightbulb,
  MessageCircle,
  Mic,
  PenLine,
  Send,
  Upload,
  X,
} from 'lucide-react';
import {
  getCoveyHabitSeed,
  getPeriodKeyForFrequency,
  getTodayDateKey,
  type HabitDimension,
} from '../../shared/knowledge';
import { apiFetch } from '../lib/firebase';
import {
  compressImageFile,
  fileToBase64,
  markHabitDoneFree,
  submitChatFeedback,
} from '../lib/firestoreData';
import type { HabitEntry, NavSection, TokenStateClient, UserHabit } from '../types';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  tokenFooter?: string;
  loggedHabitId?: string;
  candidates?: Array<{ id: string; name: string; dimension: HabitDimension }>;
  pendingNoteForCandidates?: string;
  suggestNewHabit?: boolean;
  noTokensResetAt?: string;
}

interface ChatBubbleProps {
  uid: string;
  habits: UserHabit[];
  entries: HabitEntry[];
  onTokenUpdate: (state: TokenStateClient) => void;
  onNavigate: (section: NavSection) => void;
  onOpenNewHabit: (initialName?: string) => void;
}

export const ChatBubble: React.FC<ChatBubbleProps> = ({
  uid,
  habits,
  entries,
  onTokenUpdate,
  onNavigate,
  onOpenNewHabit,
}) => {
  // Always starts collapsed
  const [isOpen, setIsOpen] = useState(false);

  // Draggable position clamped inside viewport
  const [pos, setPos] = useState<{ x: number; y: number }>(() => ({
    x: typeof window !== 'undefined' ? Math.max(16, window.innerWidth - 84) : 20,
    y: typeof window !== 'undefined' ? Math.max(16, window.innerHeight - 84) : 20,
  }));

  const dragRef = useRef<{
    dragging: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  }>({
    dragging: false,
    moved: false,
    startX: 0,
    startY: 0,
    originX: 0,
    originY: 0,
  });

  const panelRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  const [selectedHabitId, setSelectedHabitId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);

  // Dictation
  const [isRecording, setIsRecording] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const shouldSaveRecRef = useRef(false);

  // Feedback modal inline
  const [feedbackTarget, setFeedbackTarget] = useState<{
    messageId: string;
    rating: 'up' | 'down';
    messageText: string;
  } | null>(null);
  const [feedbackReason, setFeedbackReason] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const todayKey = getTodayDateKey();

  const completedSet = useMemo(() => {
    const set = new Set<string>();
    for (const h of habits) {
      const periodKey = getPeriodKeyForFrequency(h.frequency, todayKey);
      if (entries.some((e) => e.habitId === h.id && e.periodKey === periodKey && e.completed)) {
        set.add(h.id);
      }
    }
    return set;
  }, [habits, entries, todayKey]);

  const orderedHabits = useMemo(() => {
    const pending = habits.filter((h) => !completedSet.has(h.id));
    const done = habits.filter((h) => completedSet.has(h.id));
    return [...pending, ...done];
  }, [habits, completedSet]);

  const selectedHabit = useMemo(
    () => habits.find((h) => h.id === selectedHabitId) || null,
    [habits, selectedHabitId],
  );

  // Clamp position tightly inside viewport (including mobile visualViewport)
  const clampPosition = (x: number, y: number, open: boolean) => {
    const vw = window.visualViewport?.width || window.innerWidth;
    const vh = window.visualViewport?.height || window.innerHeight;
    const margin = 12;
    const w = open
      ? Math.min(panelRef.current?.offsetWidth || 390, vw - margin * 2)
      : 64;
    const h = open
      ? Math.min(panelRef.current?.offsetHeight || 560, vh - margin * 2)
      : 64;
    return {
      x: Math.max(margin, Math.min(x, Math.max(margin, vw - w - margin))),
      y: Math.max(margin, Math.min(y, Math.max(margin, vh - h - margin))),
    };
  };

  useEffect(() => {
    const onResize = () => {
      setPos((prev) => clampPosition(prev.x, prev.y, isOpen));
    };
    window.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.visualViewport?.removeEventListener('resize', onResize);
    };
  }, [isOpen]);

  useEffect(() => {
    setPos((prev) => clampPosition(prev.x, prev.y, isOpen));
  }, [isOpen]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, selectedHabitId]);

  const startDrag = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    dragRef.current = {
      dragging: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      originX: pos.x,
      originY: pos.y,
    };
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture unavailable
    }
  };

  const onPointerDownBubble = (e: React.PointerEvent) => {
    startDrag(e);
  };

  const onPointerDownHeader = (e: React.PointerEvent) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-no-drag="true"], button, a, input, textarea')) {
      return;
    }
    startDrag(e);
  };

  const onPointerMoveDrag = (e: React.PointerEvent) => {
    if (!dragRef.current.dragging) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    if (Math.abs(dx) > 5 || Math.abs(dy) > 5) {
      dragRef.current.moved = true;
    }
    setPos(
      clampPosition(
        dragRef.current.originX + dx,
        dragRef.current.originY + dy,
        isOpen,
      ),
    );
  };

  const onPointerUpDrag = (e: React.PointerEvent, openIfTap = false) => {
    if (!dragRef.current.dragging) return;
    const wasMoved = dragRef.current.moved;
    dragRef.current.dragging = false;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    if (openIfTap && !wasMoved) {
      setIsOpen(true);
    }
  };

  const onPointerCancelDrag = (e: React.PointerEvent) => {
    dragRef.current.dragging = false;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  };

  const handleCloseChat = (e: React.MouseEvent | React.PointerEvent) => {
    e.stopPropagation();
    dragRef.current.dragging = false;
    if (isRecording) stopRecording(false);
    setIsOpen(false);
  };

  const sendPayload = async (payload: {
    mode: 'text' | 'audio' | 'photo';
    text?: string;
    base64Data?: string;
    mimeType?: string;
    labelForUser?: string;
  }) => {
    setSending(true);
    const userBubbleText =
      payload.labelForUser ||
      payload.text ||
      (payload.mode === 'audio' ? 'Audio enviado' : 'Foto enviada');
    const userMsgId = `u_${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      { id: userMsgId, role: 'user', text: userBubbleText },
    ]);

    try {
      const res = await apiFetch<{
        action?: string;
        reply?: string;
        tokenFooter?: string;
        tokenState?: TokenStateClient;
        habitId?: string;
        candidates?: Array<{ id: string; name: string; dimension: HabitDimension }>;
        cleanedNote?: string;
        userTranscript?: string;
        error?: string;
        reason?: string;
      }>('/api/chat', {
        method: 'POST',
        body: JSON.stringify({
          mode: payload.mode,
          text: payload.text,
          base64Data: payload.base64Data,
          mimeType: payload.mimeType,
          selectedHabitId: selectedHabitId || undefined,
        }),
      });

      if (res.status === 402 && res.data.error === 'NO_TOKENS') {
        if (res.data.tokenState) onTokenUpdate(res.data.tokenState);
        setMessages((prev) => [
          ...prev,
          {
            id: `a_${Date.now()}`,
            role: 'assistant',
            text: 'Te quedaste sin tokens por ahora. Aún puedes usar "Hoy sí lo hice".',
            noTokensResetAt:
              res.data.reason === 'weekly_limit'
                ? res.data.tokenState?.weeklyResetAt
                : res.data.tokenState?.dailyResetAt,
          },
        ]);
        return;
      }

      if (!res.ok) {
        setMessages((prev) => [
          ...prev,
          {
            id: `a_${Date.now()}`,
            role: 'assistant',
            text: res.data.error || 'No pude responder. No se cobraron tokens.',
          },
        ]);
        return;
      }

      if (res.data.tokenState) onTokenUpdate(res.data.tokenState);
      if (res.data.action === 'logged') {
        setSelectedHabitId(null);
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: res.data.reply || 'Listo.',
          tokenFooter: res.data.tokenFooter,
          loggedHabitId: res.data.habitId,
          candidates: res.data.candidates,
          pendingNoteForCandidates: res.data.cleanedNote || res.data.userTranscript,
          suggestNewHabit: res.data.action === 'suggest_new',
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: 'Error de conexión. No se cobraron tokens.',
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleSendText = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || sending) return;
    setInput('');
    void sendPayload({ mode: 'text', text: trimmed });
  };

  const handleQuickDoneFree = async (habit: UserHabit) => {
    const periodKey = getPeriodKeyForFrequency(habit.frequency, todayKey);
    const existing = entries.find(
      (e) => e.habitId === habit.id && e.periodKey === periodKey,
    );
    await markHabitDoneFree(uid, habit, existing);
    const remaining = Math.max(
      0,
      habits.length - (completedSet.has(habit.id) ? completedSet.size : completedSet.size + 1),
    );
    setSelectedHabitId(null);
    setMessages((prev) => [
      ...prev,
      {
        id: `a_${Date.now()}`,
        role: 'assistant',
        text: `Listo, marqué ${habit.name}. Te faltan ${remaining}.`,
        loggedHabitId: habit.id,
      },
    ]);
  };

  const handlePickCandidate = async (
    habitId: string,
    note: string,
  ) => {
    setSending(true);
    try {
      const res = await apiFetch<{
        reply?: string;
        habitId?: string;
      }>('/api/chat', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'text',
          text: note,
          selectedHabitId: habitId,
        }),
      });
      if (res.ok) {
        setMessages((prev) => [
          ...prev,
          {
            id: `a_${Date.now()}`,
            role: 'assistant',
            text: res.data.reply || 'Listo, guardado.',
            loggedHabitId: res.data.habitId || habitId,
          },
        ]);
      }
    } finally {
      setSending(false);
    }
  };

  const startRecording = async () => {
    if (!navigator.mediaDevices?.getUserMedia) return;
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
        setIsRecording(false);
        if (!shouldSaveRecRef.current || chunksRef.current.length === 0) return;
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' });
        const base64Data = await fileToBase64(blob);
        await sendPayload({
          mode: 'audio',
          base64Data,
          mimeType: blob.type || 'audio/webm',
          labelForUser: 'Dictado enviado',
        });
      };
      recorderRef.current = rec;
      rec.start();
      setIsRecording(true);
    } catch {
      // Permission denied
    }
  };

  const stopRecording = (save: boolean) => {
    shouldSaveRecRef.current = save;
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') rec.stop();
    else setIsRecording(false);
  };

  const speakFree = (text: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'es-MX';
    window.speechSynthesis.speak(utterance);
  };

  const handleRewrite = async (msg: ChatMessage) => {
    setSending(true);
    try {
      const res = await apiFetch<{
        reply?: string;
        tokenFooter?: string;
        tokenState?: TokenStateClient;
        error?: string;
      }>('/api/chat/rewrite', {
        method: 'POST',
        body: JSON.stringify({ text: msg.text }),
      });
      if (res.ok && res.data.reply) {
        if (res.data.tokenState) onTokenUpdate(res.data.tokenState);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === msg.id
              ? { ...m, text: res.data.reply!, tokenFooter: res.data.tokenFooter }
              : m,
          ),
        );
      }
    } finally {
      setSending(false);
    }
  };

  const handleUndo = async (msg: ChatMessage) => {
    if (!msg.loggedHabitId) return;
    const res = await apiFetch<{ ok?: boolean; habitName?: string }>(
      '/api/habits/uncomplete',
      {
        method: 'POST',
        body: JSON.stringify({ habitId: msg.loggedHabitId }),
      },
    );
    if (res.ok) {
      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: `Desmarqué ${res.data.habitName || 'el hábito'}.`,
        },
      ]);
    }
  };

  const handleCopy = async (msg: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(msg.text);
      setCopiedId(msg.id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // Ignore clipboard error
    }
  };

  const handleSaveFeedback = async (skipReason = false) => {
    if (!feedbackTarget) return;
    await submitChatFeedback({
      uid,
      rating: feedbackTarget.rating,
      reason: skipReason ? '' : feedbackReason,
      messageText: feedbackTarget.messageText,
    });
    setFeedbackTarget(null);
    setFeedbackReason('');
  };

  // --- COLLAPSED BUBBLE ---
  if (!isOpen) {
    return (
      <button
        type="button"
        aria-label="Abrir chat de Mis hábitos (arrastrable)"
        onPointerDown={onPointerDownBubble}
        onPointerMove={onPointerMoveDrag}
        onPointerUp={(e) => onPointerUpDrag(e, true)}
        onPointerCancel={onPointerCancelDrag}
        style={{
          transform: `translate3d(${pos.x}px, ${pos.y}px, 0)`,
          touchAction: 'none',
        }}
        className="fixed top-0 left-0 z-50 w-[64px] h-[64px] rounded-full bg-[#D4AF37] text-[#3B2044] border-2 border-[#3B2044] shadow-[0_4px_10px_rgba(59,32,68,0.45)] flex items-center justify-center hover:bg-[#EBC85C] cursor-grab active:cursor-grabbing select-none"
      >
        <MessageCircle className="w-7 h-7 stroke-[2.2]" />
      </button>
    );
  }

  // --- OPEN DRAGGABLE CHAT WINDOW ---
  return (
    <div
      ref={panelRef}
      style={{
        transform: `translate3d(${pos.x}px, ${pos.y}px, 0)`,
        width: 'min(390px, calc(100vw - 24px))',
        height: 'min(560px, calc(100vh - 24px))',
      }}
      className="fixed top-0 left-0 z-50 flex flex-col rounded-[20px] border-2 border-[#D4AF37] bg-[#FFFFFF] text-[#3B2044] shadow-[0_6px_18px_rgba(59,32,68,0.45)] overflow-hidden"
    >
      {/* Draggable Header */}
      <div
        onPointerDown={onPointerDownHeader}
        onPointerMove={onPointerMoveDrag}
        onPointerUp={(e) => onPointerUpDrag(e, false)}
        onPointerCancel={onPointerCancelDrag}
        style={{ touchAction: 'none' }}
        className="bg-[#5F2D79] text-[#FFFFFF] px-[15px] py-[10px] flex items-center justify-between gap-[10px] cursor-grab active:cursor-grabbing shrink-0 select-none"
      >
        <div className="flex items-center gap-[8px] pointer-events-none">
          <GripHorizontal className="w-5 h-5 text-[#D4AF37]" />
          <span className="text-[16px] font-bold">Chat de Mis hábitos</span>
        </div>
        <button
          type="button"
          data-no-drag="true"
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          onClick={handleCloseChat}
          aria-label="Cerrar chat y regresar a la burbuja"
          title="Cerrar chat"
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-[10px] text-[#FFFFFF] hover:bg-[#3B2044] active:bg-[#3B2044] cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-[15px] space-y-[15px] bg-[#FAF6F0]">
        {/* Today's habits buttons: pending first, then done */}
        <div className="space-y-[8px]">
          <p className="text-[13px] font-bold text-[#3B2044]">
            Toca un hábito o cuéntame qué hiciste:
          </p>
          <div className="flex flex-wrap gap-[8px]">
            {orderedHabits.map((h) => {
              const done = completedSet.has(h.id);
              const active = selectedHabitId === h.id;
              return (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => setSelectedHabitId(active ? null : h.id)}
                  className={`min-h-[38px] px-[12px] py-[6px] rounded-[10px] border-2 text-[13px] font-bold text-left transition-colors ${
                    active
                      ? 'bg-[#3B2044] text-[#FFFFFF] border-[#3B2044]'
                      : done
                        ? 'bg-[#FFFFFF] text-[#3B2044] border-[#D4AF37]'
                        : 'bg-[#FFFFFF] text-[#3B2044] border-[#B08D57]'
                  }`}
                >
                  {done ? '✓ ' : ''}
                  {h.name}
                </button>
              );
            })}
          </div>
        </div>

        {/* Selected habit guide (exact book/summary texts with line icons) */}
        {selectedHabit && (() => {
          const coveySeed = getCoveyHabitSeed(selectedHabit.id);
          const dim = coveySeed?.dimension || selectedHabit.dimension;
          const DimIcon =
            dim === 'Físico'
              ? Dumbbell
              : dim === 'Mental'
                ? Brain
                : dim === 'Social'
                  ? HeartHandshake
                  : Feather;
          return (
            <div className="p-[14px] rounded-[15px] bg-[#FFFFFF] border-2 border-[#D4AF37] space-y-[10px]">
              <div className="flex items-start gap-[8px]">
                <DimIcon className="w-5 h-5 text-[#5F2D79] shrink-0 mt-[2px]" />
                <p className="text-[16px] font-bold text-[#3B2044]">
                  {selectedHabit.name}
                </p>
              </div>
              <div className="flex items-start gap-[8px]">
                <Lightbulb className="w-4 h-4 text-[#5F2D79] shrink-0 mt-[3px]" />
                <p className="text-[14px] text-[#3B2044]">
                  {coveySeed?.benefit || selectedHabit.benefit}
                </p>
              </div>
              {coveySeed ? (
                <>
                  <div className="flex items-start gap-[8px]">
                    <BookOpen className="w-4 h-4 text-[#5F2D79] shrink-0 mt-[3px]" />
                    <p className="text-[14px] text-[#3B2044]/90">
                      <strong>{coveySeed.bookLabel}:</strong> {coveySeed.bookNote}
                    </p>
                  </div>
                  <div className="flex items-start gap-[8px]">
                    <PenLine className="w-4 h-4 text-[#5F2D79] shrink-0 mt-[3px]" />
                    <p className="text-[14px] font-bold text-[#3B2044]">
                      {coveySeed.question} Escribe, manda audio o foto.
                    </p>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-start gap-[8px]">
                    <BookOpen className="w-4 h-4 text-[#5F2D79] shrink-0 mt-[3px]" />
                    <p className="text-[14px] text-[#3B2044]/85">
                      <strong>Ejemplo:</strong> “{selectedHabit.example}”
                    </p>
                  </div>
                  <div className="flex items-start gap-[8px]">
                    <PenLine className="w-4 h-4 text-[#5F2D79] shrink-0 mt-[3px]" />
                    <p className="text-[14px] font-bold text-[#3B2044]">
                      Escribe, manda audio o foto.
                    </p>
                  </div>
                </>
              )}
              <button
                type="button"
                onClick={() => void handleQuickDoneFree(selectedHabit)}
                className="btn-gold px-[14px] py-[8px] text-[14px] inline-flex items-center gap-[6px]"
              >
                <Check className="w-4 h-4" />
                <span>Hoy sí lo hice</span>
              </button>
            </div>
          );
        })()}

        {/* Messages */}
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`flex flex-col ${
              msg.role === 'user' ? 'items-end' : 'items-start'
            } space-y-[6px]`}
          >
            <div
              className={`max-w-[90%] px-[14px] py-[10px] rounded-[14px] text-[15px] ${
                msg.role === 'user'
                  ? 'bg-[#5F2D79] text-[#FFFFFF]'
                  : 'bg-[#FFFFFF] text-[#3B2044] border-2 border-[#B08D57]'
              }`}
            >
              <p>{msg.text}</p>
              {msg.tokenFooter && (
                <p className="mt-[6px] text-[12px] text-[#3B2044]/75">
                  {msg.tokenFooter}
                </p>
              )}

              {msg.candidates && msg.candidates.length > 0 && (
                <div className="mt-[10px] flex flex-wrap gap-[8px]">
                  {msg.candidates.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() =>
                        void handlePickCandidate(
                          c.id,
                          msg.pendingNoteForCandidates || '',
                        )
                      }
                      className="btn-gold px-[12px] py-[6px] text-[13px]"
                    >
                      {c.name}
                    </button>
                  ))}
                </div>
              )}

              {msg.suggestNewHabit && (
                <div className="mt-[10px]">
                  <button
                    type="button"
                    onClick={() => onOpenNewHabit(msg.pendingNoteForCandidates)}
                    className="btn-gold px-[14px] py-[8px] text-[14px]"
                  >
                    Sí, agregar hábito nuevo
                  </button>
                </div>
              )}

              {msg.noTokensResetAt && (
                <div className="mt-[10px] space-y-[8px]">
                  <p className="text-[13px]">
                    Se recargan el{' '}
                    {new Date(msg.noTokensResetAt).toLocaleString('es-MX', {
                      dateStyle: 'short',
                      timeStyle: 'short',
                    })}
                    .
                  </p>
                  <button
                    type="button"
                    onClick={() => onNavigate('planes')}
                    className="btn-gold px-[12px] py-[6px] text-[13px]"
                  >
                    Ver Premium
                  </button>
                </div>
              )}
            </div>

            {/* Required 6 emoji buttons under every assistant response */}
            {msg.role === 'assistant' && (
              <div className="flex items-center gap-[4px]">
                <button
                  type="button"
                  title="Me gusta"
                  aria-label="Me gusta"
                  onClick={() =>
                    setFeedbackTarget({
                      messageId: msg.id,
                      rating: 'up',
                      messageText: msg.text,
                    })
                  }
                  className="min-w-[36px] min-h-[36px] rounded-[8px] hover:bg-[#FFFFFF] text-[16px]"
                >
                  👍
                </button>
                <button
                  type="button"
                  title="No me gusta"
                  aria-label="No me gusta"
                  onClick={() =>
                    setFeedbackTarget({
                      messageId: msg.id,
                      rating: 'down',
                      messageText: msg.text,
                    })
                  }
                  className="min-w-[36px] min-h-[36px] rounded-[8px] hover:bg-[#FFFFFF] text-[16px]"
                >
                  👎
                </button>
                <button
                  type="button"
                  title="Escuchar"
                  aria-label="Escuchar"
                  onClick={() => speakFree(msg.text)}
                  className="min-w-[36px] min-h-[36px] rounded-[8px] hover:bg-[#FFFFFF] text-[16px]"
                >
                  🔊
                </button>
                <button
                  type="button"
                  title="Volver a escribir"
                  aria-label="Volver a escribir"
                  onClick={() => void handleRewrite(msg)}
                  className="min-w-[36px] min-h-[36px] rounded-[8px] hover:bg-[#FFFFFF] text-[16px]"
                >
                  🔄
                </button>
                <button
                  type="button"
                  title={copiedId === msg.id ? 'Copiado' : 'Copiar'}
                  aria-label="Copiar"
                  onClick={() => void handleCopy(msg)}
                  className="min-w-[36px] min-h-[36px] rounded-[8px] hover:bg-[#FFFFFF] text-[16px]"
                >
                  📋
                </button>
                <button
                  type="button"
                  title="Deshacer"
                  aria-label="Deshacer"
                  disabled={!msg.loggedHabitId}
                  onClick={() => void handleUndo(msg)}
                  className="min-w-[36px] min-h-[36px] rounded-[8px] hover:bg-[#FFFFFF] text-[16px] disabled:opacity-40"
                >
                  ↩️
                </button>
              </div>
            )}
          </div>
        ))}

        {/* Optional feedback reason box (0 tokens) */}
        {feedbackTarget && (
          <div className="p-[12px] rounded-[12px] bg-[#FFFFFF] border-2 border-[#D4AF37] space-y-[8px]">
            <p className="text-[14px] font-bold text-[#3B2044]">
              {feedbackTarget.rating === 'up' ? '👍' : '👎'} ¿Por qué? (opcional, 0 tokens)
            </p>
            <input
              type="text"
              value={feedbackReason}
              onChange={(e) => setFeedbackReason(e.target.value)}
              placeholder="Cuéntanos brevemente..."
              maxLength={500}
              className="w-full min-h-[40px] px-[10px] rounded-[8px] border-2 border-[#B08D57] text-[14px]"
            />
            <div className="flex gap-[8px]">
              <button
                type="button"
                onClick={() => void handleSaveFeedback(false)}
                className="btn-gold px-[12px] py-[6px] text-[13px]"
              >
                Enviar
              </button>
              <button
                type="button"
                onClick={() => void handleSaveFeedback(true)}
                className="btn-outline-bronze px-[12px] py-[6px] text-[13px]"
              >
                Omitir
              </button>
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Input bar */}
      <div className="p-[10px] bg-[#FFFFFF] border-t-2 border-[#B08D57]/40 shrink-0">
        {isRecording ? (
          <div className="flex items-center justify-between gap-[8px] p-[8px] rounded-[10px] bg-[#5F2D79] text-[#FFFFFF]">
            <span className="text-[14px] font-bold">Grabando...</span>
            <div className="flex gap-[8px]">
              <button
                type="button"
                aria-label="Guardar dictado"
                onClick={() => stopRecording(true)}
                className="btn-gold w-[44px] h-[44px] flex items-center justify-center"
              >
                <Check className="w-5 h-5" />
              </button>
              <button
                type="button"
                aria-label="Cancelar dictado"
                onClick={() => stopRecording(false)}
                className="btn-outline-bronze w-[44px] h-[44px] flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSendText} className="flex items-center gap-[6px]">
            <button
              type="button"
              disabled={sending}
              onClick={() => void startRecording()}
              aria-label="Dictar"
              className="btn-outline-bronze w-[44px] h-[44px] flex items-center justify-center shrink-0"
            >
              <Mic className="w-5 h-5" />
            </button>
            <button
              type="button"
              disabled={sending}
              onClick={() => audioInputRef.current?.click()}
              aria-label="Subir audio"
              className="btn-outline-bronze w-[44px] h-[44px] flex items-center justify-center shrink-0"
            >
              <Upload className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={sending}
              onClick={() => photoInputRef.current?.click()}
              aria-label="Subir foto"
              className="btn-outline-bronze w-[44px] h-[44px] flex items-center justify-center shrink-0"
            >
              <Camera className="w-4 h-4" />
            </button>
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Cuenta qué hiciste..."
              className="flex-1 min-w-0 min-h-[44px] px-[10px] rounded-[10px] border-2 border-[#B08D57] text-[15px] text-[#3B2044]"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              aria-label="Enviar"
              className="btn-gold w-[44px] h-[44px] flex items-center justify-center shrink-0 disabled:opacity-50"
            >
              <Send className="w-5 h-5" />
            </button>

            <input
              ref={audioInputRef}
              type="file"
              accept="audio/*"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                const base64Data = await fileToBase64(file);
                await sendPayload({
                  mode: 'audio',
                  base64Data,
                  mimeType: file.type || 'audio/mpeg',
                  labelForUser: 'Audio subido',
                });
              }}
            />
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                const compressed = await compressImageFile(file, 1200, 0.78);
                await sendPayload({
                  mode: 'photo',
                  base64Data: compressed.base64,
                  mimeType: compressed.mimeType,
                  labelForUser: 'Foto enviada',
                });
              }}
            />
          </form>
        )}
      </div>
    </div>
  );
};
