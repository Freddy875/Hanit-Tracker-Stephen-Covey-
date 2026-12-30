import React, { useState } from 'react';
import { apiFetch } from '../lib/firebase';
import type { ChatFeedback, PaymentSubmission } from '../types';

interface AdminPaymentsViewProps {
  payments: PaymentSubmission[];
  feedbackList: ChatFeedback[];
}

export const AdminPaymentsView: React.FC<AdminPaymentsViewProps> = ({
  payments,
  feedbackList,
}) => {
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const pending = payments.filter((p) => p.status === 'pending');
  const reviewed = payments.filter((p) => p.status !== 'pending');

  const handleDecision = async (
    paymentId: string,
    decision: 'approved' | 'rejected',
  ) => {
    setErrorMsg('');
    setStatusMsg('');
    const rejectionReason = (reasons[paymentId] || '').trim();
    if (decision === 'rejected' && !rejectionReason) {
      setErrorMsg('Escribe el motivo del rechazo antes de rechazar.');
      return;
    }

    setBusyId(paymentId);
    try {
      const res = await apiFetch<{ ok?: boolean; error?: string }>(
        `/api/admin/payments/${encodeURIComponent(paymentId)}/decision`,
        {
          method: 'POST',
          body: JSON.stringify({ decision, rejectionReason }),
        },
      );
      if (!res.ok) {
        setErrorMsg(res.data.error || 'No se pudo aplicar la decisión.');
      } else {
        setStatusMsg(
          decision === 'approved'
            ? 'Pago aprobado: Premium activado por 30 días y captura eliminada.'
            : 'Pago rechazado y captura eliminada.',
        );
      }
    } catch {
      setErrorMsg('Error al conectar con el servidor.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-[30px] max-w-[920px]">
      <header className="space-y-[6px]">
        <h1 className="text-[40px] leading-tight font-bold text-[#FFFFFF]">
          Pagos y comentarios
        </h1>
        <p className="text-[16px] text-[#FFFFFF]">
          Panel de administrador: revisa comprobantes y opiniones de los usuarios.
        </p>
      </header>

      {statusMsg && (
        <p className="p-[15px] rounded-[12px] bg-[#5F2D79] text-[#FFFFFF] border-2 border-[#D4AF37] text-[15px]">
          {statusMsg}
        </p>
      )}
      {errorMsg && (
        <p
          role="alert"
          className="p-[15px] rounded-[12px] bg-[#FFFFFF] text-[#3B2044] border-2 border-[#3B2044] text-[15px] font-bold"
        >
          {errorMsg}
        </p>
      )}

      {/* Pending payments */}
      <section className="space-y-[15px]">
        <h2 className="text-[28px] font-bold text-[#FFFFFF]">
          Pagos pendientes ({pending.length})
        </h2>

        {pending.length === 0 ? (
          <div className="card-surface p-[25px]">
            <p className="text-[16px] text-[#3B2044]">
              No hay pagos pendientes por revisar.
            </p>
          </div>
        ) : (
          <div className="space-y-[20px]">
            {pending.map((p) => (
              <article key={p.id} className="card-featured p-[25px] space-y-[15px]">
                <div className="flex flex-wrap items-center justify-between gap-[10px]">
                  <h3 className="text-[20px] font-bold text-[#3B2044]">
                    {p.userDisplayName}
                  </h3>
                  <span className="text-[16px] font-bold text-[#3B2044]">
                    ${p.amountMxn} MXN · {p.concept}
                  </span>
                </div>

                {p.receiptImageDataUrl && (
                  <div className="rounded-[12px] overflow-hidden border-2 border-[#B08D57] bg-[#FAF6F0] max-w-[420px]">
                    <img
                      src={p.receiptImageDataUrl}
                      alt={`Comprobante de ${p.userDisplayName}`}
                      referrerPolicy="no-referrer"
                      className="w-full h-auto object-contain max-h-[380px]"
                    />
                  </div>
                )}

                <label className="block space-y-[6px]">
                  <span className="text-[14px] font-bold text-[#3B2044]">
                    Motivo (solo si vas a rechazar)
                  </span>
                  <input
                    type="text"
                    value={reasons[p.id] || ''}
                    onChange={(e) =>
                      setReasons((prev) => ({ ...prev, [p.id]: e.target.value }))
                    }
                    placeholder="Ej. La captura no muestra el monto completo"
                    maxLength={300}
                    className="w-full min-h-[44px] px-[12px] rounded-[10px] border-2 border-[#B08D57]"
                  />
                </label>

                <div className="flex flex-wrap gap-[12px]">
                  <button
                    type="button"
                    disabled={busyId === p.id}
                    onClick={() => void handleDecision(p.id, 'approved')}
                    className="btn-gold px-[20px] py-[10px]"
                  >
                    Aprobar (30 días Premium)
                  </button>
                  <button
                    type="button"
                    disabled={busyId === p.id}
                    onClick={() => void handleDecision(p.id, 'rejected')}
                    className="btn-outline-bronze px-[20px] py-[10px]"
                  >
                    Rechazar
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Reviewed history */}
      {reviewed.length > 0 && (
        <section className="card-surface p-[25px] space-y-[12px]">
          <h2 className="text-[22px] font-bold text-[#3B2044]">
            Historial de pagos revisados
          </h2>
          <div className="space-y-[10px]">
            {reviewed.map((p) => (
              <div
                key={p.id}
                className="p-[12px] rounded-[10px] bg-[#FAF6F0] border-2 border-[#B08D57] flex flex-wrap items-center justify-between gap-[10px]"
              >
                <div>
                  <p className="text-[15px] font-bold text-[#3B2044]">
                    {p.userDisplayName} · ${p.amountMxn} MXN
                  </p>
                  {p.rejectionReason && (
                    <p className="text-[14px] text-[#3B2044]">
                      Motivo: {p.rejectionReason}
                    </p>
                  )}
                </div>
                <span className="text-[14px] font-bold text-[#3B2044]">
                  {p.status === 'approved' ? 'Aprobado' : 'Rechazado'}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* User feedback (👍 / 👎 reasons) */}
      <section className="card-surface p-[25px] space-y-[12px]">
        <h2 className="text-[22px] font-bold text-[#3B2044]">
          Comentarios de Me gusta y No me gusta ({feedbackList.length})
        </h2>
        {feedbackList.length === 0 ? (
          <p className="text-[15px] text-[#3B2044]">
            Aún no hay comentarios registrados.
          </p>
        ) : (
          <div className="space-y-[10px]">
            {feedbackList.map((f) => (
              <div
                key={f.id}
                className="p-[14px] rounded-[10px] bg-[#FAF6F0] border-2 border-[#B08D57] space-y-[4px]"
              >
                <p className="text-[15px] font-bold text-[#3B2044]">
                  {f.rating === 'up' ? '👍 Me gusta' : '👎 No me gusta'} ·{' '}
                  {f.source === 'telegram' ? 'Telegram' : 'App'}
                </p>
                {f.messageText && (
                  <p className="text-[14px] text-[#3B2044]/80">
                    Respuesta: “{f.messageText}”
                  </p>
                )}
                <p className="text-[15px] text-[#3B2044]">
                  {f.reason ? `Motivo: ${f.reason}` : 'Sin motivo adicional.'}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
