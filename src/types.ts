import type {
  EntryVia,
  HabitDimension,
  HabitFrequency,
  HabitSource,
  PlanType,
} from '../shared/knowledge';

export type NavSection =
  | 'hoy'
  | 'comunidad'
  | 'historial'
  | 'telegram'
  | 'mstodo'
  | 'planes'
  | 'cuenta'
  | 'pagos';

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string;
  plan: PlanType;
  premiumUntil: string;
  tokensDailyUsed: number;
  tokensDailyResetAt: string;
  tokensWeeklyUsed: number;
  tokensWeeklyResetAt: string;
  habitsInitialized: boolean;
  telegramConnected: boolean;
  telegramUsername: string;
  msTodoConnected: boolean;
  msTodoAccountEmail: string;
}

export interface UserHabit {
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

export interface HabitEntry {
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

export interface CommunityHabit {
  id: string;
  name: string;
  benefit: string;
  example: string;
  dimension: HabitDimension;
  frequency: HabitFrequency;
  authorId: string;
  authorDisplayName: string;
  isCovey: boolean;
  hidden: boolean;
}

export interface PaymentSubmission {
  id: string;
  userId: string;
  userDisplayName: string;
  amountMxn: number;
  concept: string;
  receiptImageDataUrl: string;
  status: 'pending' | 'approved' | 'rejected';
  rejectionReason: string;
  reviewedAt: string;
  createdAt?: { seconds?: number };
}

export interface ChatFeedback {
  id: string;
  userId: string;
  source: 'app' | 'telegram';
  rating: 'up' | 'down';
  reason: string;
  messageText: string;
  createdAt?: { seconds?: number };
}

export interface TokenStateClient {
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

export interface AppConfigResponse {
  isAdmin: boolean;
  adminConfigured: boolean;
  geminiConfigured: boolean;
  telegramConfigured: boolean;
  telegramBotName: string;
  isPreviewUrl: boolean;
  msTodoConfigured: boolean;
  msTodoRedirectUri?: string;
  appUrl?: string;
  paymentConfigured: boolean;
  paymentDetails: {
    banco: string;
    clabe: string;
    titular: string;
    amountMxn: number;
    concept: string;
  } | null;
  tokenState: TokenStateClient | null;
}

export interface TelegramWebhookStatus {
  configured: boolean;
  isPreviewUrl: boolean;
  active: boolean;
  matchesExpectedUrl: boolean;
  currentUrl: string;
  expectedUrl: string;
  pendingUpdateCount: number;
  lastErrorMessage: string;
  lastErrorDate: string;
  error?: string;
}
