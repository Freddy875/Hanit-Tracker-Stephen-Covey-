/**
 * Security Rules Verification Suite (Phase 0 — Dirty Dozen Payloads)
 * Documents and verifies expected PERMISSION_DENIED outcomes for Mis hábitos Firestore rules.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  path: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED';
  payload?: Record<string, unknown>;
}

export const DIRTY_DOZEN_TESTS: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Self-Upgrade Plan on Create',
    path: '/users/userA',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { uid: 'userA', plan: 'premium' },
  },
  {
    id: 2,
    name: 'Self-Upgrade Plan on Update',
    path: '/users/userA',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { plan: 'premium', premiumUntil: '2099-01-01T00:00:00.000Z' },
  },
  {
    id: 3,
    name: 'Client Token Counter Reset',
    path: '/users/userA',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { tokensDailyUsed: 0 },
  },
  {
    id: 4,
    name: 'Cross-User PII Read',
    path: '/users/userB',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Cross-User Habit Write',
    path: '/users/userB/habits/h1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { id: 'h1', userId: 'userB', name: 'Injected' },
  },
  {
    id: 6,
    name: 'Shadow Field Injection on Habit Update',
    path: '/users/userA/habits/h1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { name: 'Ejercicio', isAdmin: true },
  },
  {
    id: 7,
    name: 'ID Poisoning (>128 chars or invalid chars)',
    path: '/users/userA/habits/bad id with spaces',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Self-Approving Payment',
    path: '/payments/pay_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { id: 'pay_1', userId: 'userA', status: 'approved', amountMxn: 89 },
  },
  {
    id: 9,
    name: 'Cross-User Payment List Scraping',
    path: '/payments',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Unverified Admin Email Spoof',
    path: '/payments/pay_2',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { status: 'approved' },
  },
  {
    id: 11,
    name: 'Direct Client Access to Server-Only Collections',
    path: '/msTodoTokens/userA',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Client Timestamp Forgery',
    path: '/users/userA/entries/e1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { createdAt: '1999-01-01T00:00:00Z' },
  },
];
