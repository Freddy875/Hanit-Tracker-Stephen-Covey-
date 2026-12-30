import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  COVEY_HABITS,
  COVEY_SOURCE_LABEL,
  PREMIUM_CONCEPT,
  PREMIUM_PRICE_MXN,
  buildEntryId,
  getCoveyHabitSeed,
  getPeriodKeyForFrequency,
  getTodayDateKey,
  type HabitDimension,
  type HabitFrequency,
} from '../../shared/knowledge';
import type { HabitEntry, UserHabit } from '../types';
import { apiFetch, db, handleFirestoreError, OperationType } from './firebase';

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export async function ensureUserInitialized(user: User): Promise<void> {
  const userPath = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);
  let profileExists = false;
  let habitsInitialized = false;

  try {
    const snap = await getDoc(userRef);
    profileExists = snap.exists();
    if (profileExists) {
      habitsInitialized = Boolean(snap.data()?.habitsInitialized);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, userPath);
  }

  const displayName = (
    user.displayName ||
    user.email?.split('@')[0] ||
    'Usuario'
  ).slice(0, 100);
  const email = (user.email || '').slice(0, 150);
  const photoURL = (user.photoURL || '').slice(0, 500);

  if (!profileExists) {
    const now = Date.now();
    try {
      await setDoc(userRef, {
        uid: user.uid,
        displayName,
        email,
        photoURL,
        plan: 'free',
        premiumUntil: '',
        tokensDailyUsed: 0,
        tokensDailyResetAt: new Date(now + DAY_MS).toISOString(),
        tokensWeeklyUsed: 0,
        tokensWeeklyResetAt: new Date(now + WEEK_MS).toISOString(),
        habitsInitialized: false,
        telegramConnected: false,
        telegramUsername: '',
        msTodoConnected: false,
        msTodoAccountEmail: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, userPath);
    }
  }

  const habitsCol = collection(db, 'users', user.uid, 'habits');
  if (!habitsInitialized) {
    try {
      const existing = await getDocs(
        query(habitsCol, where('userId', '==', user.uid), limit(1)),
      );
      const batch = writeBatch(db);
      if (existing.empty) {
        for (const h of COVEY_HABITS) {
          const hRef = doc(db, 'users', user.uid, 'habits', h.id);
          batch.set(hRef, {
            id: h.id,
            userId: user.uid,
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
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }
      batch.update(userRef, {
        habitsInitialized: true,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/habits`);
    }
  } else {
    // Sync existing users' 12 Covey habits with latest book/summary examples without touching order, active, notes, or history
    try {
      const existingSnap = await getDocs(
        query(habitsCol, where('userId', '==', user.uid), limit(100)),
      );
      const batch = writeBatch(db);
      let updates = 0;
      for (const docSnap of existingSnap.docs) {
        const seed = getCoveyHabitSeed(docSnap.id);
        if (!seed) continue;
        const data = docSnap.data() as Partial<UserHabit>;
        if (data.benefit !== seed.benefit || data.example !== seed.example) {
          batch.update(docSnap.ref, {
            benefit: seed.benefit,
            example: seed.example,
            updatedAt: serverTimestamp(),
          });
          updates++;
        }
      }
      if (updates > 0) {
        await batch.commit();
      }
    } catch (err) {
      console.warn('Could not sync Covey habit examples:', err);
    }
  }
}

export async function markHabitDoneFree(
  uid: string,
  habit: UserHabit,
  existingEntry?: HabitEntry,
): Promise<void> {
  const dateKey = getTodayDateKey();
  const periodKey = getPeriodKeyForFrequency(habit.frequency, dateKey);
  const entryId = buildEntryId(habit.id, habit.frequency, dateKey);
  const entryPath = `users/${uid}/entries/${entryId}`;
  const entryRef = doc(db, 'users', uid, 'entries', entryId);

  try {
    if (existingEntry) {
      await updateDoc(entryRef, {
        completed: true,
        habitName: habit.name,
        dimension: habit.dimension,
        via: 'app',
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(entryRef, {
        id: entryId,
        userId: uid,
        habitId: habit.id,
        habitName: habit.name,
        dimension: habit.dimension,
        dateKey,
        periodKey,
        completed: true,
        note: '',
        via: 'app',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, entryPath);
  }

  void apiFetch('/api/habits/sync-mstodo', {
    method: 'POST',
    body: JSON.stringify({ habitId: habit.id, completed: true }),
  });
}

export async function updateHabitEntryNote(
  uid: string,
  habit: UserHabit,
  entry: HabitEntry,
  note: string,
): Promise<void> {
  const entryPath = `users/${uid}/entries/${entry.id}`;
  const entryRef = doc(db, 'users', uid, 'entries', entry.id);
  try {
    await updateDoc(entryRef, {
      note: note.trim().slice(0, 2000),
      completed: true,
      habitName: habit.name,
      dimension: habit.dimension,
      via: 'app',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, entryPath);
  }
}

export async function unmarkHabitClient(
  uid: string,
  habit: UserHabit,
  entryId: string,
): Promise<void> {
  const entryPath = `users/${uid}/entries/${entryId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'entries', entryId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, entryPath);
  }

  void apiFetch('/api/habits/sync-mstodo', {
    method: 'POST',
    body: JSON.stringify({ habitId: habit.id, completed: false }),
  });
}

export async function setHabitActiveState(
  uid: string,
  habitId: string,
  active: boolean,
): Promise<void> {
  const path = `users/${uid}/habits/${habitId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'habits', habitId), {
      active,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function swapHabitOrder(
  uid: string,
  habitA: UserHabit,
  habitB: UserHabit,
): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', uid, 'habits', habitA.id), {
      order: habitB.order,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'users', uid, 'habits', habitB.id), {
      order: habitA.order,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/habits`);
  }
}

export async function addHabitToUserList(params: {
  uid: string;
  existingHabits: UserHabit[];
  name: string;
  benefit: string;
  example: string;
  dimension: HabitDimension;
  frequency: HabitFrequency;
  source: 'covey' | 'personal' | 'community';
  sourceLabel: string;
  communityHabitId?: string;
  fixedId?: string;
}): Promise<string> {
  const maxOrder = params.existingHabits.reduce(
    (max, h) => Math.max(max, h.order ?? 0),
    -1,
  );
  const id =
    params.fixedId ||
    `hab_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const path = `users/${params.uid}/habits/${id}`;
  try {
    await setDoc(doc(db, 'users', params.uid, 'habits', id), {
      id,
      userId: params.uid,
      name: params.name.trim().slice(0, 80),
      benefit: params.benefit.trim().slice(0, 300),
      example: params.example.trim().slice(0, 400),
      dimension: params.dimension,
      frequency: params.frequency,
      source: params.source,
      sourceLabel: params.sourceLabel.slice(0, 120),
      communityHabitId: params.communityHabitId || '',
      order: maxOrder + 1,
      active: true,
      msTodoTaskId: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function submitChatFeedback(params: {
  uid: string;
  rating: 'up' | 'down';
  reason: string;
  messageText: string;
}): Promise<void> {
  const id = `fb_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const path = `feedback/${id}`;
  try {
    await setDoc(doc(db, 'feedback', id), {
      id,
      userId: params.uid,
      source: 'app',
      rating: params.rating,
      reason: params.reason.trim().slice(0, 500),
      messageText: params.messageText.trim().slice(0, 500),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function submitPaymentReceipt(params: {
  uid: string;
  userDisplayName: string;
  receiptImageDataUrl: string;
}): Promise<void> {
  const id = `pay_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const path = `payments/${id}`;
  try {
    await setDoc(doc(db, 'payments', id), {
      id,
      userId: params.uid,
      userDisplayName: params.userDisplayName.slice(0, 100),
      amountMxn: PREMIUM_PRICE_MXN,
      concept: PREMIUM_CONCEPT,
      receiptImageDataUrl: params.receiptImageDataUrl.slice(0, 449000),
      status: 'pending',
      rejectionReason: '',
      reviewedAt: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function compressImageFile(
  file: File,
  maxWidth = 1000,
  quality = 0.72,
): Promise<{ dataUrl: string; base64: string; mimeType: string }> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Imagen inválida.'));
    el.src = dataUrl;
  });

  const scale = Math.min(1, maxWidth / Math.max(img.width, img.height, 1));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No se pudo procesar la imagen.');
  ctx.drawImage(img, 0, 0, w, h);

  const outDataUrl = canvas.toDataURL('image/jpeg', quality);
  const base64 = outDataUrl.split(',')[1] || '';
  return { dataUrl: outDataUrl, base64, mimeType: 'image/jpeg' };
}

export async function fileToBase64(file: Blob): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('No se pudo leer el archivo.'));
    reader.readAsDataURL(file);
  });
  return dataUrl.split(',')[1] || '';
}
