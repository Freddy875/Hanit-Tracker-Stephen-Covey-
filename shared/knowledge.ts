export type HabitDimension = 'Físico' | 'Mental' | 'Espiritual' | 'Social';
export type HabitFrequency = 'daily' | 'weekly';
export type HabitSource = 'covey' | 'personal' | 'community';
export type EntryVia = 'app' | 'chat' | 'telegram' | 'mstodo';
export type PlanType = 'free' | 'premium';

export type CoveyBookLabel = 'Del libro' | 'Del resumen';

export interface CoveyHabitSeed {
  id: string;
  order: number;
  name: string;
  dimension: HabitDimension;
  frequency: HabitFrequency;
  benefit: string;
  bookLabel: CoveyBookLabel;
  bookNote: string;
  question: string;
  example: string;
  isCumulativeMission?: boolean;
}

export const DIMENSION_EMOJI: Record<HabitDimension, string> = {
  Físico: '💪',
  Mental: '🧠',
  Espiritual: '🕊️',
  Social: '🤝',
};

export const COVEY_SOURCE_LABEL = 'Basado en el libro de Stephen Covey';

export const TOKEN_LIMITS = {
  free: { daily: 10, weekly: 40 },
  premium: { daily: 40, weekly: 200 },
} as const;

export const PREMIUM_PRICE_MXN = 89;
export const PREMIUM_DURATION_DAYS = 30;
export const PREMIUM_CONCEPT = 'Mis hábitos';

export const COVEY_HABITS: CoveyHabitSeed[] = [
  {
    id: 'covey_01_paradigmas',
    order: 0,
    name: 'Revisar mis paradigmas',
    dimension: 'Espiritual',
    frequency: 'daily',
    benefit: 'Ver las cosas de otra manera y cambiar lo que ya no te ayuda.',
    bookLabel: 'Del libro',
    bookNote:
      'En el metro, a Covey le molestaron unos niños ruidosos. Supo que su mamá acababa de morir y su enojo se volvió compasión.',
    question: '¿Qué ves hoy de otra manera?',
    example:
      'Del libro: En el metro, a Covey le molestaron unos niños ruidosos. Supo que su mamá acababa de morir y su enojo se volvió compasión.\n¿Qué ves hoy de otra manera?',
  },
  {
    id: 'covey_02_depende_de_mi',
    order: 1,
    name: '¿Depende de mí?',
    dimension: 'Espiritual',
    frequency: 'daily',
    benefit: 'Poner tu energía en lo que sí puedes cambiar.',
    bookLabel: 'Del libro',
    bookNote:
      'En un campo de concentración, Viktor Frankl se enfocó en lo único que podía controlar: su mente.',
    question: '¿Qué sí depende de ti hoy?',
    example:
      'Del libro: En un campo de concentración, Viktor Frankl se enfocó en lo único que podía controlar: su mente.\n¿Qué sí depende de ti hoy?',
  },
  {
    id: 'covey_03_mision',
    order: 2,
    name: 'Mi declaración de misión',
    dimension: 'Espiritual',
    frequency: 'daily',
    benefit: 'Tener claro qué quieres y decidir con base en eso.',
    bookLabel: 'Del libro',
    bookNote: 'Imagina tu funeral. ¿Qué te gustaría que dijeran de ti?',
    question: '¿Qué agregas hoy a tu misión?',
    example:
      'Del libro: Imagina tu funeral. ¿Qué te gustaría que dijeran de ti?\n¿Qué agregas hoy a tu misión?',
    isCumulativeMission: true,
  },
  {
    id: 'covey_04_depositos',
    order: 3,
    name: 'Depósitos emocionales',
    dimension: 'Social',
    frequency: 'daily',
    benefit: 'Aumentar la confianza con las personas que quieres.',
    bookLabel: 'Del libro',
    bookNote:
      'Una relación es como una cuenta de banco. Cumplir una promesa es un depósito; lastimar es un retiro.',
    question: '¿Qué depósito hiciste hoy?',
    example:
      'Del libro: Una relación es como una cuenta de banco. Cumplir una promesa es un depósito; lastimar es un retiro.\n¿Qué depósito hiciste hoy?',
  },
  {
    id: 'covey_05_reconocer',
    order: 4,
    name: 'Reconocer una habilidad',
    dimension: 'Social',
    frequency: 'daily',
    benefit: 'Hacer sentir valiosa a otra persona.',
    bookLabel: 'Del libro',
    bookNote:
      'La sinergia nace cuando valoramos lo diferente que aporta cada persona.',
    question: '¿A quién reconociste y por qué?',
    example:
      'Del libro: La sinergia nace cuando valoramos lo diferente que aporta cada persona.\n¿A quién reconociste y por qué?',
  },
  {
    id: 'covey_06_escucha',
    order: 5,
    name: 'Escucha empática',
    dimension: 'Social',
    frequency: 'daily',
    benefit: 'Entender de verdad antes de opinar.',
    bookLabel: 'Del libro',
    bookNote:
      '¿Confiarías en un médico que te receta sin escucharte? Primero hay que comprender.',
    question: '¿A quién escuchaste hoy?',
    example:
      'Del libro: ¿Confiarías en un médico que te receta sin escucharte? Primero hay que comprender.\n¿A quién escuchaste hoy?',
  },
  {
    id: 'covey_07_otra_opinion',
    order: 6,
    name: 'Pedir otra opinión antes de decidir',
    dimension: 'Social',
    frequency: 'daily',
    benefit: 'Encontrar mejores soluciones entre varios.',
    bookLabel: 'Del libro',
    bookNote: 'Con sinergia, uno más uno es más que dos.',
    question: '¿A quién le pediste su opinión?',
    example:
      'Del libro: Con sinergia, uno más uno es más que dos.\n¿A quién le pediste su opinión?',
  },
  {
    id: 'covey_08_confianza_grupo',
    order: 7,
    name: 'Crear confianza en mi grupo',
    dimension: 'Social',
    frequency: 'weekly',
    benefit: 'Trabajar mejor en equipo.',
    bookLabel: 'Del libro',
    bookNote:
      'David Lilienthal dedicó semanas a que su equipo se conociera. Lo criticaron, pero esa confianza dio excelentes resultados.',
    question: '¿Qué hiciste por tu grupo?',
    example:
      'Del libro: David Lilienthal dedicó semanas a que su equipo se conociera. Lo criticaron, pero esa confianza dio excelentes resultados.\n¿Qué hiciste por tu grupo?',
  },
  {
    id: 'covey_09_estar_cuando_necesitan',
    order: 8,
    name: 'Estar cuando me necesitan',
    dimension: 'Social',
    frequency: 'daily',
    benefit: 'Fortalecer tus relaciones.',
    bookLabel: 'Del resumen',
    bookNote: 'A veces, el simple hecho de estar ahí ya es un gran apoyo.',
    question: '¿A quién acompañaste hoy?',
    example:
      'Del resumen: A veces, el simple hecho de estar ahí ya es un gran apoyo.\n¿A quién acompañaste hoy?',
  },
  {
    id: 'covey_10_dar_gracias',
    order: 9,
    name: 'Dar las gracias',
    dimension: 'Social',
    frequency: 'daily',
    benefit: 'Valorar lo que otros hacen por ti.',
    bookLabel: 'Del resumen',
    bookNote:
      'Dar las gracias reconoce el esfuerzo, sobre todo de quien confía poco en sí mismo.',
    question: '¿A quién le diste las gracias?',
    example:
      'Del resumen: Dar las gracias reconoce el esfuerzo, sobre todo de quien confía poco en sí mismo.\n¿A quién le diste las gracias?',
  },
  {
    id: 'covey_11_lectura_cursos',
    order: 10,
    name: 'Lectura y cursos',
    dimension: 'Mental',
    frequency: 'daily',
    benefit: 'Aprender algo nuevo cada día.',
    bookLabel: 'Del libro',
    bookNote:
      'El leñador que se detiene a afilar el hacha corta más árboles. Aprender afila tu mente.',
    question: '¿Qué aprendiste hoy?',
    example:
      'Del libro: El leñador que se detiene a afilar el hacha corta más árboles. Aprender afila tu mente.\n¿Qué aprendiste hoy?',
  },
  {
    id: 'covey_12_ejercicio',
    order: 11,
    name: 'Ejercicio',
    dimension: 'Físico',
    frequency: 'daily',
    benefit: 'Tener más energía y cuidar tu cuerpo.',
    bookLabel: 'Del libro',
    bookNote:
      'Tú eres tu activo más importante. Mover el cuerpo recarga tu energía.',
    question: '¿Qué ejercicio hiciste hoy?',
    example:
      'Del libro: Tú eres tu activo más importante. Mover el cuerpo recarga tu energía.\n¿Qué ejercicio hiciste hoy?',
  },
];

const COVEY_HABIT_MAP = new Map<string, CoveyHabitSeed>(
  COVEY_HABITS.map((h) => [h.id, h]),
);

export function getCoveyHabitSeed(habitId: string): CoveyHabitSeed | undefined {
  return COVEY_HABIT_MAP.get(habitId);
}

export const MEXICO_TZ = 'America/Mexico_City';

/** Returns YYYY-MM-DD in America/Mexico_City timezone */
export function getTodayDateKey(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: MEXICO_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const year = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

/**
 * Returns the week period key ending on Sunday (week_YYYY-MM-DD of that Sunday)
 * so completing a weekly habit keeps it marked done through Sunday and resets Monday.
 */
export function getWeekPeriodKey(dateKey: string = getTodayDateKey()): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const utcDate = new Date(Date.UTC(y, m - 1, d));
  const dayOfWeek = utcDate.getUTCDay(); // 0 = Sunday, 1 = Monday ... 6 = Saturday
  const daysUntilSunday = dayOfWeek === 0 ? 0 : 7 - dayOfWeek;
  utcDate.setUTCDate(utcDate.getUTCDate() + daysUntilSunday);
  const sy = utcDate.getUTCFullYear();
  const sm = String(utcDate.getUTCMonth() + 1).padStart(2, '0');
  const sd = String(utcDate.getUTCDate()).padStart(2, '0');
  return `week_${sy}-${sm}-${sd}`;
}

export function getPeriodKeyForFrequency(
  frequency: HabitFrequency,
  dateKey: string = getTodayDateKey(),
): string {
  return frequency === 'weekly' ? getWeekPeriodKey(dateKey) : dateKey;
}

export function buildEntryId(habitId: string, frequency: HabitFrequency, dateKey?: string): string {
  const period = getPeriodKeyForFrequency(frequency, dateKey);
  return `${habitId}__${period}`.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 128);
}

export function formatMexicanDate(dateKey: string = getTodayDateKey()): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const formatted = new Intl.DateTimeFormat('es-MX', {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

export function formatTokenFooter(params: {
  cost: number;
  icon: '💬' | '🎙️' | '🖼️' | '🔊' | '🔄';
  plan: PlanType;
  remainingDaily: number;
  dailyLimit: number;
}): string {
  const tokenWord = params.cost === 1 ? 'token' : 'tokens';
  const planLabel = params.plan === 'premium' ? '⭐ Premium' : '🆓 Gratis';
  return `${params.icon} ${params.cost} ${tokenWord} · ${planLabel} · quedan ${Math.max(0, params.remainingDaily)} de ${params.dailyLimit} hoy`;
}
