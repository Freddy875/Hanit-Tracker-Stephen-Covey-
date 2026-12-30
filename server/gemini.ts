import { GoogleGenAI } from '@google/genai';
import type { HabitDimension, HabitFrequency } from '../shared/knowledge.ts';

function getApiKey(): string {
  const key = (process.env['GEMINI_API_KEY'] || '').trim();
  if (!key || key === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_NOT_CONFIGURED');
  }
  return key;
}

let sharedAi: GoogleGenAI | null = null;
let sharedAudioAi: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI {
  const apiKey = getApiKey();
  if (!sharedAi) {
    sharedAi = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return sharedAi;
}

function getAudioAiClient(): GoogleGenAI {
  const apiKey = getApiKey();
  if (!sharedAudioAi) {
    sharedAudioAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return sharedAudioAi;
}

export function isGeminiConfigured(): boolean {
  const key = (process.env['GEMINI_API_KEY'] || '').trim();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY');
}

export async function transcribeAudio(
  base64Audio: string,
  mimeType: string,
): Promise<string> {
  const audioAi = getAudioAiClient();
  const interaction = await audioAi.interactions.create({
    model: 'gemini-3.5-transcribe',
    input: [
      {
        type: 'audio',
        data: base64Audio,
        mime_type: mimeType || 'audio/webm',
      },
      {
        type: 'text',
        text: 'Transcribe este audio en español de México con ortografía correcta, sin agregar ni inventar palabras. Devuelve únicamente la transcripción.',
      },
    ],
    store: false,
  });
  return (interaction.output_text || '').trim();
}

export async function extractNoteFromPhoto(
  base64Image: string,
  mimeType: string,
): Promise<string> {
  const ai = getAiClient();
  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: [
      {
        type: 'image',
        data: base64Image,
        mime_type: mimeType || 'image/jpeg',
      },
      {
        type: 'text',
        text: 'Si la imagen contiene texto legible, extrae ese texto con fidelidad. Si no tiene texto, describe en una sola frase sencilla en español de México lo que se ve. No inventes datos ni agregues comentarios.',
      },
    ],
    generation_config: { thinking_level: 'low' },
    store: false,
  });
  return (interaction.output_text || '').trim();
}

export async function polishHabitNote(rawNote: string): Promise<string> {
  const ai = getAiClient();
  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction:
      'Corrige únicamente ortografía y puntuación del texto del usuario en español de México. Conserva exactamente lo que dijo. Nunca agregues datos, nunca cambies el sentido y nunca hagas preguntas. Devuelve solo el texto corregido.',
    input: rawNote,
    generation_config: { thinking_level: 'minimal' },
    store: false,
  });
  const polished = (interaction.output_text || '').trim();
  return polished || rawNote.trim();
}

export interface ChatHabitContext {
  id: string;
  name: string;
  dimension: HabitDimension;
  completed: boolean;
}

export interface ChatIntentResult {
  action: 'log_habit' | 'disambiguate' | 'suggest_new' | 'reply_only';
  habitId?: string;
  candidateHabitIds?: string[];
  cleanedNote?: string;
  reply: string;
}

export async function interpretFreeChat(params: {
  message: string;
  habits: ChatHabitContext[];
  pendingCount: number;
}): Promise<ChatIntentResult> {
  const ai = getAiClient();
  const habitListText = params.habits
    .map(
      (h) =>
        `- id="${h.id}" | nombre="${h.name}" | dimensión="${h.dimension}" | hoy=${h.completed ? 'hecho' : 'pendiente'}`,
    )
    .join('\n');

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction: `Eres el asistente de "Mis hábitos" en español de México. Tono amable y muy breve.
Reglas estrictas:
1. Respuesta "reply": UNA sola frase de máximo 15 palabras (dos frases solo si el usuario pide explicar cómo usar la app o agregar hábitos).
2. Si el usuario cuenta algo que hizo y corresponde claramente a UNO de sus hábitos:
   - action = "log_habit", habitId = ese id, cleanedNote = su texto solo con ortografía corregida (sin inventar datos).
   - No hagas más preguntas, no pidas partes faltantes y no califiques.
   - Ejemplo de reply: "Listo, guardé Ejercicio. Te faltan 4."
3. Si podría corresponder a 2 o 3 hábitos:
   - action = "disambiguate", candidateHabitIds = arreglo de 2 o 3 ids, cleanedNote = su texto corregido.
   - reply breve como: "¿A cuál hábito lo guardo?"
4. Si cuenta algo positivo que NO corresponde a ninguno de sus hábitos:
   - action = "suggest_new", cleanedNote = su texto.
   - reply exacto: "¿Quieres agregarlo como hábito nuevo?"
5. Si dice que no hizo un hábito:
   - action = "reply_only", reply: "Está bien, mañana será."
6. Si pregunta cómo usar la app o cómo agregar hábitos:
   - action = "reply_only", explica breve y claro en máximo 2 frases cortas.

Hábitos actuales del usuario (pendientes ahora: ${params.pendingCount}):
${habitListText}`,
    input: params.message,
    generation_config: { thinking_level: 'low' },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['log_habit', 'disambiguate', 'suggest_new', 'reply_only'],
          },
          habitId: { type: 'string' },
          candidateHabitIds: {
            type: 'array',
            items: { type: 'string' },
          },
          cleanedNote: { type: 'string' },
          reply: { type: 'string' },
        },
        required: ['action', 'reply'],
      },
    },
    store: false,
  });

  const parsed = JSON.parse(interaction.output_text || '{}') as ChatIntentResult;
  return {
    action: parsed.action || 'reply_only',
    habitId: parsed.habitId,
    candidateHabitIds: Array.isArray(parsed.candidateHabitIds)
      ? parsed.candidateHabitIds.slice(0, 3)
      : undefined,
    cleanedNote: parsed.cleanedNote,
    reply: parsed.reply || 'Listo, aquí estoy para ayudarte.',
  };
}

export async function rewriteShortReply(previousReply: string): Promise<string> {
  const ai = getAiClient();
  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction:
      'Reescribe el mensaje en español de México de otra manera amable, manteniendo el mismo significado. Máximo una frase de 15 palabras. No agregues preguntas ni datos nuevos.',
    input: previousReply,
    generation_config: { thinking_level: 'minimal' },
    store: false,
  });
  return (interaction.output_text || previousReply).trim();
}

export interface SuggestedHabitCard {
  isPositive: boolean;
  positiveSuggestion?: string;
  name: string;
  benefit: string;
  dimension: HabitDimension;
  frequency: HabitFrequency;
  example: string;
}

export async function suggestNewHabitCard(params: {
  rawHabit: string;
  benefit: string;
}): Promise<SuggestedHabitCard> {
  const ai = getAiClient();
  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction: `Eres asistente de "Mis hábitos" en español de México.
Solo se permiten hábitos positivos (de los que se completan con "Hoy sí lo hice").
- Si el hábito está escrito como algo que quiere dejar o evitar (ej. "dejar el celular", "no fumar", "no comer azúcar"), pon isPositive=false y sugiere una versión positiva concreta en positiveSuggestion y en name (ej. "Leer 10 minutos antes de dormir").
- Si ya es positivo, isPositive=true.
- name: corto, 2 a 6 palabras.
- benefit: conserva las palabras del usuario, solo corrige ortografía si hace falta. Nunca inventes otro beneficio.
- dimension: una de "Físico", "Mental", "Espiritual", "Social".
- frequency: "daily" o "weekly".
- example: una frase realista en primera persona en español de México de cómo responder al completarlo.`,
    input: `Hábito: ${params.rawHabit}\nBeneficio dicho por el usuario: ${params.benefit}`,
    generation_config: { thinking_level: 'low' },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          isPositive: { type: 'boolean' },
          positiveSuggestion: { type: 'string' },
          name: { type: 'string' },
          benefit: { type: 'string' },
          dimension: {
            type: 'string',
            enum: ['Físico', 'Mental', 'Espiritual', 'Social'],
          },
          frequency: {
            type: 'string',
            enum: ['daily', 'weekly'],
          },
          example: { type: 'string' },
        },
        required: ['isPositive', 'name', 'benefit', 'dimension', 'frequency', 'example'],
      },
    },
    store: false,
  });

  const data = JSON.parse(interaction.output_text || '{}') as SuggestedHabitCard;
  return {
    isPositive: Boolean(data.isPositive),
    positiveSuggestion: data.positiveSuggestion,
    name: (data.name || params.rawHabit).trim().slice(0, 80),
    benefit: (data.benefit || params.benefit).trim().slice(0, 300),
    dimension: (['Físico', 'Mental', 'Espiritual', 'Social'].includes(data.dimension)
      ? data.dimension
      : 'Mental') as HabitDimension,
    frequency: data.frequency === 'weekly' ? 'weekly' : 'daily',
    example: (data.example || `Hoy completé ${params.rawHabit.trim()}.`).trim().slice(0, 400),
  };
}

export interface ModerationResult {
  allowed: boolean;
  reason: string;
}

export async function moderateCommunityHabit(params: {
  name: string;
  benefit: string;
  example: string;
}): Promise<ModerationResult> {
  const ai = getAiClient();
  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction: `Revisa si un hábito puede publicarse en la Comunidad de "Mis hábitos".
NO se publica si:
1. Incluye nombres propios de otras personas reales, teléfonos, correos, direcciones u otros datos personales.
2. Tiene insultos, odio, contenido sexual o publicidad/promoción comercial.
3. Presenta como bueno algo que daña: autolesión, dejar de comer, dietas extremas, drogas, violencia, o dejar un tratamiento o medicamento médico.
4. Promete curar una enfermedad.

Si cumple las reglas, responde allowed=true y reason="".
Si NO cumple, responde allowed=false y explica el motivo en UNA sola frase amable en español de México.`,
    input: `Nombre: ${params.name}\nBeneficio: ${params.benefit}\nEjemplo: ${params.example}`,
    generation_config: { thinking_level: 'low' },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          allowed: { type: 'boolean' },
          reason: { type: 'string' },
        },
        required: ['allowed', 'reason'],
      },
    },
    store: false,
  });

  const data = JSON.parse(interaction.output_text || '{}') as ModerationResult;
  return {
    allowed: Boolean(data.allowed),
    reason: data.reason || (data.allowed ? '' : 'Este hábito no cumple las reglas de la Comunidad.'),
  };
}

export async function synthesizeSpeechWav(text: string): Promise<Buffer> {
  const audioAi = getAudioAiClient();
  const interaction = await audioAi.interactions.create({
    model: 'gemini-3.8-flash-lite-tts',
    input: [
      {
        type: 'text',
        text,
        annotations: [
          {
            type: 'speech_metadata',
            style: 'Amable, clara y natural en español de México',
          },
        ],
      },
    ],
    response_format: { type: 'audio' },
    generation_config: {
      speech_config: [
        {
          language: 'es-US',
          voice: 'Kore',
        },
      ],
    },
    store: false,
  });

  const audio = interaction.output_audio;
  if (!audio?.data) {
    throw new Error('TTS_EMPTY_AUDIO');
  }
  return Buffer.from(audio.data, 'base64');
}
