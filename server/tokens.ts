import {
  TOKEN_LIMITS,
  formatTokenFooter,
  type PlanType,
} from '../shared/knowledge.ts';
import { adminDb, FieldValue } from './firebaseAdmin.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export interface TokenState {
  plan: PlanType;
  isAdmin: boolean;
  premiumUntil: string;
  dailyUsed: number;
  dailyLimit: number;
  dailyRemaining: number;
  dailyResetAt: string;
  weeklyUsed: number;
  weeklyLimit: number;
  weeklyRemaining: number;
  weeklyResetAt: string;
}

function normalizeTokenState(
  data: Record<string, unknown> | undefined,
  isAdmin: boolean,
): TokenState {
  const now = Date.now();

  let plan: PlanType = data?.plan === 'premium' ? 'premium' : 'free';
  let premiumUntil = typeof data?.premiumUntil === 'string' ? data.premiumUntil : '';

  if (isAdmin) {
    plan = 'premium';
  } else if (plan === 'premium' && premiumUntil) {
    const expMs = Date.parse(premiumUntil);
    if (Number.isNaN(expMs) || expMs <= now) {
      plan = 'free';
      premiumUntil = '';
    }
  }

  let dailyResetAt =
    typeof data?.tokensDailyResetAt === 'string' && data.tokensDailyResetAt
      ? data.tokensDailyResetAt
      : new Date(now + DAY_MS).toISOString();
  let dailyUsed =
    typeof data?.tokensDailyUsed === 'number' ? data.tokensDailyUsed : 0;

  if (Date.parse(dailyResetAt) <= now || Number.isNaN(Date.parse(dailyResetAt))) {
    dailyUsed = 0;
    dailyResetAt = new Date(now + DAY_MS).toISOString();
  }

  let weeklyResetAt =
    typeof data?.tokensWeeklyResetAt === 'string' && data.tokensWeeklyResetAt
      ? data.tokensWeeklyResetAt
      : new Date(now + WEEK_MS).toISOString();
  let weeklyUsed =
    typeof data?.tokensWeeklyUsed === 'number' ? data.tokensWeeklyUsed : 0;

  if (Date.parse(weeklyResetAt) <= now || Number.isNaN(Date.parse(weeklyResetAt))) {
    weeklyUsed = 0;
    weeklyResetAt = new Date(now + WEEK_MS).toISOString();
  }

  const limits = TOKEN_LIMITS[plan];
  return {
    plan,
    isAdmin,
    premiumUntil,
    dailyUsed,
    dailyLimit: limits.daily,
    dailyRemaining: Math.max(0, limits.daily - dailyUsed),
    dailyResetAt,
    weeklyUsed,
    weeklyLimit: limits.weekly,
    weeklyRemaining: Math.max(0, limits.weekly - weeklyUsed),
    weeklyResetAt,
  };
}

export async function getUserTokenState(
  uid: string,
  isAdmin: boolean,
): Promise<TokenState> {
  const userRef = adminDb.collection('users').doc(uid);
  const snap = await userRef.get();
  const data = snap.exists ? (snap.data() as Record<string, unknown>) : undefined;
  return normalizeTokenState(data, isAdmin);
}

export async function checkCanSpendTokens(
  uid: string,
  cost: number,
  isAdmin: boolean,
): Promise<{ allowed: boolean; state: TokenState; reason?: string }> {
  const state = await getUserTokenState(uid, isAdmin);
  if (cost <= 0) {
    return { allowed: true, state };
  }
  if (state.dailyRemaining < cost) {
    return {
      allowed: false,
      state,
      reason: 'daily_limit',
    };
  }
  if (state.weeklyRemaining < cost) {
    return {
      allowed: false,
      state,
      reason: 'weekly_limit',
    };
  }
  return { allowed: true, state };
}

/**
 * Charges tokens transactionally AFTER Gemini succeeds.
 * Never called if Gemini fails.
 */
export async function chargeUserTokens(
  uid: string,
  cost: number,
  isAdmin: boolean,
  icon: '💬' | '🎙️' | '🖼️' | '🔊' | '🔄',
): Promise<{ state: TokenState; footer: string }> {
  const userRef = adminDb.collection('users').doc(uid);

  const nextState = await adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(userRef);
    const data = snap.exists ? (snap.data() as Record<string, unknown>) : undefined;
    const current = normalizeTokenState(data, isAdmin);

    const updatedDailyUsed = current.dailyUsed + cost;
    const updatedWeeklyUsed = current.weeklyUsed + cost;

    const patch: Record<string, unknown> = {
      tokensDailyUsed: updatedDailyUsed,
      tokensDailyResetAt: current.dailyResetAt,
      tokensWeeklyUsed: updatedWeeklyUsed,
      tokensWeeklyResetAt: current.weeklyResetAt,
      updatedAt: FieldValue.serverTimestamp(),
    };

    if (!isAdmin && data?.plan === 'premium' && current.plan === 'free') {
      patch.plan = 'free';
      patch.premiumUntil = '';
    }

    if (snap.exists) {
      tx.update(userRef, patch);
    }

    return {
      ...current,
      dailyUsed: updatedDailyUsed,
      dailyRemaining: Math.max(0, current.dailyLimit - updatedDailyUsed),
      weeklyUsed: updatedWeeklyUsed,
      weeklyRemaining: Math.max(0, current.weeklyLimit - updatedWeeklyUsed),
    };
  });

  const footer = formatTokenFooter({
    cost,
    icon,
    plan: nextState.plan,
    remainingDaily: nextState.dailyRemaining,
    dailyLimit: nextState.dailyLimit,
  });

  return { state: nextState, footer };
}
