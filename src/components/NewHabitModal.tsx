import React, { useState } from 'react';
import { X } from 'lucide-react';
import type { HabitDimension, HabitFrequency } from '../../shared/knowledge';
import { apiFetch } from '../lib/firebase';
import { addHabitToUserList } from '../lib/firestoreData';
import type { UserHabit } from '../types';

interface NewHabitModalProps {
  uid: string;
  userDisplayName: string;
  existingHabits: UserHabit[];
  initialHabitName?: string;
  onClose: () => void;
}

export const NewHabitModal: React.FC<NewHabitModalProps> = ({
  uid,
  userDisplayName,
  existingHabits,
  initialHabitName = '',
  onClose,
}) => {
  const [step, setStep] = useState<'name' | 'benefit' | 'card'>(
    initialHabitName ? 'benefit' : 'name',
  );
  const [rawHabit, setRawHabit] = useState(initialHabitName);
  const [rawBenefit, setRawBenefit] = useState('');

  // Editable suggested card
  const [name, setName] = useState('');
  const [benefit, setBenefit] = useState('');
  const [dimension, setDimension] = useState<HabitDimension>('Mental');
  const [frequency, setFrequency] = useState<HabitFrequency>('daily');
  const [example, setExample] = useState('');
  const [positiveHint, setPositiveHint] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleRequestSuggestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rawHabit.trim() || !rawBenefit.trim()) return;
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{
        isPositive?: boolean;
        positiveSuggestion?: string;
        name?: string;
        benefit?: string;
        dimension?: HabitDimension;
        frequency?: HabitFrequency;
        example?: string;
        error?: string;
      }>('/api/habits/suggest', {
        method: 'POST',
        body: JSON.stringify({
          rawHabit: rawHabit.trim(),
          benefit: rawBenefit.trim(),
        }),
      });

      if (!res.ok) {
        // Allow manual entry even if Gemini key isn't set yet
        setName(rawHabit.trim().slice(0, 80));
        setBenefit(rawBenefit.trim().slice(0, 300));
        setDimension('Mental');
        setFrequency('daily');
        setExample(`Hoy completé ${rawHabit.trim()}.`);
        setPositiveHint('');
        setStep('card');
        return;
      }

      setName(res.data.name || rawHabit.trim());
      setBenefit(res.data.benefit || rawBenefit.trim());
      setDimension(res.data.dimension || 'Mental');
      setFrequency(res.data.frequency || 'daily');
      setExample(res.data.example || `Hoy hice ${rawHabit.trim()}.`);
      if (res.data.isPositive === false) {
        setPositiveHint(
          'Solo usamos hábitos positivos de "Hoy sí lo hice". Te sugerimos esta versión positiva (puedes editarla):',
        );
      } else {
        setPositiveHint('');
      }
      setStep('card');
    } catch {
      setError('No se pudo conectar para sugerir la tarjeta.');
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async (visibility: 'private' | 'anon' | 'named') => {
    if (!name.trim() || !benefit.trim() || !example.trim()) {
      setError('Completa el nombre, el beneficio y el ejemplo.');
      return;
    }
    setError('');
    setLoading(true);
    try {
      let communityHabitId = '';
      let sourceLabel = 'Personal';

      if (visibility === 'anon' || visibility === 'named') {
        const pub = await apiFetch<{
          allowed?: boolean;
          reason?: string;
          communityHabitId?: string;
          authorDisplayName?: string;
          error?: string;
        }>('/api/community/publish', {
          method: 'POST',
          body: JSON.stringify({
            name: name.trim(),
            benefit: benefit.trim(),
            example: example.trim(),
            dimension,
            frequency,
            publishMode: visibility,
            customDisplayName: userDisplayName,
          }),
        });

        if (pub.status === 422 || pub.data.allowed === false) {
          setError(
            pub.data.reason ||
              'Este hábito no cumple las reglas de la Comunidad.',
          );
          setLoading(false);
          return;
        }
        if (!pub.ok) {
          setError(pub.data.error || 'No se pudo publicar en la Comunidad.');
          setLoading(false);
          return;
        }

        communityHabitId = pub.data.communityHabitId || '';
        sourceLabel = `Compartido por ${pub.data.authorDisplayName || 'Anónimo'}`;
      }

      await addHabitToUserList({
        uid,
        existingHabits,
        name: name.trim(),
        benefit: benefit.trim(),
        example: example.trim(),
        dimension,
        frequency,
        source: visibility === 'private' ? 'personal' : 'community',
        sourceLabel,
        communityHabitId,
      });

      onClose();
    } catch {
      setError('No se pudo guardar el hábito.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-habit-title"
      className="fixed inset-0 z-50 bg-[#3B2044]/75 flex items-center justify-center p-[20px] overflow-y-auto"
    >
      <div className="card-featured w-full max-w-[540px] p-[25px] space-y-[20px] my-auto">
        <div className="flex items-center justify-between gap-[15px]">
          <h2 id="new-habit-title" className="text-[28px] font-bold text-[#3B2044]">
            Agregar hábito nuevo
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="btn-outline-bronze w-[44px] h-[44px] flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {step === 'name' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (rawHabit.trim()) setStep('benefit');
            }}
            className="space-y-[15px]"
          >
            <label className="block space-y-[8px]">
              <span className="text-[16px] font-bold text-[#3B2044]">
                ¿Qué hábito positivo quieres agregar?
              </span>
              <input
                type="text"
                value={rawHabit}
                onChange={(e) => setRawHabit(e.target.value)}
                placeholder="Ej. Caminar con mi perro"
                maxLength={80}
                required
                className="w-full min-h-[46px] px-[14px] rounded-[10px] border-2 border-[#B08D57] text-[16px] text-[#3B2044]"
              />
            </label>
            <p className="text-[14px] text-[#3B2044]/80">
              Solo hábitos positivos, de los que se completan con “Hoy sí lo hice”.
            </p>
            <button
              type="submit"
              disabled={!rawHabit.trim()}
              className="btn-gold w-full px-[20px] py-[12px] disabled:opacity-50"
            >
              Continuar
            </button>
          </form>
        )}

        {step === 'benefit' && (
          <form onSubmit={handleRequestSuggestion} className="space-y-[15px]">
            <p className="text-[15px] text-[#3B2044]">
              Hábito: <strong>{rawHabit}</strong>
            </p>
            <label className="block space-y-[8px]">
              <span className="text-[16px] font-bold text-[#3B2044]">
                ¿Qué beneficio tiene?
              </span>
              <textarea
                value={rawBenefit}
                onChange={(e) => setRawBenefit(e.target.value)}
                placeholder="Ej. Me relaja y los dos hacemos ejercicio."
                rows={3}
                maxLength={300}
                required
                autoFocus
                className="w-full p-[14px] rounded-[10px] border-2 border-[#B08D57] text-[16px] text-[#3B2044]"
              />
            </label>
            <div className="flex gap-[10px]">
              <button
                type="button"
                onClick={() => setStep('name')}
                className="btn-outline-bronze px-[18px] py-[10px]"
              >
                Atrás
              </button>
              <button
                type="submit"
                disabled={loading || !rawBenefit.trim()}
                className="btn-gold flex-1 px-[20px] py-[10px] disabled:opacity-50"
              >
                {loading ? 'Preparando tarjeta...' : 'Ver tarjeta'}
              </button>
            </div>
          </form>
        )}

        {step === 'card' && (
          <div className="space-y-[15px]">
            {positiveHint && (
              <p className="p-[12px] rounded-[10px] bg-[#FAF6F0] border-2 border-[#D4AF37] text-[14px] text-[#3B2044]">
                {positiveHint}
              </p>
            )}

            <label className="block space-y-[6px]">
              <span className="text-[14px] font-bold text-[#3B2044]">Nombre</span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={80}
                className="w-full min-h-[44px] px-[12px] rounded-[10px] border-2 border-[#B08D57] text-[16px]"
              />
            </label>

            <label className="block space-y-[6px]">
              <span className="text-[14px] font-bold text-[#3B2044]">Beneficio</span>
              <textarea
                value={benefit}
                onChange={(e) => setBenefit(e.target.value)}
                rows={2}
                maxLength={300}
                className="w-full p-[12px] rounded-[10px] border-2 border-[#B08D57] text-[16px]"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-[12px]">
              <label className="block space-y-[6px]">
                <span className="text-[14px] font-bold text-[#3B2044]">Dimensión</span>
                <select
                  value={dimension}
                  onChange={(e) => setDimension(e.target.value as HabitDimension)}
                  className="w-full min-h-[44px] px-[12px] rounded-[10px] border-2 border-[#B08D57] text-[16px] bg-[#FFFFFF]"
                >
                  <option value="Físico">Físico</option>
                  <option value="Mental">Mental</option>
                  <option value="Espiritual">Espiritual</option>
                  <option value="Social">Social</option>
                </select>
              </label>

              <label className="block space-y-[6px]">
                <span className="text-[14px] font-bold text-[#3B2044]">Frecuencia</span>
                <select
                  value={frequency}
                  onChange={(e) => setFrequency(e.target.value as HabitFrequency)}
                  className="w-full min-h-[44px] px-[12px] rounded-[10px] border-2 border-[#B08D57] text-[16px] bg-[#FFFFFF]"
                >
                  <option value="daily">Diario</option>
                  <option value="weekly">Semanal</option>
                </select>
              </label>
            </div>

            <label className="block space-y-[6px]">
              <span className="text-[14px] font-bold text-[#3B2044]">
                Ejemplo de respuesta
              </span>
              <textarea
                value={example}
                onChange={(e) => setExample(e.target.value)}
                rows={2}
                maxLength={400}
                className="w-full p-[12px] rounded-[10px] border-2 border-[#B08D57] text-[16px]"
              />
            </label>

            {error && (
              <p
                role="alert"
                className="p-[12px] rounded-[10px] border-2 border-[#3B2044] bg-[#FAF0F5] text-[#3B2044] text-[14px] font-bold"
              >
                {error}
              </p>
            )}

            <div className="space-y-[10px] pt-[6px]">
              <button
                type="button"
                disabled={loading}
                onClick={() => void handleSave('private')}
                className="btn-gold w-full px-[18px] py-[10px]"
              >
                Solo para mí
              </button>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-[10px]">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void handleSave('anon')}
                  className="btn-outline-bronze px-[14px] py-[10px] text-[15px]"
                >
                  Publicar anónimo
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void handleSave('named')}
                  className="btn-purple-deep px-[14px] py-[10px] text-[15px]"
                >
                  Publicar con mi nombre
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
