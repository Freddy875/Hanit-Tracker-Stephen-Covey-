import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  ExternalLink,
  Hash,
  MessageSquare,
  Pointer,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Unlink,
} from 'lucide-react';
import { apiFetch } from '../lib/firebase';
import type {
  AppConfigResponse,
  TelegramWebhookStatus,
  UserProfile,
} from '../types';

interface TelegramViewProps {
  profile: UserProfile | null;
  config: AppConfigResponse | null;
}

const CODE_TTL_SECONDS = 10 * 60;
const LOGO_SRC = '/assets/aistudio/05_-_Logo_Mis_habitos_367b12d1.png';

function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

const GUIDE_STEPS = [
  {
    step: '1',
    title: '1. Toca un hábito',
    icon: Pointer,
  },
  {
    step: '2',
    title: '2. Cuenta qué hiciste con voz, texto o foto',
    icon: MessageSquare,
  },
  {
    step: '3',
    title: '3. Queda marcado',
    icon: CheckCircle2,
  },
];

const COMMAND_CARDS = [
  { cmd: '/hoy', desc: 'ver y completar mis hábitos' },
  { cmd: '/nuevo', desc: 'agregar un hábito' },
  { cmd: '/premium', desc: 'tener más tokens' },
  { cmd: '/ayuda', desc: 'ver cómo funciona' },
  { cmd: '/start', desc: 'empezar' },
];

const ACTION_BUTTONS = [
  { emoji: '👍', label: 'Me gusta', cost: '' },
  { emoji: '👎', label: 'No me gusta', cost: '' },
  { emoji: '🔊', label: 'Escuchar', cost: '1 token' },
  { emoji: '🔄', label: 'Volver a escribir', cost: '1 token' },
  { emoji: '📋', label: 'Copiar', cost: '' },
  { emoji: '↩️', label: 'Deshacer', cost: '' },
];

export const TelegramView: React.FC<TelegramViewProps> = ({ profile, config }) => {
  // Option 1: Deep link ("Abrir en Telegram")
  const [deepLinkUrl, setDeepLinkUrl] = useState('');
  const [deepLinkExpiresAtMs, setDeepLinkExpiresAtMs] = useState<number>(0);
  const [preparingLink, setPreparingLink] = useState(false);

  // Option 2: 8-digit code ("Generar código")
  const [formattedCode, setFormattedCode] = useState('');
  const [codeDeadlineMs, setCodeDeadlineMs] = useState<number | null>(null);
  const [codeRemainingSeconds, setCodeRemainingSeconds] = useState<number>(0);
  const [copiedCode, setCopiedCode] = useState(false);

  // General state
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // Admin webhook collapsible panel (starts closed)
  const [webhookOpen, setWebhookOpen] = useState(false);
  const [webhookStatus, setWebhookStatus] = useState<TelegramWebhookStatus | null>(null);
  const [webhookLoading, setWebhookLoading] = useState(false);

  const isConnected = Boolean(profile?.telegramConnected);
  const telegramConfigured = Boolean(config?.telegramConfigured);
  const botDisplayName = config?.telegramBotName || 'HABITTRACKERREXFETT_BOT';
  const botDirectUrl = `https://t.me/${botDisplayName}`;

  const prepareDeepLink = useCallback(async () => {
    if (!telegramConfigured || isConnected) return;
    setPreparingLink(true);
    try {
      const res = await apiFetch<{ url?: string; expiresAt?: string; error?: string }>(
        '/api/telegram/link',
        { method: 'POST' },
      );
      if (res.ok && res.data.url) {
        setDeepLinkUrl(res.data.url);
        setDeepLinkExpiresAtMs(Date.now() + 9 * 60 * 1000);
      }
    } catch {
      // Non-fatal: button falls back to generating on click
    } finally {
      setPreparingLink(false);
    }
  }, [telegramConfigured, isConnected]);

  // Pre-fetch one-time deep link so "Abrir en Telegram" works in a single tap without showing the long URL
  useEffect(() => {
    if (!telegramConfigured || isConnected) {
      setDeepLinkUrl('');
      setFormattedCode('');
      setCodeDeadlineMs(null);
      setCodeRemainingSeconds(0);
      return;
    }
    if (!deepLinkUrl || Date.now() >= deepLinkExpiresAtMs) {
      void prepareDeepLink();
    }
  }, [telegramConfigured, isConnected, deepLinkUrl, deepLinkExpiresAtMs, prepareDeepLink]);

  // Live countdown timer for the 8-digit code (10:00 -> 9:59 -> ... -> 0:00)
  useEffect(() => {
    if (!formattedCode || !codeDeadlineMs) return;

    const tick = () => {
      const next = Math.max(0, Math.round((codeDeadlineMs - Date.now()) / 1000));
      setCodeRemainingSeconds(next);
      return next;
    };

    const intervalId = window.setInterval(() => {
      if (tick() <= 0) {
        window.clearInterval(intervalId);
      }
    }, 1000);

    return () => window.clearInterval(intervalId);
  }, [formattedCode, codeDeadlineMs]);

  const handleGenerateCode = async () => {
    setError('');
    setMessage('');
    setLoading(true);
    try {
      const res = await apiFetch<{
        code?: string;
        formattedCode?: string;
        expiresAt?: string;
        error?: string;
      }>('/api/telegram/code', { method: 'POST' });

      if (!res.ok || !res.data.formattedCode) {
        setError(res.data.error || 'No se pudo generar el código.');
      } else {
        setFormattedCode(res.data.formattedCode);
        setCodeDeadlineMs(Date.now() + CODE_TTL_SECONDS * 1000);
        setCodeRemainingSeconds(CODE_TTL_SECONDS);
        setCopiedCode(false);
      }
    } catch {
      setError('No se pudo conectar con el servidor.');
    } finally {
      setLoading(false);
    }
  };

  const handleDisconnect = async () => {
    setError('');
    setMessage('');
    setLoading(true);
    try {
      const res = await apiFetch<{ ok?: boolean; error?: string }>(
        '/api/telegram/disconnect',
        { method: 'POST' },
      );
      if (!res.ok) {
        setError(res.data.error || 'No se pudo desconectar Telegram.');
      } else {
        setFormattedCode('');
        setCodeDeadlineMs(null);
        setCodeRemainingSeconds(0);
        setDeepLinkUrl('');
        setMessage('Telegram quedó desconectado.');
      }
    } catch {
      setError('Error al desconectar.');
    } finally {
      setLoading(false);
    }
  };

  const fetchWebhookStatus = useCallback(async () => {
    if (!config?.isAdmin) return;
    setWebhookLoading(true);
    try {
      const res = await apiFetch<TelegramWebhookStatus>('/api/telegram/webhook-status');
      if (res.ok) {
        setWebhookStatus(res.data);
      }
    } finally {
      setWebhookLoading(false);
    }
  }, [config?.isAdmin]);

  const handleToggleWebhookPanel = () => {
    const next = !webhookOpen;
    setWebhookOpen(next);
    if (next && !webhookStatus) {
      void fetchWebhookStatus();
    }
  };

  const handleRegisterWebhook = async () => {
    setError('');
    setMessage('');
    setWebhookLoading(true);
    try {
      const res = await apiFetch<{
        ok?: boolean;
        webhookUrl?: string;
        error?: string;
      }>('/api/telegram/register-webhook', { method: 'POST' });
      if (!res.ok) {
        setError(res.data.error || 'No se pudo activar el webhook.');
      } else {
        setMessage(`Webhook activado en: ${res.data.webhookUrl}`);
      }
      await fetchWebhookStatus();
    } catch {
      setError('Error al activar el webhook.');
    } finally {
      setWebhookLoading(false);
    }
  };

  const renderBotQrCard = () => (
    <div className="flex flex-col items-center text-center p-[16px] rounded-[16px] bg-[#FAF6F0] border-2 border-[#D4AF37] space-y-[10px]">
      <img
        src="/assets/aistudio/image_d9a22eb8.png"
        alt={`Código QR del bot de Telegram @${botDisplayName}`}
        className="w-[184px] h-[184px] rounded-[14px] object-contain shadow-sm"
      />
      <p className="text-[14px] font-bold text-[#3B2044]">
        Escanea para abrir en Telegram
      </p>
      <a
        href={botDirectUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="text-[13px] font-bold text-[#5F2D79] hover:underline break-all inline-flex items-center gap-[5px]"
      >
        <span>@{botDisplayName}</span>
        <ExternalLink className="w-3.5 h-3.5 shrink-0" />
      </a>
    </div>
  );

  return (
    <div className="space-y-[25px] max-w-[860px]">
      <header className="space-y-[6px]">
        <h1 className="text-[40px] leading-tight font-bold text-[#FFFFFF]">
          Conectar Telegram
        </h1>
        <p className="text-[16px] text-[#FFFFFF]">
          Registra tus hábitos desde Telegram y míralos al instante aquí.
        </p>
      </header>

      {/* Connection card */}
      {!telegramConfigured ? (
        <section className="card-surface p-[25px] grid grid-cols-1 md:grid-cols-[1fr_230px] gap-[24px] items-center">
          <div className="space-y-[12px]">
            <h2 className="text-[22px] font-bold text-[#3B2044]">Falta configurar</h2>
            <p className="text-[16px] text-[#3B2044]">
              Esta sección necesita los Secrets <strong>TELEGRAM_BOT_TOKEN</strong>,{' '}
              <strong>TELEGRAM_BOT_NAME</strong> y{' '}
              <strong>TELEGRAM_WEBHOOK_SECRET</strong> para funcionar. Todo lo demás de la app sigue disponible.
            </p>
          </div>
          {renderBotQrCard()}
        </section>
      ) : (
        <section className="card-featured p-[25px] space-y-[20px]">
          <div className="grid grid-cols-1 md:grid-cols-[1fr_230px] gap-[24px] items-start">
            <div>
              {isConnected ? (
                <div className="space-y-[15px]">
                  <div className="inline-flex items-center gap-[8px] px-[12px] py-[6px] rounded-[10px] bg-[#5F2D79] text-[#FFFFFF] text-[14px] font-bold">
                    <CheckCircle2 className="w-4 h-4 text-[#D4AF37]" />
                    <span>Telegram conectado</span>
                  </div>
                  <h2 className="text-[24px] font-bold text-[#3B2044]">
                    Telegram conectado
                  </h2>
                  <p className="text-[16px] text-[#3B2044]">
                    Bot: <strong>@{botDisplayName}</strong>
                    {profile?.telegramUsername ? ` · Usuario: ${profile.telegramUsername}` : ''}
                  </p>
                  <p className="text-[15px] text-[#3B2044]">
                    Tu conexión es permanente y solo termina si tocas «Desconectar Telegram».
                  </p>
                  <div className="flex flex-wrap gap-[10px]">
                    <a
                      href={botDirectUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn-gold px-[20px] py-[10px] inline-flex items-center gap-[8px]"
                    >
                      <ExternalLink className="w-4 h-4" />
                      <span>Abrir bot en Telegram</span>
                    </a>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => void handleDisconnect()}
                      className="btn-outline-bronze px-[20px] py-[10px] inline-flex items-center gap-[10px]"
                    >
                      <Unlink className="w-5 h-5" />
                      <span>Desconectar Telegram</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-[18px]">
                  <div className="space-y-[6px]">
                    <h2 className="text-[24px] font-bold text-[#3B2044]">
                      Elige cómo conectar
                    </h2>
                    <p className="text-[15px] text-[#3B2044]">
                      Conecta una sola vez. Cuando termines en Telegram, esta pantalla cambiará sola a «Telegram conectado».
                    </p>
                  </div>

                  {/* Option 1: Abrir en Telegram */}
                  <div className="p-[16px] rounded-[14px] bg-[#FAF6F0] border-2 border-[#B08D57]/60 space-y-[10px]">
                    <p className="text-[16px] font-bold text-[#3B2044]">
                      Opción 1: Abrir en Telegram
                    </p>
                    <p className="text-[14px] text-[#3B2044]/85">
                      Abre el bot, presiona <strong>Iniciar</strong> y quedas conectado al instante.
                    </p>
                    {deepLinkUrl && Date.now() < deepLinkExpiresAtMs ? (
                      <a
                        href={deepLinkUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn-gold px-[20px] py-[11px] inline-flex items-center gap-[8px]"
                      >
                        <ExternalLink className="w-4 h-4" />
                        <span>Abrir en Telegram</span>
                      </a>
                    ) : (
                      <button
                        type="button"
                        disabled={preparingLink}
                        onClick={() => void prepareDeepLink()}
                        className="btn-gold px-[20px] py-[11px] inline-flex items-center gap-[8px]"
                      >
                        <ExternalLink className="w-4 h-4" />
                        <span>
                          {preparingLink ? 'Preparando conexión...' : 'Preparar botón Abrir en Telegram'}
                        </span>
                      </button>
                    )}
                  </div>

                  {/* Option 2: Generar código de 8 dígitos */}
                  <div className="p-[16px] rounded-[14px] bg-[#FAF6F0] border-2 border-[#D4AF37] space-y-[12px]">
                    <p className="text-[16px] font-bold text-[#3B2044]">
                      Opción 2: Conectar con código de 8 dígitos
                    </p>
                    <p className="text-[14px] text-[#3B2044]/85">
                      Ideal si estás en computadora. Genera un código y envíaselo al bot <strong>@{botDisplayName}</strong>.
                    </p>

                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => void handleGenerateCode()}
                      className="btn-purple-deep px-[20px] py-[11px] inline-flex items-center gap-[8px]"
                    >
                      <Hash className="w-4 h-4" />
                      <span>
                        {loading
                          ? 'Generando código...'
                          : formattedCode
                            ? 'Generar código nuevo'
                            : 'Generar código'}
                      </span>
                    </button>

                    {formattedCode && (
                      <div className="p-[16px] rounded-[12px] bg-[#FFFFFF] border-2 border-[#D4AF37] space-y-[12px]">
                        <div className="flex flex-wrap items-center justify-between gap-[8px]">
                          <span className="text-[13px] font-bold text-[#3B2044]/80">
                            Tu código de un solo uso
                          </span>
                          <span
                            className={`inline-flex items-center gap-[6px] px-[10px] py-[4px] rounded-[8px] text-[14px] font-bold tabular-nums ${
                              codeRemainingSeconds > 0
                                ? 'bg-[#5F2D79] text-[#FFFFFF]'
                                : 'bg-[#FAF0F5] text-[#3B2044] border border-[#3B2044]'
                            }`}
                          >
                            <Clock className="w-4 h-4 shrink-0" />
                            <span>
                              {codeRemainingSeconds > 0
                                ? `Vence en ${formatCountdown(codeRemainingSeconds)}`
                                : 'Vencido (0:00)'}
                            </span>
                          </span>
                        </div>

                        {codeRemainingSeconds > 0 ? (
                          <>
                            <p
                              aria-label={`Código de conexión ${formattedCode}`}
                              className="text-[32px] sm:text-[38px] font-extrabold tracking-[0.14em] text-[#3B2044] text-center py-[6px] tabular-nums select-all"
                            >
                              {formattedCode}
                            </p>
                            <div className="flex flex-wrap items-center justify-center gap-[10px]">
                              <button
                                type="button"
                                onClick={async () => {
                                  await navigator.clipboard.writeText(formattedCode);
                                  setCopiedCode(true);
                                  setTimeout(() => setCopiedCode(false), 1800);
                                }}
                                className="btn-gold px-[18px] py-[10px] inline-flex items-center gap-[8px]"
                              >
                                <Copy className="w-4 h-4" />
                                <span>{copiedCode ? 'Código copiado' : 'Copiar código'}</span>
                              </button>
                            </div>
                          </>
                        ) : (
                          <p className="text-[14px] text-[#3B2044]">
                            Este código ya venció. Toca <strong>Generar código nuevo</strong> para obtener otro.
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {renderBotQrCard()}
          </div>

          {message && (
            <p className="p-[12px] rounded-[10px] bg-[#5F2D79] text-[#FFFFFF] text-[15px]">
              {message}
            </p>
          )}
          {error && (
            <p
              role="alert"
              className="p-[12px] rounded-[10px] border-2 border-[#3B2044] bg-[#FAF0F5] text-[#3B2044] text-[15px] font-bold"
            >
              {error}
            </p>
          )}
        </section>
      )}

      {/* Visual Guide: 3 steps, Commands, Action buttons, and Code-built Example Conversation */}
      <section className="card-surface p-[25px] space-y-[24px]">
        <div className="space-y-[4px]">
          <h2 className="text-[24px] font-bold text-[#3B2044]">
            Guía rápida de Telegram
          </h2>
          <p className="text-[15px] text-[#3B2044]/85">
            Así de fácil registras tus hábitos desde el chat.
          </p>
        </div>

        {/* 1. Three steps with icons */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-[12px]">
          {GUIDE_STEPS.map((s) => {
            const Icon = s.icon;
            return (
              <div
                key={s.step}
                className="p-[16px] rounded-[14px] bg-[#FAF6F0] border-2 border-[#D4AF37] flex flex-col items-start gap-[10px]"
              >
                <div className="w-[42px] h-[42px] rounded-[12px] bg-[#5F2D79] text-[#D4AF37] flex items-center justify-center shrink-0">
                  <Icon className="w-5 h-5" />
                </div>
                <p className="text-[15px] font-bold text-[#3B2044] leading-snug">
                  {s.title}
                </p>
              </div>
            );
          })}
        </div>

        {/* 2. Small card per command */}
        <div className="space-y-[10px]">
          <h3 className="text-[18px] font-bold text-[#3B2044]">Comandos</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-[10px]">
            {COMMAND_CARDS.map((item) => (
              <div
                key={item.cmd}
                className="p-[14px] rounded-[12px] bg-[#FFFFFF] border-2 border-[#B08D57]/60 space-y-[4px]"
              >
                <p className="text-[16px] font-extrabold text-[#5F2D79] font-mono">
                  {item.cmd}
                </p>
                <p className="text-[14px] text-[#3B2044]">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>

        {/* 3. Buttons with large emoji + label below */}
        <div className="space-y-[10px]">
          <h3 className="text-[18px] font-bold text-[#3B2044]">
            Botones debajo de cada respuesta
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-[10px]">
            {ACTION_BUTTONS.map((btn) => (
              <div
                key={btn.label}
                className="p-[12px] rounded-[12px] bg-[#FAF6F0] border-2 border-[#B08D57]/50 flex flex-col items-center text-center gap-[6px]"
              >
                <span className="text-[28px] leading-none" aria-hidden="true">
                  {btn.emoji}
                </span>
                <span className="text-[13px] font-bold text-[#3B2044] leading-tight">
                  {btn.label}
                </span>
                {btn.cost && (
                  <span className="px-[8px] py-[2px] rounded-[6px] bg-[#5F2D79] text-[#D4AF37] text-[11px] font-bold">
                    {btn.cost}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* 4. Code-built example conversation completing "Ejercicio" */}
        <div className="space-y-[10px]">
          <h3 className="text-[18px] font-bold text-[#3B2044]">
            Ejemplo: completar «Ejercicio»
          </h3>
          <div
            aria-label="Ejemplo de conversación en Telegram completando el hábito Ejercicio"
            className="rounded-[18px] overflow-hidden border-2 border-[#5F2D79] bg-[#FAF6F0] shadow-sm max-w-[460px]"
          >
            {/* Mini Telegram header */}
            <div className="bg-[#5F2D79] px-[14px] py-[10px] flex items-center gap-[10px]">
              <img
                src={LOGO_SRC}
                alt="Mis hábitos"
                className="w-[32px] h-[32px] rounded-full border border-[#D4AF37]"
              />
              <div>
                <p className="text-[14px] font-bold text-[#FFFFFF] leading-tight">
                  Mis hábitos
                </p>
                <p className="text-[12px] text-[#D4AF37] leading-tight">bot</p>
              </div>
            </div>

            {/* Chat messages */}
            <div className="p-[14px] space-y-[10px] text-[14px]">
              {/* Bot habit prompt */}
              <div className="max-w-[88%] space-y-[6px]">
                <div className="bg-[#FFFFFF] text-[#3B2044] border border-[#B08D57]/60 rounded-[14px] rounded-tl-[4px] px-[12px] py-[9px]">
                  <p className="font-bold">🏃 Ejercicio</p>
                  <p className="text-[13px] text-[#3B2044]/85 mt-[2px]">
                    ✍️ Escribe, 🎙️ manda audio o 📷 foto:
                  </p>
                </div>
                <div className="inline-block px-[10px] py-[5px] rounded-[8px] bg-[#D4AF37] text-[#3B2044] text-[12px] font-bold">
                  ✅ Hoy sí lo hice
                </div>
              </div>

              {/* User reply */}
              <div className="flex justify-end">
                <div className="max-w-[85%] bg-[#5F2D79] text-[#FFFFFF] rounded-[14px] rounded-tr-[4px] px-[12px] py-[9px]">
                  <p>Salí a caminar 30 minutos por el parque.</p>
                </div>
              </div>

              {/* Bot confirmation + 6 action buttons */}
              <div className="max-w-[92%] space-y-[6px]">
                <div className="bg-[#FFFFFF] text-[#3B2044] border-2 border-[#D4AF37] rounded-[14px] rounded-tl-[4px] px-[12px] py-[9px]">
                  <p className="font-bold">
                    ✅ Listo, guardé Ejercicio. Te faltan 4.
                  </p>
                  <p className="text-[11px] text-[#3B2044]/70 mt-[4px]">
                    💬 1 token · Te quedan 39 de 40 hoy
                  </p>
                </div>
                <div className="grid grid-cols-6 gap-[4px]">
                  {['👍', '👎', '🔊', '🔄', '📋', '↩️'].map((emoji) => (
                    <span
                      key={emoji}
                      className="py-[5px] rounded-[8px] bg-[#FFFFFF] border border-[#B08D57]/60 text-center text-[14px]"
                    >
                      {emoji}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Admin-only Webhook Section: at the very bottom, collapsed by default */}
      {config?.isAdmin && (
        <section className="card-surface overflow-hidden">
          <button
            type="button"
            onClick={handleToggleWebhookPanel}
            aria-expanded={webhookOpen}
            className="w-full px-[25px] py-[18px] flex items-center justify-between gap-[12px] text-left hover:bg-[#FAF6F0]/70 transition-colors"
          >
            <div className="flex items-center gap-[10px]">
              {webhookStatus?.active ? (
                <ShieldCheck className="w-5 h-5 text-[#15803D] shrink-0" />
              ) : (
                <ShieldAlert className="w-5 h-5 text-[#5F2D79] shrink-0" />
              )}
              <div>
                <h2 className="text-[18px] font-bold text-[#3B2044]">
                  Webhook de Telegram (solo administrador)
                </h2>
                {webhookStatus && (
                  <p className="text-[13px] font-bold text-[#3B2044]/80">
                    Estado:{' '}
                    {webhookStatus.active
                      ? 'Activo'
                      : webhookStatus.error || webhookStatus.lastErrorMessage
                        ? 'Con error'
                        : 'Inactivo'}
                  </p>
                )}
              </div>
            </div>
            {webhookOpen ? (
              <ChevronUp className="w-5 h-5 text-[#3B2044] shrink-0" />
            ) : (
              <ChevronDown className="w-5 h-5 text-[#3B2044] shrink-0" />
            )}
          </button>

          {webhookOpen && (
            <div className="px-[25px] pb-[22px] pt-[6px] border-t border-[#B08D57]/30 space-y-[14px]">
              {webhookLoading && !webhookStatus ? (
                <p className="text-[15px] text-[#3B2044]">Consultando estado en Telegram...</p>
              ) : webhookStatus ? (
                <div className="space-y-[10px] text-[14px] text-[#3B2044]">
                  <div className="flex flex-wrap items-center gap-[10px]">
                    <span
                      className={`px-[10px] py-[4px] rounded-[8px] font-bold text-[13px] ${
                        webhookStatus.active
                          ? 'bg-[#DCFCE7] text-[#166534]'
                          : 'bg-[#FEE2E2] text-[#991B1B]'
                      }`}
                    >
                      {webhookStatus.active ? 'Webhook activo' : 'Webhook inactivo o con falla'}
                    </span>
                    <span className="text-[#3B2044]/80">
                      Mensajes pendientes en cola: <strong>{webhookStatus.pendingUpdateCount}</strong>
                    </span>
                  </div>

                  <p className="break-all">
                    <strong>URL registrada en Telegram:</strong>{' '}
                    {webhookStatus.currentUrl || '(ninguna)'}
                  </p>
                  <p className="break-all">
                    <strong>URL esperada de esta app:</strong> {webhookStatus.expectedUrl}
                  </p>

                  {!webhookStatus.isPreviewUrl &&
                    webhookStatus.currentUrl &&
                    !webhookStatus.matchesExpectedUrl && (
                      <p className="p-[10px] rounded-[10px] bg-[#FEF3C7] text-[#92400E] font-bold">
                        Motivo: el webhook apunta a otra dirección y no coincide con APP_URL.
                      </p>
                    )}

                  {!webhookStatus.currentUrl && (
                    <p className="p-[10px] rounded-[10px] bg-[#FEE2E2] text-[#991B1B] font-bold">
                      Motivo: todavía no hay un webhook registrado en Telegram para este bot.
                    </p>
                  )}

                  {(webhookStatus.error || webhookStatus.lastErrorMessage) && (
                    <p className="p-[10px] rounded-[10px] bg-[#FEE2E2] text-[#991B1B] font-bold break-words">
                      Motivo del fallo: {webhookStatus.error || webhookStatus.lastErrorMessage}
                    </p>
                  )}
                </div>
              ) : null}

              {config.isPreviewUrl ? (
                <p className="text-[14px] text-[#3B2044]/85">
                  Estás en la vista previa de AI Studio. La vista previa nunca cambia el webhook; en la app publicada se verifica y corrige solo al iniciar.
                </p>
              ) : (
                <p className="text-[14px] text-[#3B2044]/85">
                  Al iniciar la app publicada el webhook se verifica y corrige automáticamente. También puedes repararlo aquí:
                </p>
              )}

              <div className="flex flex-wrap gap-[10px]">
                <button
                  type="button"
                  disabled={webhookLoading}
                  onClick={() => void fetchWebhookStatus()}
                  className="btn-outline-bronze px-[16px] py-[9px] text-[14px] inline-flex items-center gap-[8px]"
                >
                  <RefreshCw className={`w-4 h-4 ${webhookLoading ? 'animate-spin' : ''}`} />
                  <span>Comprobar estado</span>
                </button>

                {!config.isPreviewUrl && (
                  <button
                    type="button"
                    disabled={webhookLoading}
                    onClick={() => void handleRegisterWebhook()}
                    className="btn-gold px-[18px] py-[9px] text-[14px]"
                  >
                    Activar o corregir webhook
                  </button>
                )}
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
