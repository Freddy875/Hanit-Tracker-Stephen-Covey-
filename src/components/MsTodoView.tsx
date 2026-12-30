import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Copy, Link2, Unlink } from 'lucide-react';
import { apiFetch } from '../lib/firebase';
import type { AppConfigResponse, UserProfile } from '../types';

interface MsTodoViewProps {
  profile: UserProfile | null;
  config: AppConfigResponse | null;
}

export const MsTodoView: React.FC<MsTodoViewProps> = ({ profile, config }) => {
  const [connecting, setConnecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [copiedUri, setCopiedUri] = useState(false);

  const popupRef = useRef<Window | null>(null);
  const pollRef = useRef<number | null>(null);

  const stopPolling = () => {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      if (event.data?.type === 'MS_TODO_OAUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setError('');
        setMessage('Microsoft To Do quedó conectado.');
      } else if (event.data?.type === 'MS_TODO_OAUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setError(event.data.error || 'No se pudo conectar con Microsoft To Do.');
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      stopPolling();
    };
  }, []);

  const handleConnect = async () => {
    setError('');
    setMessage('');
    setConnecting(true);
    try {
      const res = await apiFetch<{ url?: string; error?: string }>(
        '/api/ms-todo/auth-url',
      );
      if (!res.ok || !res.data.url) {
        setConnecting(false);
        setError(res.data.error || 'No se pudo iniciar la conexión.');
        return;
      }

      const popup = window.open(
        res.data.url,
        'ms_todo_oauth',
        'width=600,height=700',
      );
      if (!popup) {
        setConnecting(false);
        setError('Permite las ventanas emergentes en tu navegador para conectar Microsoft To Do.');
        return;
      }
      popupRef.current = popup;
      stopPolling();
      pollRef.current = window.setInterval(() => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
      }, 500);
    } catch {
      setConnecting(false);
      setError('Error al conectar con Microsoft To Do.');
    }
  };

  const handleDisconnect = async () => {
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const res = await apiFetch('/api/ms-todo/disconnect', { method: 'POST' });
      if (res.ok) {
        setMessage('Microsoft To Do quedó desconectado.');
      } else {
        setError('No se pudo desconectar.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-[25px] max-w-[780px]">
      <header className="space-y-[6px]">
        <h1 className="text-[40px] leading-tight font-bold text-[#FFFFFF]">
          Microsoft To Do
        </h1>
        <p className="text-[16px] text-[#FFFFFF]">
          Conecta o desconecta tu cuenta. Para enviar tus hábitos pendientes de hoy, usa el botón en la pantalla Hoy.
        </p>
      </header>

      {!config?.msTodoConfigured ? (
        <section className="card-surface p-[25px] space-y-[12px]">
          <h2 className="text-[22px] font-bold text-[#3B2044]">Falta configurar</h2>
          <p className="text-[16px] text-[#3B2044]">
            Esta sección necesita los Secrets <strong>MS_CLIENT_ID</strong>,{' '}
            <strong>MS_CLIENT_SECRET</strong> y{' '}
            <strong>TOKEN_ENCRYPTION_KEY</strong>. Todo lo demás sigue funcionando normal.
          </p>
        </section>
      ) : (
        <section className="card-featured p-[25px] space-y-[20px]">
          {profile?.msTodoConnected ? (
            <div className="space-y-[15px]">
              <div className="flex items-center gap-[10px]">
                <CheckCircle2 className="w-6 h-6 text-[#5F2D79] shrink-0" />
                <h2 className="text-[24px] font-bold text-[#3B2044]">
                  Conectado a Microsoft To Do
                </h2>
              </div>
              {profile.msTodoAccountEmail && (
                <p className="text-[16px] text-[#3B2044]">
                  Cuenta: <strong>{profile.msTodoAccountEmail}</strong>
                </p>
              )}
              <p className="text-[15px] text-[#3B2044]">
                Tus hábitos pendientes se envían desde la pantalla Hoy a la lista “Mis hábitos” y los cambios se sincronizan automáticamente.
              </p>

              <div className="flex flex-wrap gap-[12px]">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleDisconnect()}
                  className="btn-outline-bronze px-[18px] py-[10px] inline-flex items-center gap-[8px]"
                >
                  <Unlink className="w-5 h-5" />
                  <span>{busy ? 'Desconectando…' : 'Desconectar'}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-[15px]">
              <h2 className="text-[24px] font-bold text-[#3B2044]">
                Estado: No conectado
              </h2>
              <p className="text-[16px] text-[#3B2044]">
                Conecta tu cuenta personal o de trabajo de Microsoft (permisos Tasks.ReadWrite y offline_access).
              </p>
              <button
                type="button"
                disabled={connecting}
                onClick={() => void handleConnect()}
                className="btn-gold px-[22px] py-[12px] inline-flex items-center gap-[10px]"
              >
                <Link2 className="w-5 h-5" />
                <span>{connecting ? 'Conectando…' : 'Conectar Microsoft To Do'}</span>
              </button>
            </div>
          )}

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

      {/* Admin-only redirect URI with copy button (exact same APP_URL + /auth/ms-todo/callback used by authorize & token exchange) */}
      {config?.isAdmin && config.msTodoRedirectUri && (
        <section className="card-surface p-[25px] space-y-[12px]">
          <h2 className="text-[22px] font-bold text-[#3B2044]">
            Dirección de regreso OAuth (solo administrador)
          </h2>
          <p className="text-[15px] text-[#3B2044]">
            Registra exactamente esta dirección en Microsoft Entra ID (plataforma <strong>Web</strong>):
          </p>
          {config.isPreviewUrl && (
            <p className="p-[10px] rounded-[10px] bg-[#FAF6F0] border border-[#D4AF37] text-[14px] text-[#3B2044]">
              Estás en la vista previa. Para la app publicada, abre esta misma sección desde la dirección publicada para copiar su dirección real.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-[10px] p-[12px] rounded-[10px] bg-[#FAF6F0] border-2 border-[#B08D57]">
            <code className="text-[14px] text-[#3B2044] break-all flex-1">
              {config.msTodoRedirectUri}
            </code>
            <button
              type="button"
              onClick={async () => {
                await navigator.clipboard.writeText(config.msTodoRedirectUri!);
                setCopiedUri(true);
                setTimeout(() => setCopiedUri(false), 1500);
              }}
              className="btn-gold px-[14px] py-[8px] text-[14px] inline-flex items-center gap-[6px]"
            >
              <Copy className="w-4 h-4" />
              <span>{copiedUri ? 'Copiada' : 'Copiar'}</span>
            </button>
          </div>
        </section>
      )}
    </div>
  );
};
