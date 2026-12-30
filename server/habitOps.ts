import {
  COVEY_HABITS,
  COVEY_SOURCE_LABEL,
  buildEntryId,
  getCoveyHabitSeed,
  getPeriodKeyForFrequency,
  getTodayDateKey,
  type EntryVia,
  type HabitDimension,
  type HabitFrequency,
  type HabitSource,
} from '../shared/knowledge.ts';
import { adminDb, FieldValue } from './firebaseAdmin.ts';

export interface ServerHabit {
  id: string;
  userId: string;
  name: string;
  benefit: string;
  example: string;
  dimension: HabitDimension;
  frequency: HabitFrequency;
  source: HabitSource;
  sourceLabel: string;
  communityHabitId: string;
  order: number;
  active: boolean;
  msTodoTaskId: string;
}

export interface ServerEntry {
  id: string;
  userId: string;
  habitId: string;
  habitName: string;
  dimension: HabitDimension;
  dateKey: string;
  periodKey: string;
  completed: boolean;
  note: string;
  via: EntryVia;
}

async function syncExistingCoveyHabitsServer(
  userRef: FirebaseFirestore.DocumentReference,
): Promise<void> {
  const snap = await userRef.collection('habits').get();
  if (snap.empty) return;
  const batch = adminDb.batch();
  let updates = 0;
  for (const docSnap of snap.docs) {
    const seed = getCoveyHabitSeed(docSnap.id);
    if (!seed) continue;
    const data = docSnap.data() as Partial<ServerHabit>;
    if (data.benefit !== seed.benefit || data.example !== seed.example) {
      batch.update(docSnap.ref, {
        benefit: seed.benefit,
        example: seed.example,
        updatedAt: FieldValue.serverTimestamp(),
      });
      updates++;
    }
  }
  if (updates > 0) {
    await batch.commit();
  }
}

export async function ensureDefaultCoveyHabitsServer(uid: string): Promise<void> {
  const userRef = adminDb.collection('users').doc(uid);
  const userSnap = await userRef.get();
  if (userSnap.exists && userSnap.data()?.habitsInitialized) {
    await syncExistingCoveyHabitsServer(userRef);
    return;
  }

  const habitsSnap = await userRef.collection('habits').limit(1).get();
  if (!habitsSnap.empty) {
    await syncExistingCoveyHabitsServer(userRef);
    if (userSnap.exists) {
      await userRef.update({
        habitsInitialized: true,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
    return;
  }

  const batch = adminDb.batch();
  for (const h of COVEY_HABITS) {
    const hRef = userRef.collection('habits').doc(h.id);
    batch.set(hRef, {
      id: h.id,
      userId: uid,
      name: h.name,
      benefit: h.benefit,
      example: h.example,
      dimension: h.dimension,
      frequency: h.frequency,
      source: 'covey',
      sourceLabel: COVEY_SOURCE_LABEL,
      communityHabitId: '',
      order: h.order,
      active: true,
      msTodoTaskId: '',
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
  }
  if (userSnap.exists) {
    batch.update(userRef, {
      habitsInitialized: true,
      updatedAt: FieldValue.serverTimestamp(),
    });
  }
  await batch.commit();
}

export async function getActiveHabitsWithStatus(uid: string): Promise<{
  dateKey: string;
  habits: Array<ServerHabit & { completed: boolean; note: string; entryId: string }>;
  completedCount: number;
  totalCount: number;
}> {
  const dateKey = getTodayDateKey();
  const userRef = adminDb.collection('users').doc(uid);

  const habitsSnap = await userRef.collection('habits').where('active', '==', true).get();
  const habits = habitsSnap.docs
    .map((d) => d.data() as ServerHabit)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  const entryIds = habits.map((h) => buildEntryId(h.id, h.frequency, dateKey));
  const entryMap = new Map<string, ServerEntry>();

  if (entryIds.length > 0) {
    const entryRefs = entryIds.map((id) => userRef.collection('entries').doc(id));
    const entrySnaps = await adminDb.getAll(...entryRefs);
    for (const snap of entrySnaps) {
      if (snap.exists) {
        const data = snap.data() as ServerEntry;
        entryMap.set(snap.id, data);
      }
    }
  }

  const items = habits.map((h) => {
    const entryId = buildEntryId(h.id, h.frequency, dateKey);
    const entry = entryMap.get(entryId);
    return {
      ...h,
      completed: Boolean(entry?.completed),
      note: entry?.note || '',
      entryId,
    };
  });

  const completedCount = items.filter((i) => i.completed).length;
  return {
    dateKey,
    habits: items,
    completedCount,
    totalCount: items.length,
  };
}

export async function completeHabitServer(params: {
  uid: string;
  habitId: string;
  note: string;
  via: EntryVia;
  appendIfMission?: boolean;
}): Promise<{
  habit: ServerHabit;
  entryId: string;
  note: string;
  remainingPendingCount: number;
  completedCount: number;
  totalCount: number;
}> {
  const { uid, habitId, via } = params;
  const dateKey = getTodayDateKey();
  const userRef = adminDb.collection('users').doc(uid);
  const habitRef = userRef.collection('habits').doc(habitId);
  const habitSnap = await habitRef.get();
  if (!habitSnap.exists) {
    throw new Error('HABIT_NOT_FOUND');
  }
  const habit = habitSnap.data() as ServerHabit;
  const periodKey = getPeriodKeyForFrequency(habit.frequency, dateKey);
  const entryId = buildEntryId(habit.id, habit.frequency, dateKey);
  const entryRef = userRef.collection('entries').doc(entryId);
  const existingEntry = await entryRef.get();

  let finalNote = (params.note || '').trim().slice(0, 2000);
  const isMission =
    habit.id === 'covey_03_mision' ||
    habit.name.toLowerCase().includes('declaración de misión');

  if (
    isMission &&
    params.appendIfMission !== false &&
    existingEntry.exists &&
    finalNote
  ) {
    const prevNote = ((existingEntry.data() as ServerEntry).note || '').trim();
    if (prevNote && !prevNote.includes(finalNote)) {
      finalNote = `${prevNote}\n${finalNote}`.slice(0, 2000);
    }
  }

  if (existingEntry.exists) {
    await entryRef.update({
      completed: true,
      note: finalNote,
      habitName: habit.name,
      dimension: habit.dimension,
      via,
      updatedAt: FieldValue.serverTimestamp(),
    });
  } else {
    await entryRef.set({
      id: entryId,
      userId: uid,
      habitId: habit.id,
      habitName: habit.name,
      dimension: habit.dimension,
      dateKey,
      periodKey,
      completed: true,
      note: finalNote,
      via,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  const status = await getActiveHabitsWithStatus(uid);
  return {
    habit,
    entryId,
    note: finalNote,
    remainingPendingCount: Math.max(0, status.totalCount - status.completedCount),
    completedCount: status.completedCount,
    totalCount: status.totalCount,
  };
}

export async function uncompleteHabitServer(params: {
  uid: string;
  habitId: string;
}): Promise<{ habit: ServerHabit; entryId: string }> {
  const { uid, habitId } = params;
  const dateKey = getTodayDateKey();
  const userRef = adminDb.collection('users').doc(uid);
  const habitSnap = await userRef.collection('habits').doc(habitId).get();
  if (!habitSnap.exists) {
    throw new Error('HABIT_NOT_FOUND');
  }
  const habit = habitSnap.data() as ServerHabit;
  const entryId = buildEntryId(habit.id, habit.frequency, dateKey);
  const entryRef = userRef.collection('entries').doc(entryId);
  const existingEntry = await entryRef.get();
  if (existingEntry.exists) {
    await entryRef.delete();
  }
  return { habit, entryId };
}

export async function addCustomHabitServer(params: {
  uid: string;
  name: string;
  benefit: string;
  example: string;
  dimension: HabitDimension;
  frequency: HabitFrequency;
  source?: HabitSource;
  sourceLabel?: string;
  communityHabitId?: string;
}): Promise<ServerHabit> {
  const userRef = adminDb.collection('users').doc(params.uid);
  const existingSnap = await userRef.collection('habits').get();
  const maxOrder = existingSnap.docs.reduce((acc, doc) => {
    const o = (doc.data()?.order as number | undefined) ?? 0;
    return Math.max(acc, o);
  }, -1);

  const id = `hab_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const habit: ServerHabit = {
    id,
    userId: params.uid,
    name: params.name.trim().slice(0, 80),
    benefit: params.benefit.trim().slice(0, 300),
    example: params.example.trim().slice(0, 400),
    dimension: params.dimension,
    frequency: params.frequency,
    source: params.source || 'personal',
    sourceLabel: (params.sourceLabel || 'Personal').slice(0, 120),
    communityHabitId: params.communityHabitId || '',
    order: maxOrder + 1,
    active: true,
    msTodoTaskId: '',
  };

  await userRef.collection('habits').doc(id).set({
    ...habit,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  return habit;
}
