import React, { useMemo, useState } from 'react';
import { formatMexicanDate } from '../../shared/knowledge';
import type { HabitEntry, UserHabit } from '../types';

interface HistoryViewProps {
  habits: UserHabit[];
  entries: HabitEntry[];
}

export const HistoryView: React.FC<HistoryViewProps> = ({ habits, entries }) => {
  const [selectedHabitId, setSelectedHabitId] = useState<string>('all');

  const filtered = useMemo(() => {
    const list = entries
      .filter((e) => e.completed)
      .filter((e) => selectedHabitId === 'all' || e.habitId === selectedHabitId)
      .sort((a, b) => b.dateKey.localeCompare(a.dateKey));
    return list;
  }, [entries, selectedHabitId]);

  const groupedByDate = useMemo(() => {
    const map = new Map<string, HabitEntry[]>();
    for (const entry of filtered) {
      const group = map.get(entry.dateKey) || [];
      group.push(entry);
      map.set(entry.dateKey, group);
    }
    return Array.from(map.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  }, [filtered]);

  return (
    <div className="space-y-[25px] max-w-[920px]">
      <header className="flex flex-wrap items-end justify-between gap-[20px]">
        <div className="space-y-[6px]">
          <h1 className="text-[40px] leading-tight font-bold text-[#FFFFFF]">
            Historial
          </h1>
          <p className="text-[16px] text-[#FFFFFF]">
            Tus hábitos completados y tus notas por fecha.
          </p>
        </div>

        <label className="flex flex-col gap-[6px] min-w-[240px]">
          <span className="text-[14px] font-bold text-[#FFFFFF]">
            Elegir un hábito
          </span>
          <select
            value={selectedHabitId}
            onChange={(e) => setSelectedHabitId(e.target.value)}
            className="min-h-[46px] px-[14px] rounded-[10px] border-2 border-[#D4AF37] bg-[#FFFFFF] text-[#3B2044] text-[16px]"
          >
            <option value="all">Todos los hábitos</option>
            {habits.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
          </select>
        </label>
      </header>

      {groupedByDate.length === 0 ? (
        <div className="card-surface p-[30px] text-center">
          <p className="text-[16px] text-[#3B2044]">
            Todavía no hay registros para mostrar.
          </p>
        </div>
      ) : (
        <div className="space-y-[25px]">
          {groupedByDate.map(([dateKey, dayEntries]) => (
            <section key={dateKey} className="space-y-[12px]">
              <h2 className="text-[20px] font-bold text-[#D4AF37] bg-[#5F2D79] px-[18px] py-[10px] rounded-[12px]">
                {formatMexicanDate(dateKey)}
              </h2>
              <div className="space-y-[12px]">
                {dayEntries.map((entry) => (
                  <article key={entry.id} className="card-completed p-[20px] space-y-[8px]">
                    <div className="flex flex-wrap items-center justify-between gap-[10px]">
                      <h3 className="text-[18px] font-bold text-[#3B2044]">
                        {entry.habitName}
                      </h3>
                      <span className="text-[14px] text-[#3B2044]/80">
                        {entry.dimension}
                      </span>
                    </div>
                    {entry.note ? (
                      <p className="text-[16px] text-[#3B2044] whitespace-pre-line">
                        {entry.note}
                      </p>
                    ) : (
                      <p className="text-[15px] text-[#3B2044]/75">
                        Completado con “Hoy sí lo hice” (sin nota).
                      </p>
                    )}
                  </article>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
};
