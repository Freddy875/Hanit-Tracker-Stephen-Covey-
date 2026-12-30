import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import {
  DIMENSION_EMOJI,
  PREMIUM_CONCEPT,
  PREMIUM_PRICE_MXN,
  getCoveyHabitSeed,
  type HabitDimension,
  type HabitFrequency,
} from '../shared/knowledge.ts';
import { adminDb, FieldValue } from './firebaseAdmin.ts';
import {
  extractNoteFromPhoto,
  interpretFreeChat,
  isGeminiConfigured,
  moderateCommunityHabit,
  polishHabitNote,
  rewriteShortReply,
  suggestNewHabitCard,
  synthesizeSpeechWav,
  transcribeAudio,
} from './gemini.ts';
import {
  addCustomHabitServer,
  completeHabitServer,
  ensureDefaultCoveyHabitsServer,
  getActiveHabitsWithStatus,
  uncompleteHabitServer,
} from './habitOps.ts';
import {
  getAppUrl,
  isMsTodoConfigured,
  sendPendingHabitsToMsTodo,
  syncChangesFromMsTodo,
  syncHabitStatusToMsTodo,
} from './msTodo.ts';
import { chargeUserTokens, checkCanSpendTokens } from './tokens.ts';

export function isTelegramConfigured(): boolean {
  return Boolean(
    (process.env['TELEGRAM_BOT_TOKEN'] || '').trim() &&
      getTelegramBotName() &&
      (process.env['TELEGRAM_WEBHOOK_SECRET'] || '').trim(),
  );
}

export function isPreviewAppUrl(): boolean {
  const url = getAppUrl();
  return url.includes('ais-dev-') || url.includes('localhost');
}

export function getTelegramBotName(): string {
  const raw = (
    process.env['TELEGRAM_BOT_NAME'] ||
    process.env['TELEGRAM_BOT_USERNAME'] ||
    ''
  ).trim();
  return raw
    .replace(/^https?:\/\/(?:t\.me|telegram\.me)\//i, '')
    .replace(/^@/, '')
    .replace(/\/.*$/, '')
    .trim();
}

const VALID_TG_SECRET_RE = /^[A-Za-z0-9_-]{1,256}$/;

function getEffectiveWebhookSecret(): string {
  const raw = (process.env['TELEGRAM_WEBHOOK_SECRET'] || '').trim();
  if (!raw) return '';
  if (VALID_TG_SECRET_RE.test(raw)) return raw;
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

function timingSafeMatches(expected: string, received: string): boolean {
  if (!expected || !received) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(received, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function verifyTelegramWebhookSecret(received: string): boolean {
  const raw = (process.env['TELEGRAM_WEBHOOK_SECRET'] || '').trim();
  const effective = getEffectiveWebhookSecret();
  return timingSafeMatches(effective, received) || timingSafeMatches(raw, received);
}

async function tgApi<T = unknown>(
  method: string,
  body: Record<string, unknown>,
): Promise<{ ok: boolean; result?: T; description?: string }> {
  const token = (process.env['TELEGRAM_BOT_TOKEN'] || '').trim();
  if (!token) throw new Error('TELEGRAM_NOT_CONFIGURED');
  const resp = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return (await resp.json()) as { ok: boolean; result?: T; description?: string };
}

async function sendTelegramAudioBuffer(
  chatId: string | number,
  wavBuffer: Buffer,
  caption?: string,
): Promise<void> {
  const token = (process.env['TELEGRAM_BOT_TOKEN'] || '').trim();
  if (!token) return;
  const form = new FormData();
  form.append('chat_id', String(chatId));
  const blob = new Blob([new Uint8Array(wavBuffer)], { type: 'audio/wav' });
  form.append('audio', blob, 'respuesta.wav');
  form.append('title', 'Mis hábitos');
  if (caption) form.append('caption', caption.slice(0, 200));

  await fetch(`https://api.telegram.org/bot${token}/sendAudio`, {
    method: 'POST',
    body: form,
  });
}

async function downloadTelegramFileAsBase64(
  fileId: string,
): Promise<{ base64: string; mimeType: string }> {
  const token = (process.env['TELEGRAM_BOT_TOKEN'] || '').trim();
  const fileInfo = await tgApi<{ file_path?: string }>('getFile', { file_id: fileId });
  const filePath = fileInfo.result?.file_path;
  if (!filePath) throw new Error('TELEGRAM_FILE_NOT_FOUND');

  const downloadRes = await fetch(
    `https://api.telegram.org/file/bot${token}/${filePath}`,
  );
  if (!downloadRes.ok) throw new Error('TELEGRAM_FILE_DOWNLOAD_FAILED');
  const buf = Buffer.from(await downloadRes.arrayBuffer());
  const ext = filePath.split('.').pop()?.toLowerCase() || '';
  const mimeMap: Record<string, string> = {
    oga: 'audio/ogg',
    ogg: 'audio/ogg',
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    wav: 'audio/wav',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
  };
  return {
    base64: buf.toString('base64'),
    mimeType: mimeMap[ext] || downloadRes.headers.get('content-type') || 'application/octet-stream',
  };
}

const TELEGRAM_LINK_TTL_MS = 10 * 60 * 1000;
const CODE_MAX_FAILS = 5;
const CODE_LOCKOUT_MS = 10 * 60 * 1000;

export async function createTelegramLinkToken(uid: string): Promise<{
  url: string;
  expiresAt: string;
}> {
  if (!isTelegramConfigured()) {
    throw new Error('TELEGRAM_NOT_CONFIGURED');
  }
  try {
    const oldSnap = await adminDb
      .collection('telegramLinks')
      .where('userId', '==', uid)
      .get();
    const unusedDocs = oldSnap.docs.filter((d) => d.data()?.used === false);
    if (unusedDocs.length > 0) {
      const batch = adminDb.batch();
      for (const d of unusedDocs) {
        batch.update(d.ref, { used: true, invalidated: true });
      }
      await batch.commit();
    }
  } catch (err) {
    console.warn('Could not invalidate prior Telegram links:', err);
  }

  const token = crypto.randomBytes(20).toString('hex');
  const expiresAtMs = Date.now() + TELEGRAM_LINK_TTL_MS;
  await adminDb.collection('telegramLinks').doc(token).set({
    userId: uid,
    expiresAt: expiresAtMs,
    used: false,
    invalidated: false,
    createdAt: FieldValue.serverTimestamp(),
  });
  return {
    url: `https://t.me/${getTelegramBotName()}?start=${token}`,
    expiresAt: new Date(expiresAtMs).toISOString(),
  };
}

export async function createTelegramConnectCode(uid: string): Promise<{
  code: string;
  formattedCode: string;
  expiresAt: string;
}> {
  if (!isTelegramConfigured()) {
    throw new Error('TELEGRAM_NOT_CONFIGURED');
  }

  // Invalidate any previous unused 8-digit code for this user (single-field query avoids composite index)
  const prevSnap = await adminDb
    .collection('telegramLinkCodes')
    .where('userId', '==', uid)
    .get();
  const prevUnused = prevSnap.docs.filter((d) => d.data()?.used === false);
  if (prevUnused.length > 0) {
    const batch = adminDb.batch();
    for (const d of prevUnused) {
      batch.update(d.ref, { used: true, invalidated: true });
    }
    await batch.commit();
  }

  // Cryptographically secure 8-digit code
  let code = '';
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = String(crypto.randomInt(10000000, 100000000));
    const existing = await adminDb.collection('telegramLinkCodes').doc(candidate).get();
    if (!existing.exists) {
      code = candidate;
      break;
    }
  }
  if (!code) {
    code = String(crypto.randomInt(10000000, 100000000));
  }

  const expiresAtMs = Date.now() + TELEGRAM_LINK_TTL_MS;
  await adminDb.collection('telegramLinkCodes').doc(code).set({
    code,
    userId: uid,
    expiresAt: expiresAtMs,
    used: false,
    invalidated: false,
    createdAt: FieldValue.serverTimestamp(),
  });

  return {
    code,
    formattedCode: `${code.slice(0, 4)} ${code.slice(4)}`,
    expiresAt: new Date(expiresAtMs).toISOString(),
  };
}

export async function disconnectTelegramUser(uid: string): Promise<void> {
  const snap = await adminDb
    .collection('telegramConnections')
    .where('userId', '==', uid)
    .get();
  const batch = adminDb.batch();
  for (const d of snap.docs) {
    batch.delete(d.ref);
  }
  batch.set(
    adminDb.collection('users').doc(uid),
    {
      telegramConnected: false,
      telegramUsername: '',
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  await batch.commit();
}

export async function notifyUserOnTelegram(uid: string, text: string): Promise<void> {
  if (!isTelegramConfigured()) return;
  try {
    const snap = await adminDb
      .collection('telegramConnections')
      .where('userId', '==', uid)
      .limit(1)
      .get();
    if (snap.empty) return;
    const chatId = snap.docs[0].id;
    await tgApi('sendMessage', { chat_id: chatId, text });
  } catch (err) {
    console.warn('Telegram notification skipped:', err);
  }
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

export async function getTelegramWebhookStatus(): Promise<TelegramWebhookStatus> {
  const expectedUrl = `${getAppUrl()}/api/telegram/webhook`;
  const preview = isPreviewAppUrl();

  if (!isTelegramConfigured()) {
    return {
      configured: false,
      isPreviewUrl: preview,
      active: false,
      matchesExpectedUrl: false,
      currentUrl: '',
      expectedUrl,
      pendingUpdateCount: 0,
      lastErrorMessage: '',
      lastErrorDate: '',
      error: 'Faltan los Secrets de Telegram (TELEGRAM_BOT_TOKEN, TELEGRAM_BOT_NAME o TELEGRAM_WEBHOOK_SECRET).',
    };
  }

  try {
    const info = await tgApi<{
      url?: string;
      pending_update_count?: number;
      last_error_message?: string;
      last_error_date?: number;
    }>('getWebhookInfo', {});

    if (!info.ok || !info.result) {
      return {
        configured: true,
        isPreviewUrl: preview,
        active: false,
        matchesExpectedUrl: false,
        currentUrl: '',
        expectedUrl,
        pendingUpdateCount: 0,
        lastErrorMessage: info.description || 'Telegram no respondió correctamente.',
        lastErrorDate: '',
        error: info.description || 'No se pudo consultar el estado del webhook.',
      };
    }

    const currentUrl = (info.result.url || '').trim();
    const lastErrorMessage = (info.result.last_error_message || '').trim();
    const lastErrorDate = info.result.last_error_date
      ? new Date(info.result.last_error_date * 1000).toISOString()
      : '';
    const matchesExpectedUrl = Boolean(currentUrl && currentUrl === expectedUrl);
    const active = Boolean(currentUrl && (preview || matchesExpectedUrl) && !lastErrorMessage);

    return {
      configured: true,
      isPreviewUrl: preview,
      active,
      matchesExpectedUrl,
      currentUrl,
      expectedUrl,
      pendingUpdateCount: info.result.pending_update_count || 0,
      lastErrorMessage,
      lastErrorDate,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Error de red al consultar Telegram.';
    return {
      configured: true,
      isPreviewUrl: preview,
      active: false,
      matchesExpectedUrl: false,
      currentUrl: '',
      expectedUrl,
      pendingUpdateCount: 0,
      lastErrorMessage: msg,
      lastErrorDate: '',
      error: msg,
    };
  }
}

export async function registerTelegramWebhookProductionOnly(): Promise<{
  ok: boolean;
  webhookUrl?: string;
  error?: string;
}> {
  if (!isTelegramConfigured()) {
    return { ok: false, error: 'Falta configurar los Secrets de Telegram.' };
  }
  if (isPreviewAppUrl()) {
    return {
      ok: false,
      error:
        'La vista previa de AI Studio nunca cambia el webhook. Hazlo desde la dirección publicada.',
    };
  }
  const webhookUrl = `${getAppUrl()}/api/telegram/webhook`;
  const secretToken = getEffectiveWebhookSecret();

  const res = await tgApi('setWebhook', {
    url: webhookUrl,
    secret_token: secretToken,
    allowed_updates: ['message', 'callback_query'],
  });

  if (res.ok) {
    await tgApi('setMyCommands', {
      commands: [
        { command: 'hoy', description: 'Ver y completar mis hábitos' },
        { command: 'nuevo', description: 'Agregar un hábito' },
        { command: 'premium', description: 'Tener más tokens' },
        { command: 'ayuda', description: 'Ver cómo funciona' },
        { command: 'start', description: 'Empezar' },
      ],
    });
  }

  return {
    ok: res.ok,
    webhookUrl,
    error: res.ok ? undefined : res.description || 'No se pudo configurar el webhook.',
  };
}

export async function ensureTelegramWebhookOnStartup(): Promise<void> {
  if (isPreviewAppUrl()) {
    console.log('[Telegram] Vista previa detectada: no se modifica el webhook.');
    return;
  }
  if (!isTelegramConfigured()) {
    console.log('[Telegram] Secrets de Telegram no configurados todavía.');
    return;
  }
  try {
    const status = await getTelegramWebhookStatus();
    if (!status.matchesExpectedUrl || !status.active || status.lastErrorMessage) {
      console.log(
        `[Telegram] Webhook desactualizado (${status.currentUrl || 'vacío'}) -> registrando ${status.expectedUrl}`,
      );
      const res = await registerTelegramWebhookProductionOnly();
      if (res.ok) {
        console.log(`[Telegram] Webhook verificado y activo en ${res.webhookUrl}`);
      } else {
        console.error(`[Telegram] Error al activar webhook en inicio: ${res.error}`);
      }
    } else {
      console.log(`[Telegram] Webhook ya está activo en ${status.currentUrl}`);
    }
  } catch (err) {
    console.error('[Telegram] No se pudo verificar el webhook al iniciar:', err);
  }
}

interface TelegramConnectionDoc {
  chatId: string;
  userId: string;
  username: string;
  pendingHabitId: string;
  awaitingNewHabitStep: '' | 'name' | 'benefit' | 'confirm';
  newHabitDraft?: {
    name: string;
    benefit: string;
    dimension: HabitDimension;
    frequency: HabitFrequency;
    example: string;
  };
  awaitingFeedbackReasonId?: string;
  awaitingPaymentReceipt?: boolean;
  lastReplyText?: string;
  lastCompletedHabitId?: string;
  disambiguateNote?: string;
}

const FEEDBACK_EMOJI_ROW = [
  { text: '👍', callback_data: 'fb:up' },
  { text: '👎', callback_data: 'fb:down' },
  { text: '🔊', callback_data: 'act:tts' },
  { text: '🔄', callback_data: 'act:rewrite' },
  { text: '📋', callback_data: 'act:copy' },
  { text: '↩️', callback_data: 'act:undo' },
];

async function sendTodayMenu(chatId: string, uid: string): Promise<void> {
  await ensureDefaultCoveyHabitsServer(uid);
  // Sync Microsoft To Do on /hoy if connected
  try {
    await syncChangesFromMsTodo(uid);
  } catch {
    // Non-fatal
  }

  const { habits, completedCount, totalCount } = await getActiveHabitsWithStatus(uid);
  const sorted = [
    ...habits.filter((h) => !h.completed),
    ...habits.filter((h) => h.completed),
  ];

  const keyboard: Array<Array<{ text: string; callback_data: string }>> = sorted.map((h) => {
    const check = h.completed ? '✅' : '⬜';
    const dimEmoji = DIMENSION_EMOJI[h.dimension] || '✨';
    return [
      {
        text: `${check} ${dimEmoji} ${h.name}`,
        callback_data: `hab:${h.id}`,
      },
    ];
  });

  if (isMsTodoConfigured()) {
    keyboard.push([
      { text: '📤 Enviar a Microsoft To Do', callback_data: 'mstodo:send' },
    ]);
  }

  await tgApi('sendMessage', {
    chat_id: chatId,
    text: `📅 Hoy: ${completedCount} de ${totalCount}\n👇 Toca un hábito:`,
    reply_markup: { inline_keyboard: keyboard },
  });
}

async function sendHelpMessage(chatId: string): Promise<void> {
  await tgApi('sendMessage', {
    chat_id: chatId,
    text:
      `✨ Cómo usar Mis hábitos en Telegram\n\n` +
      `1️⃣ Toca un hábito\n` +
      `2️⃣ Cuenta qué hiciste con voz, texto o foto\n` +
      `3️⃣ Queda marcado\n\n` +
      `Comandos:\n` +
      `• /hoy — ver y completar mis hábitos\n` +
      `• /nuevo — agregar un hábito\n` +
      `• /premium — tener más tokens\n` +
      `• /ayuda — ver cómo funciona\n` +
      `• /start — empezar\n\n` +
      `Botones debajo de cada respuesta:\n` +
      `👍 Me gusta · 👎 No me gusta\n` +
      `🔊 Escuchar (1 token) · 🔄 Volver a escribir (1 token)\n` +
      `📋 Copiar · ↩️ Deshacer`,
  });
}

async function sendPremiumInfo(chatId: string, connRef: FirebaseFirestore.DocumentReference): Promise<void> {
  const banco = (process.env['PAGO_BANCO'] || '').trim();
  const clabe = (process.env['PAGO_CLABE'] || '').trim();
  const titular = (process.env['PAGO_TITULAR'] || '').trim();

  if (!banco || !clabe || !titular) {
    await tgApi('sendMessage', {
      chat_id: chatId,
      text: '⚙️ Falta configurar los datos bancarios en el servidor.',
    });
    return;
  }

  await connRef.update({ awaitingPaymentReceipt: true });

  await tgApi('sendMessage', {
    chat_id: chatId,
    text:
      `⭐ Premium · $${PREMIUM_PRICE_MXN} MXN / 30 días\n` +
      `⚡ 40 tokens/día · 200/semana\n\n` +
      `🏦 Banco: ${banco}\n` +
      `🔢 CLABE: ${clabe}\n` +
      `👤 Titular: ${titular}\n` +
      `📝 Concepto: ${PREMIUM_CONCEPT}\n\n` +
      `📸 Envía aquí la foto de tu comprobante (0 tokens).`,
  });
}

function isFirestoreAlreadyExistsError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  const msg = err instanceof Error ? err.message : String(err);
  return code === 6 || code === 'already-exists' || msg.includes('ALREADY_EXISTS');
}

export async function handleTelegramWebhook(req: Request, res: Response): Promise<void> {
  const receivedSecret = String(req.headers['x-telegram-bot-api-secret-token'] || '');
  if (!verifyTelegramWebhookSecret(receivedSecret)) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }

  const update = req.body as {
    update_id?: number;
    message?: {
      message_id: number;
      chat: { id: number };
      from?: { username?: string; first_name?: string };
      text?: string;
      caption?: string;
      voice?: { file_id: string };
      audio?: { file_id: string };
      photo?: Array<{ file_id: string }>;
    };
    callback_query?: {
      id: string;
      data?: string;
      message?: { chat: { id: number } };
      from?: { username?: string };
    };
  };

  if (!update.update_id) {
    res.status(200).json({ ok: true });
    return;
  }

  // Idempotency: only skip if update_id ALREADY_EXISTS (never swallow other Firestore errors)
  const dedupRef = adminDb
    .collection('telegramProcessedUpdates')
    .doc(String(update.update_id));
  try {
    await dedupRef.create({
      processedAt: FieldValue.serverTimestamp(),
    });
  } catch (err) {
    if (isFirestoreAlreadyExistsError(err)) {
      res.status(200).json({ ok: true });
      return;
    }
    console.warn('Telegram dedup check non-duplicate error (continuing):', err);
  }

  const fallbackChatId = String(
    update.message?.chat.id || update.callback_query?.message?.chat.id || '',
  );

  // Process BEFORE sending HTTP 200 so Cloud Run does not throttle/freeze CPU mid-reply
  const processPromise = (async () => {
    try {
      if (update.callback_query) {
        await handleCallbackQuery(update.callback_query);
      } else if (update.message) {
        await handleIncomingMessage(update.message);
      }
    } catch (err) {
      console.error('Telegram update processing error:', err);
      if (fallbackChatId) {
        try {
          await tgApi('sendMessage', {
            chat_id: fallbackChatId,
            text: '⚠️ Tuve un problema temporal al procesar tu mensaje. Intenta de nuevo en unos segundos.',
          });
        } catch {
          // Ignore secondary send error
        }
      }
    }
  })();

  await Promise.race([
    processPromise,
    new Promise<void>((resolve) => setTimeout(resolve, 22000)),
  ]);

  res.status(200).json({ ok: true });
}

async function getUserIsAdmin(uid: string): Promise<boolean> {
  const adminEmail = (process.env['ADMIN_EMAIL'] || '').trim().toLowerCase();
  if (!adminEmail) return false;
  const userSnap = await adminDb.collection('users').doc(uid).get();
  const email = String(userSnap.data()?.email || '').trim().toLowerCase();
  return Boolean(email && email === adminEmail);
}

async function handleCallbackQuery(
  cq: NonNullable<{
    id: string;
    data?: string;
    message?: { chat: { id: number } };
  }>,
): Promise<void> {
  await tgApi('answerCallbackQuery', { callback_query_id: cq.id });
  const chatId = String(cq.message?.chat.id || '');
  const data = cq.data || '';
  if (!chatId) return;

  const connRef = adminDb.collection('telegramConnections').doc(chatId);
  const connSnap = await connRef.get();
  if (!connSnap.exists) {
    await tgApi('sendMessage', {
      chat_id: chatId,
      text: '🔗 Primero conecta tu cuenta desde la app Mis hábitos.',
    });
    return;
  }

  const conn = connSnap.data() as TelegramConnectionDoc;
  const uid = conn.userId;

  if (data === 'nav:hoy') {
    await connRef.update({ pendingHabitId: '', awaitingNewHabitStep: '' });
    await sendTodayMenu(chatId, uid);
    return;
  }

  if (data === 'mstodo:send') {
    try {
      const r = await sendPendingHabitsToMsTodo(uid);
      const countLabel = r.sentCount === 1 ? '1 hábito' : `${r.sentCount} hábitos`;
      await tgApi('sendMessage', {
        chat_id: chatId,
        text: `✅ Listo, envié ${countLabel} a "${r.listName}".`,
      });
    } catch (err) {
      const msg =
        err instanceof Error &&
        (err.message === 'MS_TOKEN_REFRESH_FAILED' || err.message === 'invalid_grant')
          ? '⚠️ Tu sesión de Microsoft expiró. Vuelve a conectar tu cuenta en la app.'
          : '⚙️ Conecta Microsoft To Do primero en la app.';
      await tgApi('sendMessage', {
        chat_id: chatId,
        text: msg,
      });
    }
    return;
  }

  if (data.startsWith('hab:')) {
    const habitId = data.slice(4);
    const habitSnap = await adminDb
      .collection('users')
      .doc(uid)
      .collection('habits')
      .doc(habitId)
      .get();
    if (!habitSnap.exists) {
      await sendTodayMenu(chatId, uid);
      return;
    }
    const h = habitSnap.data() as {
      name: string;
      benefit: string;
      example: string;
      dimension: HabitDimension;
    };
    await connRef.update({
      pendingHabitId: habitId,
      awaitingNewHabitStep: '',
      awaitingPaymentReceipt: false,
    });
    const coveySeed = getCoveyHabitSeed(habitId);
    const dimEmoji = DIMENSION_EMOJI[coveySeed?.dimension || h.dimension] || '✨';
    const detailText = coveySeed
      ? `${dimEmoji} ${coveySeed.name}\n` +
        `💡 ${coveySeed.benefit}\n` +
        `📖 ${coveySeed.bookLabel}: ${coveySeed.bookNote}\n` +
        `✍️ ${coveySeed.question} Escribe, manda audio o foto.`
      : `${dimEmoji} ${h.name}\n` +
        `💡 ${h.benefit}\n` +
        `💬 Ejemplo: "${h.example}"\n` +
        `✍️ Escribe, manda audio o foto.`;

    const isAdmin = await getUserIsAdmin(uid);
    const tokenCheck = await checkCanSpendTokens(uid, 1, isAdmin);
    const buttons: Array<{ text: string; callback_data: string }> = tokenCheck.allowed
      ? [{ text: '⬅️ Volver', callback_data: 'nav:hoy' }]
      : [
          { text: '✅ Hoy sí lo hice', callback_data: `done0:${habitId}` },
          { text: '⬅️ Volver', callback_data: 'nav:hoy' },
        ];

    await tgApi('sendMessage', {
      chat_id: chatId,
      text: detailText,
      reply_markup: {
        inline_keyboard: [buttons],
      },
    });
    return;
  }

  if (data.startsWith('done0:')) {
    const habitId = data.slice(6);
    const result = await completeHabitServer({
      uid,
      habitId,
      note: '',
      via: 'telegram',
    });
    await syncHabitStatusToMsTodo(uid, result.habit, true);
    const reply = `Listo, completaste ${result.habit.name}`;
    await connRef.update({
      pendingHabitId: '',
      lastCompletedHabitId: habitId,
      lastReplyText: reply,
    });
    await tgApi('sendMessage', {
      chat_id: chatId,
      text: `✅ ${reply}`,
    });
    await sendTodayMenu(chatId, uid);
    return;
  }

  if (data.startsWith('pick:')) {
    const habitId = data.slice(5);
    const note = conn.disambiguateNote || '';
    const result = await completeHabitServer({
      uid,
      habitId,
      note,
      via: 'telegram',
    });
    await syncHabitStatusToMsTodo(uid, result.habit, true);
    const reply = `Listo, completaste ${result.habit.name}`;
    await connRef.update({
      pendingHabitId: '',
      disambiguateNote: '',
      lastCompletedHabitId: habitId,
      lastReplyText: reply,
    });
    await tgApi('sendMessage', {
      chat_id: chatId,
      text: `✅ ${reply}`,
      reply_markup: { inline_keyboard: [FEEDBACK_EMOJI_ROW] },
    });
    await sendTodayMenu(chatId, uid);
    return;
  }

  if (data.startsWith('newvis:') && conn.newHabitDraft) {
    const vis = data.slice(7); // private | anon | named
    const draft = conn.newHabitDraft;
    const userSnap = await adminDb.collection('users').doc(uid).get();
    const displayName = String(userSnap.data()?.displayName || 'Usuario');

    let communityHabitId = '';
    if (vis === 'anon' || vis === 'named') {
      const mod = await moderateCommunityHabit({
        name: draft.name,
        benefit: draft.benefit,
        example: draft.example,
      });
      if (!mod.allowed) {
        await tgApi('sendMessage', {
          chat_id: chatId,
          text: `⚠️ ${mod.reason}`,
        });
        return;
      }
      communityHabitId = `comm_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      await adminDb.collection('communityHabits').doc(communityHabitId).set({
        id: communityHabitId,
        name: draft.name,
        benefit: draft.benefit,
        example: draft.example,
        dimension: draft.dimension,
        frequency: draft.frequency,
        authorId: uid,
        authorDisplayName: vis === 'anon' ? 'Anónimo' : displayName.slice(0, 80),
        isCovey: false,
        hidden: false,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }

    await addCustomHabitServer({
      uid,
      name: draft.name,
      benefit: draft.benefit,
      example: draft.example,
      dimension: draft.dimension,
      frequency: draft.frequency,
      source: vis === 'private' ? 'personal' : 'community',
      sourceLabel:
        vis === 'private'
          ? 'Personal'
          : vis === 'anon'
            ? 'Compartido por Anónimo'
            : `Compartido por ${displayName}`,
      communityHabitId,
    });

    await connRef.update({
      awaitingNewHabitStep: '',
      newHabitDraft: FieldValue.delete(),
    });
    await tgApi('sendMessage', {
      chat_id: chatId,
      text: `🎉 Agregué "${draft.name}" a tus hábitos.`,
    });
    await sendTodayMenu(chatId, uid);
    return;
  }

  if (data === 'fb:up' || data === 'fb:down') {
    const rating = data === 'fb:up' ? 'up' : 'down';
    const fbId = `fb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    await adminDb.collection('feedback').doc(fbId).set({
      id: fbId,
      userId: uid,
      source: 'telegram',
      rating,
      reason: '',
      messageText: (conn.lastReplyText || '').slice(0, 500),
      createdAt: FieldValue.serverTimestamp(),
    });
    await connRef.update({ awaitingFeedbackReasonId: fbId });
    await tgApi('sendMessage', {
      chat_id: chatId,
      text: `${rating === 'up' ? '👍' : '👎'} ¡Gracias! ¿Por qué? (opcional, 0 tokens)`,
    });
    return;
  }

  if (data === 'act:copy') {
    await tgApi('sendMessage', {
      chat_id: chatId,
      text: conn.lastReplyText || 'Sin texto reciente.',
    });
    return;
  }

  if (data === 'act:undo') {
    if (!conn.lastCompletedHabitId) {
      await tgApi('sendMessage', { chat_id: chatId, text: '↩️ Nada que deshacer.' });
      return;
    }
    const { habit } = await uncompleteHabitServer({
      uid,
      habitId: conn.lastCompletedHabitId,
    });
    await syncHabitStatusToMsTodo(uid, habit, false);
    await connRef.update({ lastCompletedHabitId: '' });
    await tgApi('sendMessage', {
      chat_id: chatId,
      text: `↩️ Desmarqué ${habit.name}.`,
    });
    await sendTodayMenu(chatId, uid);
    return;
  }

  if (data === 'act:rewrite') {
    if (!conn.lastReplyText || !isGeminiConfigured()) return;
    const isAdmin = await getUserIsAdmin(uid);
    const check = await checkCanSpendTokens(uid, 1, isAdmin);
    if (!check.allowed) {
      await tgApi('sendMessage', {
        chat_id: chatId,
        text: '⏳ Sin tokens. Puedes usar "✅ Hoy sí lo hice" o ver /premium.',
      });
      return;
    }
    const rewritten = await rewriteShortReply(conn.lastReplyText);
    const billed = await chargeUserTokens(uid, 1, isAdmin, '🔄');
    await connRef.update({ lastReplyText: rewritten });
    await tgApi('sendMessage', {
      chat_id: chatId,
      text: `${rewritten}\n\n${billed.footer}`,
      reply_markup: { inline_keyboard: [FEEDBACK_EMOJI_ROW] },
    });
    return;
  }

  if (data === 'act:tts') {
    if (!conn.lastReplyText || !isGeminiConfigured()) return;
    const isAdmin = await getUserIsAdmin(uid);
    const check = await checkCanSpendTokens(uid, 1, isAdmin);
    if (!check.allowed) {
      await tgApi('sendMessage', {
        chat_id: chatId,
        text: '⏳ Sin tokens para audio. Usa /premium para ver más.',
      });
      return;
    }
    const wav = await synthesizeSpeechWav(conn.lastReplyText);
    const billed = await chargeUserTokens(uid, 1, isAdmin, '🔊');
    await sendTelegramAudioBuffer(chatId, wav, billed.footer);
  }
}

async function completeTelegramConnection(
  chatId: string,
  uid: string,
  username: string,
): Promise<void> {
  const connRef = adminDb.collection('telegramConnections').doc(chatId);
  await connRef.set({
    chatId,
    userId: uid,
    username,
    pendingHabitId: '',
    awaitingNewHabitStep: '',
    awaitingPaymentReceipt: false,
    connectedAt: FieldValue.serverTimestamp(),
  });
  await adminDb.collection('users').doc(uid).set(
    {
      telegramConnected: true,
      telegramUsername: username.slice(0, 100),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  await tgApi('sendMessage', {
    chat_id: chatId,
    text: '✅ Listo, ya estás conectado',
  });
  await sendTodayMenu(chatId, uid);
}

async function handleEightDigitCodeAttempt(
  chatId: string,
  digits: string,
  username: string,
): Promise<void> {
  const attemptsRef = adminDb.collection('telegramCodeAttempts').doc(chatId);
  const attemptsSnap = await attemptsRef.get();
  const attemptsData = attemptsSnap.exists
    ? (attemptsSnap.data() as { failedCount?: number; lockedUntil?: number })
    : {};

  const now = Date.now();
  if (attemptsData.lockedUntil && attemptsData.lockedUntil > now) {
    const minsLeft = Math.max(1, Math.ceil((attemptsData.lockedUntil - now) / 60000));
    await tgApi('sendMessage', {
      chat_id: chatId,
      text: `⏳ Hiciste 5 intentos equivocados. Espera ${minsLeft} ${
        minsLeft === 1 ? 'minuto' : 'minutos'
      } antes de intentar de nuevo.`,
    });
    return;
  }

  const codeRef = adminDb.collection('telegramLinkCodes').doc(digits);
  const outcome = await adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(codeRef);
    if (!snap.exists) {
      return { status: 'not_found' as const };
    }
    const data = snap.data() as {
      userId: string;
      expiresAt: number;
      used: boolean;
      invalidated?: boolean;
    };
    if (data.invalidated) {
      return { status: 'invalidated' as const };
    }
    if (data.used) {
      return { status: 'used' as const };
    }
    if (data.expiresAt <= now) {
      return { status: 'expired' as const };
    }
    tx.update(codeRef, { used: true, usedAt: FieldValue.serverTimestamp() });
    return { status: 'ok' as const, userId: data.userId };
  });

  if (outcome.status === 'ok') {
    await attemptsRef.delete().catch(() => {});
    await completeTelegramConnection(chatId, outcome.userId, username);
    return;
  }

  const nextFailedCount = (attemptsData.failedCount || 0) + 1;
  if (nextFailedCount >= CODE_MAX_FAILS) {
    await attemptsRef.set({
      failedCount: 0,
      lockedUntil: now + CODE_LOCKOUT_MS,
      updatedAt: FieldValue.serverTimestamp(),
    });
    await tgApi('sendMessage', {
      chat_id: chatId,
      text: '⏳ Hiciste 5 intentos equivocados. Por seguridad, espera 10 minutos y vuelve a intentarlo generando un código nuevo en la app.',
    });
    return;
  }

  await attemptsRef.set({
    failedCount: nextFailedCount,
    lockedUntil: 0,
    updatedAt: FieldValue.serverTimestamp(),
  });

  if (outcome.status === 'expired' || outcome.status === 'used' || outcome.status === 'invalidated') {
    await tgApi('sendMessage', {
      chat_id: chatId,
      text: '⏰ Ese código ya venció o fue reemplazado. Entra a Mis hábitos → Conectar Telegram y toca «Generar código» para obtener uno nuevo.',
    });
  } else {
    await tgApi('sendMessage', {
      chat_id: chatId,
      text: '❌ Ese código no es válido. Revísalo o entra a Mis hábitos → Conectar Telegram y toca «Generar código» para crear uno nuevo.',
    });
  }
}

function parseTelegramCommand(text: string): { cmd: string; arg: string } | null {
  const m = text.match(/^\/([a-zA-Z]+)(?:@\w+)?(?:\s+([\s\S]+))?$/);
  if (!m) return null;
  return { cmd: m[1].toLowerCase(), arg: (m[2] || '').trim() };
}

async function handleIncomingMessage(msg: {
  chat: { id: number };
  from?: { username?: string };
  text?: string;
  caption?: string;
  voice?: { file_id: string };
  audio?: { file_id: string };
  photo?: Array<{ file_id: string }>;
}): Promise<void> {
  const chatId = String(msg.chat.id);
  const text = (msg.text || '').trim();
  const caption = (msg.caption || '').trim();
  const username = msg.from?.username ? `@${msg.from.username}` : '';
  const connRef = adminDb.collection('telegramConnections').doc(chatId);
  const parsed = parseTelegramCommand(text);

  // /ayuda works even before connecting
  if (parsed?.cmd === 'ayuda') {
    await sendHelpMessage(chatId);
    return;
  }

  // /start or /start <linkToken>
  if (parsed?.cmd === 'start') {
    const startArg = parsed.arg;

    if (startArg) {
      const compactDigits = startArg.replace(/\s+/g, '');
      if (/^\d{8}$/.test(compactDigits)) {
        await handleEightDigitCodeAttempt(chatId, compactDigits, username);
        return;
      }

      const linkRef = adminDb.collection('telegramLinks').doc(startArg);
      const linkOutcome = await adminDb.runTransaction(async (tx) => {
        const snap = await tx.get(linkRef);
        if (!snap.exists) return { status: 'not_found' as const };
        const data = snap.data() as {
          userId: string;
          expiresAt: number;
          used: boolean;
        };
        if (data.used || data.expiresAt <= Date.now()) {
          return { status: 'expired' as const };
        }
        tx.update(linkRef, { used: true, usedAt: FieldValue.serverTimestamp() });
        return { status: 'ok' as const, userId: data.userId };
      });

      if (linkOutcome.status !== 'ok') {
        await tgApi('sendMessage', {
          chat_id: chatId,
          text: '⏰ Ese enlace ya venció o ya se usó. Entra a Mis hábitos → Conectar Telegram y toca «Abrir en Telegram» o «Generar código» para conectar tu cuenta.',
        });
        return;
      }

      await completeTelegramConnection(chatId, linkOutcome.userId, username);
      return;
    }

    const existingConn = await connRef.get();
    if (existingConn.exists) {
      const uid = (existingConn.data() as TelegramConnectionDoc).userId;
      await sendTodayMenu(chatId, uid);
    } else {
      await tgApi('sendMessage', {
        chat_id: chatId,
        text:
          '👋 ¡Hola! Para conectar tu cuenta de Mis hábitos:\n\n' +
          '1️⃣ Entra a la app → Conectar Telegram y toca «Abrir en Telegram».\n' +
          '2️⃣ O toca «Generar código» y envíame aquí el código de 8 dígitos.',
      });
    }
    return;
  }

  // Check 8-digit connection code (accepted with or without spaces, e.g. "4827 1936" or "48271936")
  const compactDigits = text.replace(/\s+/g, '');
  if (/^\d{8}$/.test(compactDigits)) {
    await handleEightDigitCodeAttempt(chatId, compactDigits, username);
    return;
  }

  const connSnap = await connRef.get();
  if (!connSnap.exists) {
    await tgApi('sendMessage', {
      chat_id: chatId,
      text:
        '🔗 Primero conecta tu cuenta en Mis hábitos → Conectar Telegram.\n\n' +
        'Puedes tocar «Abrir en Telegram» o enviarme aquí tu código de 8 dígitos.',
    });
    return;
  }

  const conn = connSnap.data() as TelegramConnectionDoc;
  const uid = conn.userId;

  if (parsed?.cmd === 'hoy') {
    await connRef.update({ pendingHabitId: '', awaitingNewHabitStep: '', awaitingPaymentReceipt: false });
    await sendTodayMenu(chatId, uid);
    return;
  }

  if (parsed?.cmd === 'premium') {
    await sendPremiumInfo(chatId, connRef);
    return;
  }

  if (parsed?.cmd === 'nuevo') {
    await connRef.update({
      pendingHabitId: '',
      awaitingNewHabitStep: 'name',
      awaitingPaymentReceipt: false,
    });
    await tgApi('sendMessage', {
      chat_id: chatId,
      text: '➕ ¿Qué hábito positivo quieres agregar?',
    });
    return;
  }

  // Handle optional feedback reason (0 tokens)
  if (conn.awaitingFeedbackReasonId && text) {
    await adminDb
      .collection('feedback')
      .doc(conn.awaitingFeedbackReasonId)
      .update({ reason: text.slice(0, 500) });
    await connRef.update({ awaitingFeedbackReasonId: '' });
    await tgApi('sendMessage', {
      chat_id: chatId,
      text: '💜 ¡Gracias por tu comentario!',
    });
    return;
  }

  // Handle payment receipt photo in Telegram (0 tokens)
  if (conn.awaitingPaymentReceipt && msg.photo && msg.photo.length > 0) {
    const largest = msg.photo[msg.photo.length - 1];
    const downloaded = await downloadTelegramFileAsBase64(largest.file_id);
    const dataUrl = `data:${downloaded.mimeType};base64,${downloaded.base64}`.slice(0, 449000);
    const userSnap = await adminDb.collection('users').doc(uid).get();
    const displayName = String(userSnap.data()?.displayName || 'Usuario');
    const paymentId = `pay_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    await adminDb.collection('payments').doc(paymentId).set({
      id: paymentId,
      userId: uid,
      userDisplayName: displayName.slice(0, 100),
      amountMxn: PREMIUM_PRICE_MXN,
      concept: PREMIUM_CONCEPT,
      receiptImageDataUrl: dataUrl,
      status: 'pending',
      rejectionReason: '',
      reviewedAt: '',
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    await connRef.update({ awaitingPaymentReceipt: false });
    await tgApi('sendMessage', {
      chat_id: chatId,
      text: '✅ Recibimos tu comprobante. Está en revisión; te avisaremos aquí mismo. (0 tokens)',
    });
    return;
  }

  // Handle /nuevo flow (0 tokens)
  if (conn.awaitingNewHabitStep === 'name' && text) {
    await connRef.update({
      awaitingNewHabitStep: 'benefit',
      newHabitDraft: {
        name: text.slice(0, 80),
        benefit: '',
        dimension: 'Mental',
        frequency: 'daily',
        example: '',
      },
    });
    await tgApi('sendMessage', {
      chat_id: chatId,
      text: '💡 ¿Qué beneficio tiene?',
    });
    return;
  }

  if (conn.awaitingNewHabitStep === 'benefit' && text && conn.newHabitDraft) {
    if (!isGeminiConfigured()) {
      await tgApi('sendMessage', {
        chat_id: chatId,
        text: '⚙️ Falta configurar GEMINI_API_KEY en el servidor.',
      });
      return;
    }
    const suggestion = await suggestNewHabitCard({
      rawHabit: conn.newHabitDraft.name,
      benefit: text,
    });
    await connRef.update({
      awaitingNewHabitStep: 'confirm',
      newHabitDraft: {
        name: suggestion.name,
        benefit: suggestion.benefit,
        dimension: suggestion.dimension,
        frequency: suggestion.frequency,
        example: suggestion.example,
      },
    });
    const dimEmoji = DIMENSION_EMOJI[suggestion.dimension] || '✨';
    const freqLabel = suggestion.frequency === 'weekly' ? 'Semanal' : 'Diario';
    const positiveNote = !suggestion.isPositive
      ? `✨ Lo escribí en positivo para que sea "Hoy sí lo hice":\n\n`
      : '';
    await tgApi('sendMessage', {
      chat_id: chatId,
      text:
        `${positiveNote}${dimEmoji} ${suggestion.name} (${suggestion.dimension}, ${freqLabel})\n` +
        `💡 ${suggestion.benefit}\n` +
        `💬 Ejemplo: "${suggestion.example}"\n\n¿Dónde lo guardo?`,
      reply_markup: {
        inline_keyboard: [
          [{ text: '🔒 Solo para mí', callback_data: 'newvis:private' }],
          [{ text: '👤 Publicar anónimo', callback_data: 'newvis:anon' }],
          [{ text: '✨ Publicar con mi nombre', callback_data: 'newvis:named' }],
        ],
      },
    });
    return;
  }

  // Determine input modality & token cost
  const isAudio = Boolean(msg.voice || msg.audio);
  const isPhoto = Boolean(msg.photo && msg.photo.length > 0);
  if (!text && !isAudio && !isPhoto) {
    await tgApi('sendMessage', {
      chat_id: chatId,
      text: '✍️ Escribe, manda una nota de voz o una foto, o usa /hoy para ver tus hábitos.',
    });
    return;
  }

  if (!isGeminiConfigured()) {
    await tgApi('sendMessage', {
      chat_id: chatId,
      text: '⚙️ Falta configurar GEMINI_API_KEY. Puedes marcar con "✅ Hoy sí lo hice" en /hoy.',
    });
    return;
  }

  const cost = isAudio || isPhoto ? 2 : 1;
  const icon: '💬' | '🎙️' | '🖼️' = isAudio ? '🎙️' : isPhoto ? '🖼️' : '💬';
  const isAdmin = await getUserIsAdmin(uid);
  const tokenCheck = await checkCanSpendTokens(uid, cost, isAdmin);

  if (!tokenCheck.allowed) {
    const noTokenKeyboard = conn.pendingHabitId
      ? {
          inline_keyboard: [
            [
              { text: '✅ Hoy sí lo hice', callback_data: `done0:${conn.pendingHabitId}` },
              { text: '⬅️ Volver', callback_data: 'nav:hoy' },
            ],
          ],
        }
      : undefined;
    await tgApi('sendMessage', {
      chat_id: chatId,
      text: conn.pendingHabitId
        ? '⏳ Te quedaste sin tokens por ahora. Toca "✅ Hoy sí lo hice" para completarlo o consulta /premium.'
        : '⏳ Te quedaste sin tokens por ahora. Puedes entrar a un hábito en /hoy para marcar "✅ Hoy sí lo hice" o ver /premium.',
      ...(noTokenKeyboard ? { reply_markup: noTokenKeyboard } : {}),
    });
    return;
  }

  // Extract raw text from audio or photo (never save photo)
  let rawUserText = text;
  if (isAudio) {
    const fileId = (msg.voice || msg.audio)!.file_id;
    const downloaded = await downloadTelegramFileAsBase64(fileId);
    rawUserText = await transcribeAudio(downloaded.base64, downloaded.mimeType);
  } else if (isPhoto) {
    const largest = msg.photo![msg.photo!.length - 1];
    const downloaded = await downloadTelegramFileAsBase64(largest.file_id);
    const extracted = await extractNoteFromPhoto(downloaded.base64, downloaded.mimeType);
    rawUserText = extracted || caption;
  }

  if (!rawUserText) {
    await tgApi('sendMessage', {
      chat_id: chatId,
      text: '🤔 No pude leer el mensaje. Intenta de nuevo.',
    });
    return;
  }

  // If a habit was already selected from /hoy
  if (conn.pendingHabitId) {
    const polished = isAudio || isPhoto ? rawUserText : await polishHabitNote(rawUserText);
    const result = await completeHabitServer({
      uid,
      habitId: conn.pendingHabitId,
      note: polished,
      via: 'telegram',
    });
    await syncHabitStatusToMsTodo(uid, result.habit, true);
    const billed = await chargeUserTokens(uid, cost, isAdmin, icon);
    const reply = `Listo, completaste ${result.habit.name}`;
    await connRef.update({
      pendingHabitId: '',
      lastCompletedHabitId: result.habit.id,
      lastReplyText: reply,
    });
    await tgApi('sendMessage', {
      chat_id: chatId,
      text: `✅ ${reply}\n\n${billed.footer}`,
      reply_markup: { inline_keyboard: [FEEDBACK_EMOJI_ROW] },
    });
    await sendTodayMenu(chatId, uid);
    return;
  }

  // Free-form message -> classify against user's habits
  const { habits, completedCount, totalCount } = await getActiveHabitsWithStatus(uid);
  const pendingCount = Math.max(0, totalCount - completedCount);

  const intent = await interpretFreeChat({
    message: rawUserText,
    habits: habits.map((h) => ({
      id: h.id,
      name: h.name,
      dimension: h.dimension,
      completed: h.completed,
    })),
    pendingCount,
  });

  if (intent.action === 'log_habit' && intent.habitId) {
    const result = await completeHabitServer({
      uid,
      habitId: intent.habitId,
      note: intent.cleanedNote || rawUserText,
      via: 'telegram',
    });
    await syncHabitStatusToMsTodo(uid, result.habit, true);
    const billed = await chargeUserTokens(uid, cost, isAdmin, icon);
    const reply = `Listo, completaste ${result.habit.name}`;
    await connRef.update({
      lastCompletedHabitId: result.habit.id,
      lastReplyText: reply,
    });
    await tgApi('sendMessage', {
      chat_id: chatId,
      text: `✅ ${reply}\n\n${billed.footer}`,
      reply_markup: { inline_keyboard: [FEEDBACK_EMOJI_ROW] },
    });
    await sendTodayMenu(chatId, uid);
    return;
  }

  if (intent.action === 'disambiguate' && intent.candidateHabitIds?.length) {
    const billed = await chargeUserTokens(uid, cost, isAdmin, icon);
    const candidates = habits.filter((h) => intent.candidateHabitIds?.includes(h.id));
    await connRef.update({
      disambiguateNote: intent.cleanedNote || rawUserText,
      lastReplyText: intent.reply,
    });
    await tgApi('sendMessage', {
      chat_id: chatId,
      text: `🤔 ${intent.reply}\n\n${billed.footer}`,
      reply_markup: {
        inline_keyboard: candidates.map((c) => [
          {
            text: `${DIMENSION_EMOJI[c.dimension] || '✨'} ${c.name}`,
            callback_data: `pick:${c.id}`,
          },
        ]),
      },
    });
    return;
  }

  const billed = await chargeUserTokens(uid, cost, isAdmin, icon);
  await connRef.update({ lastReplyText: intent.reply });
  await tgApi('sendMessage', {
    chat_id: chatId,
    text: `${intent.reply}\n\n${billed.footer}`,
    reply_markup: { inline_keyboard: [FEEDBACK_EMOJI_ROW] },
  });
}
