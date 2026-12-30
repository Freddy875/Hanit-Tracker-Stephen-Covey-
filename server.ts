import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import express, { type Request, type Response, type NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import { createServer as createViteServer } from 'vite';
import {
  PREMIUM_CONCEPT,
  PREMIUM_DURATION_DAYS,
  PREMIUM_PRICE_MXN,
  type HabitDimension,
  type HabitFrequency,
} from './shared/knowledge.ts';
import {
  adminDb,
  FieldValue,
  getConfiguredAdminEmail,
  isFirestorePermissionError,
  verifyBearerUser,
  type VerifiedUser,
} from './server/firebaseAdmin.ts';
import {
  extractNoteFromPhoto,
  interpretFreeChat,
  isGeminiConfigured,
  moderateCommunityHabit,
  polishHabitNote,
  rewriteShortReply,
  suggestNewHabitCard,
  transcribeAudio,
} from './server/gemini.ts';
import {
  completeHabitServer,
  getActiveHabitsWithStatus,
  uncompleteHabitServer,
} from './server/habitOps.ts';
import {
  MS_STATE_COOKIE_NAME,
  buildMsAuthorizeUrl,
  consumeMsOAuthState,
  createMsOAuthState,
  disconnectMsTodo,
  exchangeMsCodeAndSave,
  getAppUrl,
  getMsTodoRedirectUri,
  handleMsTodoWebhook,
  hasConfiguredAppUrl,
  isMsTodoConfigured,
  renderOAuthCallbackHtml,
  sendPendingHabitsToMsTodo,
  syncChangesFromMsTodo,
  syncHabitStatusToMsTodo,
} from './server/msTodo.ts';
import {
  createTelegramConnectCode,
  createTelegramLinkToken,
  disconnectTelegramUser,
  ensureTelegramWebhookOnStartup,
  getTelegramBotName,
  getTelegramWebhookStatus,
  handleTelegramWebhook,
  isPreviewAppUrl,
  isTelegramConfigured,
  notifyUserOnTelegram,
  registerTelegramWebhookProductionOnly,
} from './server/telegram.ts';
import {
  chargeUserTokens,
  checkCanSpendTokens,
  getUserTokenState,
} from './server/tokens.ts';

interface AuthedRequest extends Request {
  user?: VerifiedUser;
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '12mb' }));
app.use(cookieParser());

async function requireAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const user = await verifyBearerUser(req);
  if (!user) {
    res.status(401).json({ error: 'Sesión requerida.' });
    return;
  }
  req.user = user;
  next();
}

function handleServerError(res: Response, err: unknown, fallback: string): void {
  console.error('API Error:', err);
  if (err instanceof Error && err.message === 'GEMINI_NOT_CONFIGURED') {
    res.status(503).json({ error: 'Falta configurar GEMINI_API_KEY.' });
    return;
  }
  if (isFirestorePermissionError(err)) {
    res.status(503).json({
      error:
        'El servidor aún no tiene permiso en Firestore (roles/datastore.user en IAM).',
    });
    return;
  }
  res.status(500).json({ error: fallback });
}

// --- Public / Authenticated App Config & Status ---
app.get('/api/config', requireAuth, async (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const banco = (process.env['PAGO_BANCO'] || '').trim();
  const clabe = (process.env['PAGO_CLABE'] || '').trim();
  const titular = (process.env['PAGO_TITULAR'] || '').trim();
  const paymentConfigured = Boolean(banco && clabe && titular);

  let tokenState = null;
  try {
    tokenState = await getUserTokenState(user.uid, user.isAdmin);
  } catch (err) {
    if (!isFirestorePermissionError(err)) {
      console.warn('Token state read warning:', err);
    }
  }

  res.json({
    isAdmin: user.isAdmin,
    adminConfigured: Boolean(getConfiguredAdminEmail()),
    geminiConfigured: isGeminiConfigured(),
    telegramConfigured: isTelegramConfigured(),
    telegramBotName: getTelegramBotName(),
    isPreviewUrl: isPreviewAppUrl(),
    msTodoConfigured: isMsTodoConfigured(),
    msTodoRedirectUri: user.isAdmin ? getMsTodoRedirectUri() : undefined,
    appUrl: user.isAdmin ? getAppUrl() : undefined,
    paymentConfigured,
    paymentDetails: paymentConfigured
      ? {
          banco,
          clabe,
          titular,
          amountMxn: PREMIUM_PRICE_MXN,
          concept: PREMIUM_CONCEPT,
        }
      : null,
    tokenState,
  });
});

// --- Server-authoritative live token state (for instant sync incl. Telegram) ---
app.get('/api/tokens', requireAuth, async (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  try {
    const tokenState = await getUserTokenState(user.uid, user.isAdmin);
    res.json({ tokenState });
  } catch (err) {
    handleServerError(res, err, 'No se pudo consultar el saldo de tokens.');
  }
});

// --- Habit Completion with AI (text = 1 token, audio/photo = 2 tokens) ---
app.post('/api/habits/complete-ai', requireAuth, async (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const { habitId, mode, text, base64Data, mimeType } = req.body as {
    habitId?: string;
    mode?: 'text' | 'audio' | 'photo';
    text?: string;
    base64Data?: string;
    mimeType?: string;
  };

  if (!habitId || !mode || !['text', 'audio', 'photo'].includes(mode)) {
    res.status(400).json({ error: 'Datos incompletos.' });
    return;
  }

  if (!isGeminiConfigured()) {
    res.status(503).json({ error: 'Falta configurar GEMINI_API_KEY.' });
    return;
  }

  const cost = mode === 'text' ? 1 : 2;
  const icon: '💬' | '🎙️' | '🖼️' =
    mode === 'audio' ? '🎙️' : mode === 'photo' ? '🖼️' : '💬';

  try {
    const check = await checkCanSpendTokens(user.uid, cost, user.isAdmin);
    if (!check.allowed) {
      res.status(402).json({
        error: 'NO_TOKENS',
        reason: check.reason,
        tokenState: check.state,
      });
      return;
    }

    let finalNote = '';
    if (mode === 'text') {
      if (!text?.trim()) {
        res.status(400).json({ error: 'Escribe lo que hiciste.' });
        return;
      }
      finalNote = await polishHabitNote(text.trim());
    } else if (mode === 'audio') {
      if (!base64Data) {
        res.status(400).json({ error: 'Falta el audio.' });
        return;
      }
      finalNote = await transcribeAudio(base64Data, mimeType || 'audio/webm');
    } else {
      if (!base64Data) {
        res.status(400).json({ error: 'Falta la foto.' });
        return;
      }
      finalNote = await extractNoteFromPhoto(base64Data, mimeType || 'image/jpeg');
    }

    if (!finalNote) {
      res.status(422).json({ error: 'No pude extraer texto. Intenta de nuevo.' });
      return;
    }

    const result = await completeHabitServer({
      uid: user.uid,
      habitId,
      note: finalNote,
      via: 'app',
    });

    await syncHabitStatusToMsTodo(user.uid, result.habit, true);

    const billed = await chargeUserTokens(user.uid, cost, user.isAdmin, icon);
    const confirmation = `Listo, guardé ${result.habit.name}. Te faltan ${result.remainingPendingCount}.`;

    res.json({
      note: result.note,
      habitId: result.habit.id,
      habitName: result.habit.name,
      entryId: result.entryId,
      confirmation,
      tokenFooter: billed.footer,
      tokenState: billed.state,
    });
  } catch (err) {
    handleServerError(res, err, 'No se pudo procesar tu respuesta. No se cobraron tokens.');
  }
});

// --- Free-form Chat Bubble Endpoint ---
app.post('/api/chat', requireAuth, async (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const { mode, text, base64Data, mimeType, selectedHabitId } = req.body as {
    mode?: 'text' | 'audio' | 'photo';
    text?: string;
    base64Data?: string;
    mimeType?: string;
    selectedHabitId?: string;
  };

  const resolvedMode = mode || 'text';
  const cost = resolvedMode === 'text' ? 1 : 2;
  const icon: '💬' | '🎙️' | '🖼️' =
    resolvedMode === 'audio' ? '🎙️' : resolvedMode === 'photo' ? '🖼️' : '💬';

  if (!isGeminiConfigured()) {
    res.status(503).json({ error: 'Falta configurar GEMINI_API_KEY.' });
    return;
  }

  try {
    const check = await checkCanSpendTokens(user.uid, cost, user.isAdmin);
    if (!check.allowed) {
      res.status(402).json({
        error: 'NO_TOKENS',
        reason: check.reason,
        tokenState: check.state,
      });
      return;
    }

    let userText = (text || '').trim();
    if (resolvedMode === 'audio') {
      if (!base64Data) {
        res.status(400).json({ error: 'Falta el audio.' });
        return;
      }
      userText = await transcribeAudio(base64Data, mimeType || 'audio/webm');
    } else if (resolvedMode === 'photo') {
      if (!base64Data) {
        res.status(400).json({ error: 'Falta la imagen.' });
        return;
      }
      userText = await extractNoteFromPhoto(base64Data, mimeType || 'image/jpeg');
    }

    if (!userText) {
      res.status(400).json({ error: 'Mensaje vacío.' });
      return;
    }

    // Direct habit completion if user already tapped a habit in the bubble
    if (selectedHabitId) {
      const cleaned =
        resolvedMode === 'text' ? await polishHabitNote(userText) : userText;
      const result = await completeHabitServer({
        uid: user.uid,
        habitId: selectedHabitId,
        note: cleaned,
        via: 'chat',
      });
      await syncHabitStatusToMsTodo(user.uid, result.habit, true);
      const billed = await chargeUserTokens(user.uid, cost, user.isAdmin, icon);
      res.json({
        action: 'logged',
        userTranscript: userText,
        habitId: result.habit.id,
        habitName: result.habit.name,
        note: result.note,
        reply: `Listo, guardé ${result.habit.name}. Te faltan ${result.remainingPendingCount}.`,
        tokenFooter: billed.footer,
        tokenState: billed.state,
      });
      return;
    }

    const { habits, completedCount, totalCount } = await getActiveHabitsWithStatus(
      user.uid,
    );
    const pendingCount = Math.max(0, totalCount - completedCount);

    const intent = await interpretFreeChat({
      message: userText,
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
        uid: user.uid,
        habitId: intent.habitId,
        note: intent.cleanedNote || userText,
        via: 'chat',
      });
      await syncHabitStatusToMsTodo(user.uid, result.habit, true);
      const billed = await chargeUserTokens(user.uid, cost, user.isAdmin, icon);
      res.json({
        action: 'logged',
        userTranscript: userText,
        habitId: result.habit.id,
        habitName: result.habit.name,
        note: result.note,
        reply: `Listo, guardé ${result.habit.name}. Te faltan ${result.remainingPendingCount}.`,
        tokenFooter: billed.footer,
        tokenState: billed.state,
      });
      return;
    }

    const billed = await chargeUserTokens(user.uid, cost, user.isAdmin, icon);
    const candidates =
      intent.action === 'disambiguate' && intent.candidateHabitIds
        ? habits
            .filter((h) => intent.candidateHabitIds?.includes(h.id))
            .map((h) => ({ id: h.id, name: h.name, dimension: h.dimension }))
        : undefined;

    res.json({
      action: intent.action,
      userTranscript: userText,
      cleanedNote: intent.cleanedNote || userText,
      candidates,
      reply: intent.reply,
      tokenFooter: billed.footer,
      tokenState: billed.state,
    });
  } catch (err) {
    handleServerError(res, err, 'Error al responder. No se cobraron tokens.');
  }
});

// --- Rewrite Response (1 token) ---
app.post('/api/chat/rewrite', requireAuth, async (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const { text } = req.body as { text?: string };
  if (!text?.trim()) {
    res.status(400).json({ error: 'Falta texto.' });
    return;
  }
  if (!isGeminiConfigured()) {
    res.status(503).json({ error: 'Falta configurar GEMINI_API_KEY.' });
    return;
  }

  try {
    const check = await checkCanSpendTokens(user.uid, 1, user.isAdmin);
    if (!check.allowed) {
      res.status(402).json({
        error: 'NO_TOKENS',
        reason: check.reason,
        tokenState: check.state,
      });
      return;
    }

    const rewritten = await rewriteShortReply(text.trim());
    const billed = await chargeUserTokens(user.uid, 1, user.isAdmin, '🔄');
    res.json({
      reply: rewritten,
      tokenFooter: billed.footer,
      tokenState: billed.state,
    });
  } catch (err) {
    handleServerError(res, err, 'No se pudo reescribir. No se cobraron tokens.');
  }
});

// --- Suggest New Habit Card (0 tokens) ---
app.post('/api/habits/suggest', requireAuth, async (req: AuthedRequest, res: Response) => {
  const { rawHabit, benefit } = req.body as { rawHabit?: string; benefit?: string };
  if (!rawHabit?.trim() || !benefit?.trim()) {
    res.status(400).json({ error: 'Falta el nombre del hábito o su beneficio.' });
    return;
  }
  if (!isGeminiConfigured()) {
    res.status(503).json({ error: 'Falta configurar GEMINI_API_KEY.' });
    return;
  }
  try {
    const suggestion = await suggestNewHabitCard({
      rawHabit: rawHabit.trim(),
      benefit: benefit.trim(),
    });
    res.json(suggestion);
  } catch (err) {
    handleServerError(res, err, 'No se pudo generar la sugerencia del hábito.');
  }
});

// --- Free audio transcription for creating a new habit in Community (0 tokens) ---
app.post('/api/habits/transcribe-free', requireAuth, async (req: AuthedRequest, res: Response) => {
  const { base64Data, mimeType } = req.body as {
    base64Data?: string;
    mimeType?: string;
  };
  if (!base64Data) {
    res.status(400).json({ error: 'Falta el audio.' });
    return;
  }
  if (!isGeminiConfigured()) {
    res.status(503).json({ error: 'Falta configurar GEMINI_API_KEY.' });
    return;
  }
  try {
    const text = await transcribeAudio(base64Data, mimeType || 'audio/webm');
    res.json({ text: text.trim().slice(0, 160) });
  } catch (err) {
    handleServerError(res, err, 'No se pudo transcribir el audio.');
  }
});

// --- Mirror manual completion/uncompletion to Microsoft To Do (0 tokens) ---
app.post('/api/habits/sync-mstodo', requireAuth, async (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const { habitId, completed } = req.body as { habitId?: string; completed?: boolean };
  if (!habitId || typeof completed !== 'boolean') {
    res.status(400).json({ error: 'Datos incompletos.' });
    return;
  }
  try {
    const hSnap = await adminDb
      .collection('users')
      .doc(user.uid)
      .collection('habits')
      .doc(habitId)
      .get();
    if (hSnap.exists) {
      await syncHabitStatusToMsTodo(
        user.uid,
        hSnap.data() as Parameters<typeof syncHabitStatusToMsTodo>[1],
        completed,
      );
    }
    res.json({ ok: true });
  } catch {
    res.json({ ok: false });
  }
});

// --- Community Publish with Server-Side Moderation (0 tokens) ---
app.post('/api/community/publish', requireAuth, async (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const { name, benefit, example, dimension, frequency, publishMode, customDisplayName } =
    req.body as {
      name?: string;
      benefit?: string;
      example?: string;
      dimension?: HabitDimension;
      frequency?: HabitFrequency;
      publishMode?: 'anon' | 'named';
      customDisplayName?: string;
    };

  if (
    !name?.trim() ||
    !benefit?.trim() ||
    !example?.trim() ||
    !dimension ||
    !['Físico', 'Mental', 'Espiritual', 'Social'].includes(dimension)
  ) {
    res.status(400).json({ error: 'Completa todos los campos del hábito.' });
    return;
  }

  if (!isGeminiConfigured()) {
    res.status(503).json({ error: 'Falta configurar GEMINI_API_KEY para revisar la publicación.' });
    return;
  }

  try {
    const mod = await moderateCommunityHabit({
      name: name.trim(),
      benefit: benefit.trim(),
      example: example.trim(),
    });

    if (!mod.allowed) {
      res.status(422).json({ allowed: false, reason: mod.reason });
      return;
    }

    const id = `comm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const authorDisplayName =
      publishMode === 'anon'
        ? 'Anónimo'
        : (customDisplayName?.trim() || user.name || 'Usuario').slice(0, 80);

    const docData = {
      id,
      name: name.trim().slice(0, 80),
      benefit: benefit.trim().slice(0, 300),
      example: example.trim().slice(0, 400),
      dimension,
      frequency: frequency === 'weekly' ? 'weekly' : 'daily',
      authorId: user.uid,
      authorDisplayName,
      isCovey: false,
      hidden: false,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };

    await adminDb.collection('communityHabits').doc(id).set(docData);
    res.json({ allowed: true, communityHabitId: id, authorDisplayName });
  } catch (err) {
    handleServerError(res, err, 'No se pudo publicar en la Comunidad.');
  }
});

// --- Admin: Approve or Reject Payment (deletes receipt image after decision) ---
app.post(
  '/api/admin/payments/:paymentId/decision',
  requireAuth,
  async (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    if (!user.isAdmin) {
      res.status(403).json({ error: 'Solo el administrador puede revisar pagos.' });
      return;
    }

    const { paymentId } = req.params;
    const { decision, rejectionReason } = req.body as {
      decision?: 'approved' | 'rejected';
      rejectionReason?: string;
    };

    if (!paymentId || (decision !== 'approved' && decision !== 'rejected')) {
      res.status(400).json({ error: 'Decisión inválida.' });
      return;
    }
    if (decision === 'rejected' && !rejectionReason?.trim()) {
      res.status(400).json({ error: 'Indica el motivo del rechazo.' });
      return;
    }

    try {
      const paymentRef = adminDb.collection('payments').doc(paymentId);
      const snap = await paymentRef.get();
      if (!snap.exists) {
        res.status(404).json({ error: 'Pago no encontrado.' });
        return;
      }
      const pData = snap.data() as { userId: string; status: string };
      if (pData.status !== 'pending') {
        res.status(409).json({ error: 'Este pago ya fue revisado.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const batch = adminDb.batch();

      // Always delete receipt screenshot after decision, keep payment record
      batch.update(paymentRef, {
        status: decision,
        rejectionReason:
          decision === 'rejected' ? rejectionReason!.trim().slice(0, 300) : '',
        reviewedAt: nowIso,
        receiptImageDataUrl: '',
        updatedAt: FieldValue.serverTimestamp(),
      });

      let premiumUntilIso = '';
      if (decision === 'approved') {
        premiumUntilIso = new Date(
          Date.now() + PREMIUM_DURATION_DAYS * 24 * 60 * 60 * 1000,
        ).toISOString();
        batch.update(adminDb.collection('users').doc(pData.userId), {
          plan: 'premium',
          premiumUntil: premiumUntilIso,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      await batch.commit();

      if (decision === 'approved') {
        await notifyUserOnTelegram(
          pData.userId,
          '⭐ ¡Tu pago fue aprobado! Ya tienes Premium por 30 días (40 tokens/día y 200/semana).',
        );
      } else {
        await notifyUserOnTelegram(
          pData.userId,
          `⚠️ Tu comprobante fue rechazado: ${rejectionReason!.trim()}. Puedes enviar uno nuevo en /premium.`,
        );
      }

      res.json({ ok: true, status: decision, premiumUntil: premiumUntilIso });
    } catch (err) {
      handleServerError(res, err, 'No se pudo actualizar el pago.');
    }
  },
);

// --- Telegram Routes ---
app.post('/api/telegram/link', requireAuth, async (req: AuthedRequest, res: Response) => {
  if (!isTelegramConfigured()) {
    res.status(503).json({ error: 'Falta configurar Telegram.' });
    return;
  }
  try {
    const link = await createTelegramLinkToken(req.user!.uid);
    res.json(link);
  } catch (err) {
    handleServerError(res, err, 'No se pudo generar el enlace de Telegram.');
  }
});

app.post('/api/telegram/code', requireAuth, async (req: AuthedRequest, res: Response) => {
  if (!isTelegramConfigured()) {
    res.status(503).json({ error: 'Falta configurar Telegram.' });
    return;
  }
  try {
    const data = await createTelegramConnectCode(req.user!.uid);
    res.json(data);
  } catch (err) {
    handleServerError(res, err, 'No se pudo generar el código de conexión.');
  }
});

app.post('/api/telegram/disconnect', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    await disconnectTelegramUser(req.user!.uid);
    res.json({ ok: true });
  } catch (err) {
    handleServerError(res, err, 'No se pudo desconectar Telegram.');
  }
});

app.get(
  '/api/telegram/webhook-status',
  requireAuth,
  async (req: AuthedRequest, res: Response) => {
    if (!req.user!.isAdmin) {
      res.status(403).json({ error: 'Solo el administrador.' });
      return;
    }
    try {
      const status = await getTelegramWebhookStatus();
      res.json(status);
    } catch (err) {
      handleServerError(res, err, 'No se pudo consultar el estado del webhook.');
    }
  },
);

app.post(
  '/api/telegram/register-webhook',
  requireAuth,
  async (req: AuthedRequest, res: Response) => {
    if (!req.user!.isAdmin) {
      res.status(403).json({ error: 'Solo el administrador.' });
      return;
    }
    try {
      const result = await registerTelegramWebhookProductionOnly();
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      handleServerError(res, err, 'No se pudo registrar el webhook.');
    }
  },
);

app.post('/api/telegram/webhook', (req, res) => {
  void handleTelegramWebhook(req, res);
});

// --- Microsoft To Do OAuth & Sync Routes ---
const MS_STATE_COOKIE_OPTS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/auth/ms-todo/callback',
};

app.get('/api/ms-todo/auth-url', requireAuth, (req: AuthedRequest, res: Response) => {
  if (!isMsTodoConfigured()) {
    res.status(503).json({ error: 'Falta configurar Microsoft To Do.' });
    return;
  }
  if (process.env['NODE_ENV'] === 'production' && !hasConfiguredAppUrl()) {
    res.status(503).json({
      error: 'Falta configurar la variable APP_URL en el servidor publicado.',
    });
    return;
  }
  const { state, nonce } = createMsOAuthState(req.user!.uid);
  res.cookie(MS_STATE_COOKIE_NAME, nonce, {
    ...MS_STATE_COOKIE_OPTS,
    maxAge: 10 * 60 * 1000,
  });
  res.json({ url: buildMsAuthorizeUrl(state) });
});

app.get(
  ['/auth/ms-todo/callback', '/auth/ms-todo/callback/'],
  async (req: Request, res: Response) => {
    const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
    const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
    const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
    const nonce = req.cookies?.[MS_STATE_COOKIE_NAME] as string | undefined;

    res.clearCookie(MS_STATE_COOKIE_NAME, MS_STATE_COOKIE_OPTS);

    const uid = consumeMsOAuthState(state, nonce);
    if (error || !code || !uid) {
      res
        .status(400)
        .type('html')
        .send(renderOAuthCallbackHtml(false, error || 'Estado de autorización inválido.'));
      return;
    }

    try {
      await exchangeMsCodeAndSave(uid, code);
      res.status(200).type('html').send(renderOAuthCallbackHtml(true));
    } catch (err) {
      console.error('MS To Do OAuth callback error:', err);
      res
        .status(500)
        .type('html')
        .send(renderOAuthCallbackHtml(false, 'No se pudo completar la conexión con Microsoft.'));
    }
  },
);

app.post('/api/ms-todo/send', requireAuth, async (req: AuthedRequest, res: Response) => {
  if (!isMsTodoConfigured()) {
    res.status(503).json({ error: 'Falta configurar Microsoft To Do.' });
    return;
  }
  try {
    const result = await sendPendingHabitsToMsTodo(req.user!.uid);
    res.json(result);
  } catch (err) {
    if (err instanceof Error) {
      if (err.message === 'MS_TODO_NOT_CONNECTED') {
        res.status(400).json({ error: 'Primero conecta tu cuenta de Microsoft To Do.' });
        return;
      }
      if (err.message === 'MS_TOKEN_REFRESH_FAILED' || err.message === 'invalid_grant') {
        res.status(401).json({
          error: 'Tu sesión de Microsoft expiró. Vuelve a conectar tu cuenta.',
        });
        return;
      }
      if (err.message === 'MS_TODO_CREATE_LIST_FAILED') {
        res.status(502).json({
          error: 'Microsoft To Do no permitió crear la lista "Mis hábitos". Intenta de nuevo.',
        });
        return;
      }
    }
    handleServerError(res, err, 'No se pudieron enviar tus hábitos a Microsoft To Do.');
  }
});

app.post('/api/ms-todo/sync', requireAuth, async (req: AuthedRequest, res: Response) => {
  if (!isMsTodoConfigured()) {
    res.json({ synced: false, updatedCount: 0 });
    return;
  }
  try {
    const result = await syncChangesFromMsTodo(req.user!.uid);
    res.json(result);
  } catch {
    res.json({ synced: false, updatedCount: 0 });
  }
});

app.post('/api/ms-todo/disconnect', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    await disconnectMsTodo(req.user!.uid);
    res.json({ ok: true });
  } catch (err) {
    handleServerError(res, err, 'No se pudo desconectar Microsoft To Do.');
  }
});

app.post('/api/ms-todo/webhook', (req, res) => {
  void handleMsTodoWebhook(req, res);
});

// --- Undo last habit from chat bubble (0 tokens) ---
app.post('/api/habits/uncomplete', requireAuth, async (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const { habitId } = req.body as { habitId?: string };
  if (!habitId) {
    res.status(400).json({ error: 'Falta habitId.' });
    return;
  }
  try {
    const { habit } = await uncompleteHabitServer({ uid: user.uid, habitId });
    await syncHabitStatusToMsTodo(user.uid, habit, false);
    res.json({ ok: true, habitName: habit.name });
  } catch (err) {
    handleServerError(res, err, 'No se pudo desmarcar el hábito.');
  }
});

// --- Mount Vite or Static Production Build ---
async function startServer() {
  const port = Number(process.env['PORT'] || 3000);
  const httpServer = http.createServer(app);

  if (process.env['NODE_ENV'] !== 'production') {
    const hmrDisabled = process.env['DISABLE_HMR'] === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: hmrDisabled ? false : { server: httpServer },
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve('dist');
    app.use(express.static(distPath));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Mis hábitos server listening on http://0.0.0.0:${port}`);
    // Automatically verify & fix Telegram webhook on published startup (never in preview)
    void ensureTelegramWebhookOnStartup();
  });
}

startServer();
