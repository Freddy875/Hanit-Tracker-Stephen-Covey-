import React, { useRef, useState } from 'react';
import { Copy, Upload } from 'lucide-react';
import {
  PREMIUM_CONCEPT,
  PREMIUM_PRICE_MXN,
  TOKEN_LIMITS,
} from '../../shared/knowledge';
import { compressImageFile, submitPaymentReceipt } from '../lib/firestoreData';
import type {
  AppConfigResponse,
  PaymentSubmission,
  TokenStateClient,
  UserProfile,
} from '../types';

interface PlansViewProps {
  uid: string;
  profile: UserProfile | null;
  config: AppConfigResponse | null;
  tokenState: TokenStateClient | null;
  myPayments: PaymentSubmission[];
}

export const PlansView: React.FC<PlansViewProps> = ({
  uid,
  profile,
  config,
  tokenState,
  myPayments,
}) => {
  const [copiedField, setCopiedField] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadMsg, setUploadMsg] = useState('');
  const [uploadErr, setUploadErr] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const plan = tokenState?.plan || (config?.isAdmin ? 'premium' : profile?.plan || 'free');
  const limits = TOKEN_LIMITS[plan];
  const dailyRemaining = tokenState?.dailyRemaining ?? limits.daily;
  const weeklyRemaining = tokenState?.weeklyRemaining ?? limits.weekly;

  const copyText = async (label: string, val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedField(label);
      setTimeout(() => setCopiedField(''), 1500);
    } catch {
      // Ignore
    }
  };

  const handleReceiptSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadErr('');
    setUploadMsg('');
    setUploading(true);
    try {
      const compressed = await compressImageFile(file, 900, 0.72);
      await submitPaymentReceipt({
        uid,
        userDisplayName: profile?.displayName || 'Usuario',
        receiptImageDataUrl: compressed.dataUrl,
      });
      setUploadMsg(
        'Recibimos tu comprobante. Quedó "En revisión" y te avisaremos en cuanto sea aprobado (0 tokens).',
      );
    } catch {
      setUploadErr('No se pudo subir la captura. Intenta con otra imagen más ligera.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-[25px] max-w-[920px]">
      <header className="space-y-[6px]">
        <h1 className="text-[40px] leading-tight font-bold text-[#FFFFFF]">
          Planes y tokens
        </h1>
        <p className="text-[16px] text-[#FFFFFF]">
          Consulta tu avance de tokens o activa Premium por transferencia bancaria.
        </p>
      </header>

      {/* Current plan & tokens */}
      <section className="p-[25px] rounded-[20px] bg-[#5F2D79] border-2 border-[#D4AF37] space-y-[12px]">
        <div className="flex flex-wrap items-center justify-between gap-[10px]">
          <h2 className="text-[24px] font-bold text-[#FFFFFF]">
            Tu plan actual: {plan === 'premium' ? 'Premium' : 'Gratis'}
          </h2>
          {config?.isAdmin ? (
            <span className="text-[15px] font-bold text-[#D4AF37]">
              Administrador · Permanente
            </span>
          ) : plan === 'premium' && (tokenState?.premiumUntil || profile?.premiumUntil) ? (
            <span className="text-[15px] font-bold text-[#D4AF37]">
              Vigente hasta{' '}
              {new Date(
                tokenState?.premiumUntil || profile?.premiumUntil || '',
              ).toLocaleDateString('es-MX')}
            </span>
          ) : null}
        </div>
        <p className="text-[16px] text-[#FFFFFF] tabular-nums">
          Hoy te quedan <strong>{dailyRemaining} de {limits.daily}</strong> tokens · Esta semana te quedan{' '}
          <strong>{weeklyRemaining} de {limits.weekly}</strong> tokens.
        </p>
        {tokenState?.dailyResetAt && (
          <p className="text-[14px] text-[#D4AF37]">
            Recarga diaria: {new Date(tokenState.dailyResetAt).toLocaleString('es-MX')}
          </p>
        )}
      </section>

      {/* Two plans side by side */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-[20px]">
        <div className="card-surface p-[25px] space-y-[12px]">
          <h2 className="text-[24px] font-bold text-[#3B2044]">Gratis</h2>
          <p className="text-[28px] font-bold text-[#3B2044]">$0 MXN</p>
          <ul className="space-y-[8px] text-[16px] text-[#3B2044]">
            <li>• 10 tokens al día y 40 a la semana</li>
            <li>• Botón “Hoy sí lo hice” siempre gratis</li>
            <li>• Telegram y Microsoft To Do incluidos</li>
            <li>• Comunidad y hábitos ilimitados</li>
          </ul>
        </div>

        <div className="card-featured p-[25px] space-y-[12px]">
          <h2 className="text-[24px] font-bold text-[#3B2044]">Premium</h2>
          <p className="text-[28px] font-bold text-[#3B2044]">
            ${PREMIUM_PRICE_MXN} MXN / 30 días
          </p>
          <ul className="space-y-[8px] text-[16px] text-[#3B2044]">
            <li>• 40 tokens al día y 200 a la semana</li>
            <li>• Pago único por transferencia, sin cobros automáticos</li>
            <li>• Se activa por 30 días al aprobar tu comprobante</li>
          </ul>
        </div>
      </section>

      {/* Token cost table */}
      <section className="card-surface p-[25px] space-y-[10px]">
        <h2 className="text-[22px] font-bold text-[#3B2044]">
          ¿Cuántos tokens usa cada acción?
        </h2>
        <p className="text-[16px] text-[#3B2044]">
          <strong>1 token:</strong> escribir nota, mensaje libre escrito, volver a escribir, o escuchar nota de voz en Telegram.
        </p>
        <p className="text-[16px] text-[#3B2044]">
          <strong>2 tokens:</strong> dictar con micrófono, subir audio o subir foto.
        </p>
        <p className="text-[16px] text-[#3B2044]">
          <strong>0 tokens (siempre gratis):</strong> “Hoy sí lo hice”, escuchar en la app, ver beneficios y ejemplos, agregar o editar hábitos, publicar, Comunidad, copiar, deshacer, calificar, exportar y enviar comprobante.
        </p>
      </section>

      {/* Manual bank transfer + receipt upload */}
      <section className="card-featured p-[25px] space-y-[20px]">
        <h2 className="text-[24px] font-bold text-[#3B2044]">
          Pago por transferencia bancaria
        </h2>

        {!config?.paymentConfigured || !config.paymentDetails ? (
          <p className="text-[16px] text-[#3B2044]">
            <strong>Falta configurar:</strong> aún no están registrados los datos bancarios (PAGO_BANCO, PAGO_CLABE y PAGO_TITULAR) en Secrets.
          </p>
        ) : (
          <div className="space-y-[15px]">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-[12px]">
              {[
                { label: 'Monto', value: `$${PREMIUM_PRICE_MXN} MXN` },
                { label: 'Banco', value: config.paymentDetails.banco },
                { label: 'CLABE', value: config.paymentDetails.clabe },
                { label: 'Titular', value: config.paymentDetails.titular },
                { label: 'Concepto sugerido', value: PREMIUM_CONCEPT },
              ].map((row) => (
                <div
                  key={row.label}
                  className="p-[12px] rounded-[10px] bg-[#FAF6F0] border-2 border-[#B08D57] flex items-center justify-between gap-[10px]"
                >
                  <div className="min-w-0">
                    <p className="text-[13px] font-bold text-[#3B2044]/80">
                      {row.label}
                    </p>
                    <p className="text-[15px] font-bold text-[#3B2044] break-all">
                      {row.value}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyText(row.label, row.value)}
                    aria-label={`Copiar ${row.label}`}
                    className="btn-outline-bronze px-[10px] py-[6px] text-[13px] shrink-0 inline-flex items-center gap-[6px]"
                  >
                    <Copy className="w-4 h-4" />
                    <span>{copiedField === row.label ? 'Copiado' : 'Copiar'}</span>
                  </button>
                </div>
              ))}
            </div>

            <div className="pt-[10px] space-y-[12px]">
              <p className="text-[15px] text-[#3B2044]">
                Al hacer tu transferencia, sube aquí la captura de tu comprobante. La captura se borra después de la revisión.
              </p>
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileRef.current?.click()}
                className="btn-gold px-[22px] py-[12px] inline-flex items-center gap-[10px]"
              >
                <Upload className="w-5 h-5" />
                <span>
                  {uploading ? 'Enviando comprobante...' : 'Subir captura del comprobante'}
                </span>
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void handleReceiptSelect(e)}
              />
            </div>

            {uploadMsg && (
              <p className="p-[12px] rounded-[10px] bg-[#5F2D79] text-[#FFFFFF] text-[15px]">
                {uploadMsg}
              </p>
            )}
            {uploadErr && (
              <p
                role="alert"
                className="p-[12px] rounded-[10px] border-2 border-[#3B2044] bg-[#FAF0F5] text-[#3B2044] text-[15px] font-bold"
              >
                {uploadErr}
              </p>
            )}
          </div>
        )}
      </section>

      {/* User's own payment history */}
      {myPayments.length > 0 && (
        <section className="card-surface p-[25px] space-y-[12px]">
          <h2 className="text-[22px] font-bold text-[#3B2044]">Tus pagos</h2>
          <div className="space-y-[10px]">
            {myPayments.map((p) => (
              <div
                key={p.id}
                className="p-[14px] rounded-[12px] bg-[#FAF6F0] border-2 border-[#B08D57] flex flex-wrap items-center justify-between gap-[10px]"
              >
                <div>
                  <p className="text-[16px] font-bold text-[#3B2044]">
                    ${p.amountMxn} MXN · {p.concept}
                  </p>
                  {p.status === 'rejected' && p.rejectionReason && (
                    <p className="text-[14px] text-[#3B2044]">
                      Motivo: {p.rejectionReason}
                    </p>
                  )}
                </div>
                <span className="text-[15px] font-bold text-[#3B2044]">
                  {p.status === 'pending'
                    ? 'En revisión'
                    : p.status === 'approved'
                      ? 'Aprobado'
                      : 'Rechazado'}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
