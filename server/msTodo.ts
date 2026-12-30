import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { getTodayDateKey } from '../shared/knowledge.ts';
import { adminDb, FieldValue } from './firebaseAdmin.ts';
import {
  completeHabitServer,
  getActiveHabitsWithStatus,
  uncompleteHabitServer,
  type ServerHabit,
} from './habitOps.ts';

const MS_AUTHORIZE_URL =
  'https://login.microsoftonline.com/common/oauth2/v2.0/authorize';
const MS_TOKEN_URL =
  'https://login.microsoftonline.com/common/oauth2/v2.0/token';
const MS_GRAPH_BASE = 'https://graph.microsoft.com/v1.0';
const MS_SCOPE = 'Tasks.ReadWrite offline_access User.Read';
const LIST_NAME = 'Mis hábitos';

export const MS_STATE_COOKIE_NAME = 'ms_todo_oauth_nonce';

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;

interface PendingMsOAuthState {
  uid: string;
  nonceHash: string;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __msTodoPendingStates?: Map<string, PendingMsOAuthState>;
};
const pendingStates = (globalStore.__msTodoPendingStates ??= new Map());

export function hasConfiguredAppUrl(): boolean {
  const raw = (process.env['APP_URL'] || '')
    .trim()
    .replace(/^["']+|["']+$/g, '')
    .trim();
  return Boolean(raw);
}

export function getAppUrl(): string {
  const raw = (process.env['APP_URL'] || 'http://localhost:3000')
    .trim()
    .replace(/^["']+|["']+$/g, '')
    .trim();
  return raw.replace(/\/+$/, '');
}

export function getMsTodoRedirectUri(): string {
  return `${getAppUrl()}/auth/ms-todo/callback`;
}

export function isMsTodoConfigured(): boolean {
  return Boolean(
    (process.env['MS_CLIENT_ID'] || '').trim() &&
      (process.env['MS_CLIENT_SECRET'] || '').trim() &&
      (process.env['TOKEN_ENCRYPTION_KEY'] || '').trim(),
  );
}

function getEncryptionKey(): Buffer {
  const raw = (process.env['TOKEN_ENCRYPTION_KEY'] || '').trim();
  if (!raw) {
    throw new Error('TOKEN_ENCRYPTION_KEY_MISSING');
  }
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

function encryptText(plain: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`;
}

function decryptText(payload: string): string {
  const key = getEncryptionKey();
  const parts = payload.split('.');
  if (parts.length !== 3) throw new Error('INVALID_ENCRYPTED_PAYLOAD');
  const iv = Buffer.from(parts[0], 'base64');
  const tag = Buffer.from(parts[1], 'base64');
  const data = Buffer.from(parts[2], 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function computeClientState(uid: string): string {
  return crypto
    .createHmac('sha256', getEncryptionKey())
    .update(`mstodo:${uid}`)
    .digest('hex')
    .slice(0, 32);
}

export function createMsOAuthState(uid: string): { state: string; nonce: string } {
  const now = Date.now();
  for (const [k, v] of pendingStates.entries()) {
    if (v.expiresAt <= now) pendingStates.delete(k);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldest = pendingStates.keys().next().value;
    if (!oldest) break;
    pendingStates.delete(oldest);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    uid,
    nonceHash: sha256Hex(nonce),
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

export function consumeMsOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
): string | null {
  if (!incomingState || !cookieNonce) return null;
  const entry = pendingStates.get(incomingState);
  if (!entry) return null;
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return null;

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  if (
    expectedBuf.length !== actualBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, actualBuf)
  ) {
    return null;
  }
  return entry.uid;
}

export function buildMsAuthorizeUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: (process.env['MS_CLIENT_ID'] || '').trim(),
    response_type: 'code',
    redirect_uri: getMsTodoRedirectUri(),
    response_mode: 'query',
    scope: MS_SCOPE,
    state,
  });
  return `${MS_AUTHORIZE_URL}?${params.toString()}`;
}

export function renderOAuthCallbackHtml(success: boolean, errorMessage?: string): string {
  const payload = success
    ? { type: 'MS_TODO_OAUTH_SUCCESS' }
    : { type: 'MS_TODO_OAUTH_ERROR', error: errorMessage || 'No se pudo conectar Microsoft To Do' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const text = success
    ? 'Conexión con Microsoft To Do completada. Esta ventana se cerrará sola.'
    : 'No se pudo completar la conexión. Puedes cerrar esta ventana e intentar de nuevo.';

  return `<!doctype html>
<html lang="es-MX">
  <head><meta charset="utf-8" /><title>Microsoft To Do — Mis hábitos</title></head>
  <body style="font-family: Arial, Helvetica, sans-serif; background:#5F2D79; color:#FFFFFF; display:flex; align-items:center; justify-content:center; min-height:100vh; margin:0; text-align:center; padding:20px;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${text}</p>
  </body>
</html>`;
}

interface StoredMsTokenDoc {
  userId: string;
  encryptedAccessToken: string;
  encryptedRefreshToken: string;
  expiresAt: number;
  listId: string;
  subscriptionId: string;
  subscriptionExpiresAt: number;
  accountEmail: string;
}

async function graphFetch<T>(
  accessToken: string,
  urlPath: string,
  init?: RequestInit,
): Promise<{ ok: boolean; status: number; data: T | null }> {
  const url = urlPath.startsWith('http') ? urlPath : `${MS_GRAPH_BASE}${urlPath}`;
  const resp = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  let data: T | null = null;
  const text = await resp.text();
  if (text) {
    try {
      data = JSON.parse(text) as T;
    } catch {
      data = null;
    }
  }
  return { ok: resp.ok, status: resp.status, data };
}

async function refreshMsAccessToken(
  uid: string,
  docData: StoredMsTokenDoc,
): Promise<string> {
  if (docData.expiresAt > Date.now() + 60_000) {
    return decryptText(docData.encryptedAccessToken);
  }
  const refreshToken = decryptText(docData.encryptedRefreshToken);
  const resp = await fetch(MS_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: (process.env['MS_CLIENT_ID'] || '').trim(),
      client_secret: (process.env['MS_CLIENT_SECRET'] || '').trim(),
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      scope: MS_SCOPE,
    }),
  });
  const tokenJson = (await resp.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
  };
  if (!resp.ok || !tokenJson.access_token) {
    throw new Error(tokenJson.error || 'MS_TOKEN_REFRESH_FAILED');
  }

  const nextExpiresAt = Date.now() + (tokenJson.expires_in || 3600) * 1000;
  await adminDb
    .collection('msTodoTokens')
    .doc(uid)
    .update({
      encryptedAccessToken: encryptText(tokenJson.access_token),
      encryptedRefreshToken: encryptText(tokenJson.refresh_token || refreshToken),
      expiresAt: nextExpiresAt,
      updatedAt: FieldValue.serverTimestamp(),
    });
  return tokenJson.access_token;
}

async function getValidMsContext(uid: string): Promise<{
  accessToken: string;
  docData: StoredMsTokenDoc;
} | null> {
  if (!isMsTodoConfigured()) return null;
  const snap = await adminDb.collection('msTodoTokens').doc(uid).get();
  if (!snap.exists) return null;
  const docData = snap.data() as StoredMsTokenDoc;
  const accessToken = await refreshMsAccessToken(uid, docData);
  return { accessToken, docData };
}

async function ensureMisHabitosList(accessToken: string, existingListId?: string): Promise<string> {
  if (existingListId) {
    const check = await graphFetch<{ id: string }>(
      accessToken,
      `/me/todo/lists/${encodeURIComponent(existingListId)}`,
    );
    if (check.ok && check.data?.id) return check.data.id;
  }

  const listsRes = await graphFetch<{ value?: Array<{ id: string; displayName: string }> }>(
    accessToken,
    '/me/todo/lists',
  );
  const found = listsRes.data?.value?.find(
    (l) => l.displayName.trim().toLowerCase() === LIST_NAME.toLowerCase(),
  );
  if (found) return found.id;

  const created = await graphFetch<{ id: string }>(accessToken, '/me/todo/lists', {
    method: 'POST',
    body: JSON.stringify({ displayName: LIST_NAME }),
  });
  if (!created.ok || !created.data?.id) {
    throw new Error('MS_TODO_CREATE_LIST_FAILED');
  }
  return created.data.id;
}

export async function ensureMsTodoSubscription(
  uid: string,
  accessToken: string,
  listId: string,
  existingSubId?: string,
  existingExpiresAt?: number,
): Promise<void> {
  const now = Date.now();
  // Renew when within 12 hours of expiration (Graph To Do subscriptions max ~4230 minutes)
  if (existingSubId && existingExpiresAt && existingExpiresAt > now + 12 * 60 * 60 * 1000) {
    return;
  }

  const expirationIso = new Date(now + 48 * 60 * 60 * 1000).toISOString();

  if (existingSubId) {
    const renew = await graphFetch<{ id: string; expirationDateTime: string }>(
      accessToken,
      `/subscriptions/${encodeURIComponent(existingSubId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ expirationDateTime: expirationIso }),
      },
    );
    if (renew.ok && renew.data?.expirationDateTime) {
      await adminDb.collection('msTodoTokens').doc(uid).update({
        subscriptionExpiresAt: Date.parse(renew.data.expirationDateTime),
        updatedAt: FieldValue.serverTimestamp(),
      });
      return;
    }
  }

  // Create new change notification subscription
  const appUrl = getAppUrl();
  if (!appUrl.startsWith('https://')) return;

  const created = await graphFetch<{ id: string; expirationDateTime: string }>(
    accessToken,
    '/subscriptions',
    {
      method: 'POST',
      body: JSON.stringify({
        changeType: 'updated,created',
        notificationUrl: `${appUrl}/api/ms-todo/webhook`,
        resource: `/me/todo/lists/${listId}/tasks`,
        expirationDateTime: expirationIso,
        clientState: `${uid}:${computeClientState(uid)}`,
      }),
    },
  );
  if (created.ok && created.data?.id) {
    await adminDb.collection('msTodoTokens').doc(uid).update({
      subscriptionId: created.data.id,
      subscriptionExpiresAt: Date.parse(created.data.expirationDateTime),
      updatedAt: FieldValue.serverTimestamp(),
    });
  }
}

export async function exchangeMsCodeAndSave(uid: string, code: string): Promise<void> {
  const resp = await fetch(MS_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: (process.env['MS_CLIENT_ID'] || '').trim(),
      client_secret: (process.env['MS_CLIENT_SECRET'] || '').trim(),
      grant_type: 'authorization_code',
      code,
      redirect_uri: getMsTodoRedirectUri(),
      scope: MS_SCOPE,
    }),
  });

  const tokenData = (await resp.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
  };
  if (!resp.ok || !tokenData.access_token || !tokenData.refresh_token) {
    throw new Error(tokenData.error || 'MS_TOKEN_EXCHANGE_FAILED');
  }

  const meRes = await graphFetch<{ mail?: string; userPrincipalName?: string }>(
    tokenData.access_token,
    '/me',
  );
  const accountEmail = meRes.data?.mail || meRes.data?.userPrincipalName || '';
  const listId = await ensureMisHabitosList(tokenData.access_token);

  const tokenDoc: StoredMsTokenDoc = {
    userId: uid,
    encryptedAccessToken: encryptText(tokenData.access_token),
    encryptedRefreshToken: encryptText(tokenData.refresh_token),
    expiresAt: Date.now() + (tokenData.expires_in || 3600) * 1000,
    listId,
    subscriptionId: '',
    subscriptionExpiresAt: 0,
    accountEmail,
  };

  await adminDb.collection('msTodoTokens').doc(uid).set({
    ...tokenDoc,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  await adminDb.collection('users').doc(uid).update({
    msTodoConnected: true,
    msTodoAccountEmail: accountEmail.slice(0, 150),
    updatedAt: FieldValue.serverTimestamp(),
  });

  try {
    await ensureMsTodoSubscription(uid, tokenData.access_token, listId);
  } catch (err) {
    console.warn('MS Graph subscription setup skipped:', err);
  }
}

export async function disconnectMsTodo(uid: string): Promise<void> {
  try {
    const ctx = await getValidMsContext(uid);
    if (ctx?.docData.subscriptionId) {
      await graphFetch(
        ctx.accessToken,
        `/subscriptions/${encodeURIComponent(ctx.docData.subscriptionId)}`,
        { method: 'DELETE' },
      );
    }
  } catch {
    // Best-effort unsubscribe
  }
  await adminDb.collection('msTodoTokens').doc(uid).delete();
  await adminDb.collection('users').doc(uid).update({
    msTodoConnected: false,
    msTodoAccountEmail: '',
    updatedAt: FieldValue.serverTimestamp(),
  });
}

/**
 * Sends today's pending habits to Microsoft To Do list "Mis hábitos" (habit name ONLY).
 * Reuses the single task per habit (reactivating it with today's due date instead of duplicating).
 */
export async function sendPendingHabitsToMsTodo(uid: string): Promise<{
  sentCount: number;
  listName: string;
}> {
  const ctx = await getValidMsContext(uid);
  if (!ctx) throw new Error('MS_TODO_NOT_CONNECTED');

  const listId = await ensureMisHabitosList(ctx.accessToken, ctx.docData.listId);
  if (listId !== ctx.docData.listId) {
    await adminDb.collection('msTodoTokens').doc(uid).update({
      listId,
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  const { dateKey, habits } = await getActiveHabitsWithStatus(uid);
  const pending = habits.filter((h) => !h.completed);
  const dueDateTime = {
    dateTime: `${dateKey}T23:59:00`,
    timeZone: 'America/Mexico_City',
  };

  let sentCount = 0;

  for (const habit of pending) {
    let taskId = habit.msTodoTaskId;

    if (taskId) {
      const updated = await graphFetch<{ id: string }>(
        ctx.accessToken,
        `/me/todo/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            title: habit.name,
            status: 'notStarted',
            dueDateTime,
          }),
        },
      );
      if (updated.ok) {
        sentCount++;
        continue;
      }
      // If deleted in To Do (404), recreate cleanly without deleting habit
      taskId = '';
    }

    const created = await graphFetch<{ id: string }>(
      ctx.accessToken,
      `/me/todo/lists/${encodeURIComponent(listId)}/tasks`,
      {
        method: 'POST',
        body: JSON.stringify({
          title: habit.name,
          status: 'notStarted',
          dueDateTime,
        }),
      },
    );

    if (created.ok && created.data?.id) {
      await adminDb
        .collection('users')
        .doc(uid)
        .collection('habits')
        .doc(habit.id)
        .update({
          msTodoTaskId: created.data.id,
          updatedAt: FieldValue.serverTimestamp(),
        });
      sentCount++;
    }
  }

  try {
    await ensureMsTodoSubscription(
      uid,
      ctx.accessToken,
      listId,
      ctx.docData.subscriptionId,
      ctx.docData.subscriptionExpiresAt,
    );
  } catch {
    // Non-fatal
  }

  return { sentCount, listName: LIST_NAME };
}

/**
 * Mirrors completing or uncompleting a habit from the App or Telegram to Microsoft To Do.
 */
export async function syncHabitStatusToMsTodo(
  uid: string,
  habit: ServerHabit,
  completed: boolean,
): Promise<void> {
  if (!habit.msTodoTaskId) return;
  try {
    const ctx = await getValidMsContext(uid);
    if (!ctx) return;
    const listId = ctx.docData.listId;
    if (!listId) return;

    await graphFetch(
      ctx.accessToken,
      `/me/todo/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(habit.msTodoTaskId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          status: completed ? 'completed' : 'notStarted',
        }),
      },
    );
  } catch (err) {
    console.warn('Could not mirror status to MS To Do:', err);
  }
}

interface MsTodoTask {
  id: string;
  title?: string;
  status?: string;
  completedDateTime?: { dateTime?: string; timeZone?: string };
  lastModifiedDateTime?: string;
}

/**
 * Pulls changes from Microsoft To Do "Mis hábitos" list into Firestore for TODAY only.
 * Deleting a task in To Do NEVER deletes the habit.
 */
export async function syncChangesFromMsTodo(uid: string): Promise<{
  synced: boolean;
  updatedCount: number;
}> {
  const ctx = await getValidMsContext(uid);
  if (!ctx) return { synced: false, updatedCount: 0 };

  const listId = await ensureMisHabitosList(ctx.accessToken, ctx.docData.listId);
  const tasksRes = await graphFetch<{ value?: MsTodoTask[] }>(
    ctx.accessToken,
    `/me/todo/lists/${encodeURIComponent(listId)}/tasks?$top=100`,
  );

  if (!tasksRes.ok || !tasksRes.data?.value) {
    return { synced: false, updatedCount: 0 };
  }

  const today = getTodayDateKey();
  const tasksById = new Map<string, MsTodoTask>();
  for (const t of tasksRes.data.value) {
    tasksById.set(t.id, t);
  }

  const { habits } = await getActiveHabitsWithStatus(uid);
  let updatedCount = 0;

  for (const habit of habits) {
    if (!habit.msTodoTaskId) continue;
    const task = tasksById.get(habit.msTodoTaskId);
    if (!task) {
      // Task deleted in To Do -> never delete the habit
      continue;
    }

    const completedIso = task.completedDateTime?.dateTime || task.lastModifiedDateTime || '';
    const completedDateInMx = completedIso
      ? getTodayDateKey(new Date(completedIso.endsWith('Z') ? completedIso : `${completedIso}Z`))
      : '';

    const isCompletedTodayInToDo =
      task.status === 'completed' && completedDateInMx === today;

    if (isCompletedTodayInToDo && !habit.completed) {
      await completeHabitServer({
        uid,
        habitId: habit.id,
        note: '',
        via: 'mstodo',
      });
      updatedCount++;
    } else if (task.status === 'notStarted' && habit.completed && !habit.note) {
      // If unchecked in To Do and had no manual note, uncheck in app too
      await uncompleteHabitServer({ uid, habitId: habit.id });
      updatedCount++;
    }
  }

  try {
    await ensureMsTodoSubscription(
      uid,
      ctx.accessToken,
      listId,
      ctx.docData.subscriptionId,
      ctx.docData.subscriptionExpiresAt,
    );
  } catch {
    // Non-fatal
  }

  return { synced: true, updatedCount };
}

export async function handleMsTodoWebhook(req: Request, res: Response): Promise<void> {
  // Microsoft Graph subscription validation handshake
  const validationToken = req.query['validationToken'];
  if (typeof validationToken === 'string') {
    res.status(200).type('text/plain').send(validationToken);
    return;
  }

  // Acknowledge immediately as required by Microsoft Graph
  res.status(202).send();

  if (!isMsTodoConfigured()) return;

  const notifications = Array.isArray(req.body?.value)
    ? (req.body.value as Array<{ clientState?: string }>)
    : [];

  const uniqueUids = new Set<string>();
  for (const n of notifications) {
    if (typeof n.clientState !== 'string') continue;
    const [uid, sig] = n.clientState.split(':');
    if (!uid || !sig) continue;
    const expected = computeClientState(uid);
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      uniqueUids.add(uid);
    }
  }

  for (const uid of uniqueUids) {
    try {
      await syncChangesFromMsTodo(uid);
    } catch (err) {
      console.error('MS To Do webhook sync error for user', uid, err);
    }
  }
}
