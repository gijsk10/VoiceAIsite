import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import {
  buildAssContent,
  buildServerBeatTimings,
  buildSrtContent,
  encodeWavBuffer,
  parseWavBuffer,
  renderVerticalVideoMp4,
  trimSilencesServer,
  type ServerBeat,
  type ServerCaptionStyle,
} from './server/videoEngine.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const JOBS_ROOT = path.resolve(os.tmpdir(), 'tempovoice-jobs');
const JOB_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const MAX_JOBS = 40;
const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const ALLOWED_VOICES = ['Puck', 'Kore', 'Charon', 'Fenrir', 'Zephyr'] as const;
type AllowedVoice = (typeof ALLOWED_VOICES)[number];

type PaceMode = 'tiktok' | 'normal' | 'dramatic';

interface IncomingBeat {
  id?: string;
  speaker: string;
  text: string;
  emotion?: string;
  style?: string;
}

interface IncomingSpeaker {
  name: string;
  voice: string;
  tone?: string;
}

interface JobRecord {
  id: string;
  status: 'processing' | 'completed' | 'failed';
  createdAt: number;
  updatedAt: number;
  title: string;
  mode: 'monologue' | 'dialogue';
  paceMode: PaceMode;
  captionStyle: ServerCaptionStyle;
  jumpCuts: boolean;
  speed: number;
  durationSec?: number;
  originalDurationSec?: number;
  removedSilenceSec?: number;
  cutsCount?: number;
  speakers?: Array<{ name: string; voice: AllowedVoice; tone: string }>;
  beats?: ServerBeat[];
  error?: string;
}

const jobsMap = new Map<string, JobRecord>();

// Ensure confined job storage exists
fs.mkdirSync(JOBS_ROOT, { recursive: true });

// Shared Gemini client for script structuring and emotional directing.
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Dedicated v1beta client for Gemini 3.8 TTS models.
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

function sanitizeVoice(voice?: string): AllowedVoice {
  if (voice && (ALLOWED_VOICES as readonly string[]).includes(voice)) {
    return voice as AllowedVoice;
  }
  return 'Puck';
}

function sanitizePaceMode(raw: unknown): PaceMode {
  return raw === 'normal' || raw === 'dramatic' ? raw : 'tiktok';
}

function sanitizeCaptionStyle(raw: unknown, isDialogue: boolean): ServerCaptionStyle {
  if (raw === 'subtitle' || raw === 'dialogue' || raw === 'bold-hook') return raw;
  return isDialogue ? 'dialogue' : 'bold-hook';
}

function stripLeadingSpeaker(text: string, speaker: string): string {
  const escaped = speaker.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!escaped) return text.trim();
  const re = new RegExp(`^${escaped}\\s*:\\s*`, 'i');
  return text.trim().replace(re, '').trim();
}

function composeStyle(baseStyle: string | undefined, paceMode: PaceMode): string {
  const clean = (baseStyle ?? '').trim();
  const paceCue =
    paceMode === 'tiktok'
      ? 'Brisk TikTok creator pacing, punchy articulation, zero dead air, high listener retention'
      : paceMode === 'dramatic'
        ? 'Expressive cinematic pacing, deliberate tension, rich dynamic contrast'
        : 'Natural conversational pacing, warm clarity, human rhythm';

  if (!clean) return paceCue;
  if (clean.toLowerCase().includes('tiktok') || clean.toLowerCase().includes('pacing')) {
    return clean;
  }
  return `${clean}. ${paceCue}`;
}

function getBaseUrl(req: Request): string {
  const configured = process.env.APP_URL?.trim();
  if (configured && configured.startsWith('http') && !configured.includes('MY_APP_URL')) {
    return configured.replace(/\/+$/, '');
  }
  const forwardedProto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim();
  const proto = forwardedProto || req.protocol || 'https';
  const host = (req.headers['x-forwarded-host'] as string | undefined)?.split(',')[0]?.trim() || req.get('host') || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

function resolveJobPath(jobId: string, filename?: string): string | null {
  if (!UUID_V4_RE.test(jobId)) return null;
  const dir = path.resolve(JOBS_ROOT, jobId);
  if (!dir.startsWith(JOBS_ROOT + path.sep)) return null;
  if (!filename) return dir;
  const safeName = path.basename(filename);
  const full = path.resolve(dir, safeName);
  if (!full.startsWith(dir + path.sep)) return null;
  return full;
}

async function pruneOldJobs(): Promise<void> {
  const now = Date.now();
  const entries = Array.from(jobsMap.values()).sort((a, b) => b.createdAt - a.createdAt);

  for (let i = 0; i < entries.length; i++) {
    const job = entries[i];
    const expired = now - job.createdAt > JOB_TTL_MS;
    const overLimit = i >= MAX_JOBS;
    if (expired || overLimit) {
      jobsMap.delete(job.id);
      const dir = resolveJobPath(job.id);
      if (dir) {
        await fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined);
      }
    }
  }
}

setInterval(() => {
  void pruneOldJobs();
}, 15 * 60 * 1000).unref();

function getConfiguredApiToken(): string {
  return (process.env.TEMPOVOICE_API_TOKEN || '').trim();
}

function timingSafeMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function requireAutomationAuth(req: Request, res: Response, next: NextFunction): void {
  const expected = getConfiguredApiToken();
  if (!expected) {
    next();
    return;
  }
  const authHeader = req.headers.authorization || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const xApiKey = typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'].trim() : '';
  const provided = bearer || xApiKey;

  if (!provided || !timingSafeMatch(provided, expected)) {
    res.status(401).json({
      error: 'Niet geautoriseerd. Stuur header "Authorization: Bearer <TEMPOVOICE_API_TOKEN>" mee.',
    });
    return;
  }
  next();
}

function getFriendlyApiError(err: unknown, fallbackMessage: string): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const statusMaybe = (err as { status?: number })?.status;

  if (
    statusMaybe === 403 ||
    raw.includes('PERMISSION_DENIED') ||
    raw.includes('API_KEY_INVALID') ||
    raw.includes('API key not valid')
  ) {
    return {
      status: 403,
      message:
        'De API-sleutel ontbreekt of is ongeldig. Controleer de sleutel in Settings > Secrets en probeer het opnieuw.',
    };
  }

  if (statusMaybe === 429 || raw.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      message:
        'Het limiet van de API is tijdelijk bereikt. Wacht heel even of controleer je API-tier in Settings > Secrets.',
    };
  }

  if (statusMaybe === 404 || raw.includes('NOT_FOUND')) {
    return {
      status: 404,
      message: 'Het spraak- of regiemodel kon niet worden gevonden. Controleer de serverconfiguratie.',
    };
  }

  if (!process.env.GEMINI_API_KEY) {
    return {
      status: 500,
      message: 'Er is geen GEMINI_API_KEY ingesteld op de server. Stel deze in via Settings > Secrets.',
    };
  }

  return {
    status: typeof statusMaybe === 'number' && statusMaybe >= 400 && statusMaybe < 600 ? statusMaybe : 500,
    message: raw ? `${fallbackMessage}: ${raw}` : fallbackMessage,
  };
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 1): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const status = (err as { status?: number })?.status;
      const retryable = !status || status >= 500 || status === 429;
      if (attempt < maxRetries && retryable) {
        await new Promise((resolve) => setTimeout(resolve, 650 * (attempt + 1)));
        continue;
      }
      break;
    }
  }
  throw lastError;
}

async function runDirectScript(params: {
  rawScript: string;
  paceMode: PaceMode;
  modePreference: 'auto' | 'monologue' | 'dialogue';
  languageHint: string;
}): Promise<{
  title: string;
  mode: 'monologue' | 'dialogue';
  speakers: Array<{ name: string; suggestedVoice: AllowedVoice; tone: string }>;
  beats: ServerBeat[];
}> {
  const { rawScript, paceMode, modePreference, languageHint } = params;

  const paceGuidance =
    paceMode === 'tiktok'
      ? 'Split into short, rapid-fire TikTok beats (roughly 6 to 15 words per beat) optimized for viewer retention. Make the opening beat an electric hook. Keep energy tight and crisp.'
      : paceMode === 'dramatic'
        ? 'Split into cinematic beats with clear emotional build-up, tension, and payoff. Use strategic breaths before reveals.'
        : 'Split into clean, natural spoken beats that feel human, engaging, and effortless to listen to.';

  const modeGuidance =
    modePreference === 'monologue'
      ? 'Treat the script as a single-speaker monologue with speaker name "Verteller" (unless a single clear name is given).'
      : modePreference === 'dialogue'
        ? 'Structure the script as a crisp 2-speaker dialogue with distinct character names and lively interplay (including subtle backchannels like |ja|, |echt?|, |mhm| where natural).'
        : 'Automatically detect whether the script is a monologue (1 speaker, e.g. "Verteller") or a dialogue (2 distinct speakers). If there are speaker labels like "Host:", "Vriend:", "Alex:", preserve those clean names. Prefer at most 2 speakers for dialogue so multi-speaker TTS stays maximally natural.';

  const langGuidance =
    languageHint === 'nl-NL'
      ? 'Keep all spoken text in natural Dutch.'
      : languageHint === 'en-US'
        ? 'Keep all spoken text in natural English.'
        : 'Preserve the exact language of the user script (Dutch, English, or natural mixed slang).';

  const systemInstruction = `You are a top-tier voiceover director for high-retention short-form video (TikTok, Reels, Shorts) and expressive audio storytelling.

Your job is to take a raw script (for instance written by Claude) and turn it into an expressive, ready-to-voice beat sheet for Gemini 3.8 TTS.

Rules:
1. Preserve the user's meaning, facts, jokes, and exact language. Do NOT rewrite it into a different story or add fluff paragraphs. You may remove redundant stage directions in parentheses like "(lacht)" or "(pauze)" and convert them into actual inline vocal cues or style instructions!
2. ${langGuidance}
3. ${modeGuidance}
4. ${paceGuidance}
5. Expressive inline vocal cues supported by Gemini 3.8 TTS:
   - Vocal bursts: <breath>, <laugh>, <gasp>
   - Backchannels (best in dialogue): |ja|, |echt?|, |mhm|, |yeah|, |precies|
   Use them tastefully where a real voice actor would actually breathe, gasp at a twist, or chuckle — NOT on every single beat.
6. For each beat:
   - "speaker": short clean speaker name (without colon)
   - "text": exact spoken line (without leading "Speaker:" prefix), with optional inline cues
   - "emotion": short Dutch emotion label (1–2 words, e.g. "Explosieve hook", "Enthousiast", "Gefluisterd", "Sarcasme", "Geschrokken", "Urgent", "Warm", "Lachend", "Droogkomisch", "Spannend")
   - "style": vivid, concise ENGLISH acting instruction for TTS (6–16 words, e.g. "Fast breathless hook, excited upward inflection, sharp punchy energy")
7. For each unique speaker, assign a fitting Gemini 3.8 TTS voice from: Puck (energetic, bright, youthful, great for hooks), Kore (warm, expressive, crisp, confident), Charon (deep, calm, grounded storyteller), Fenrir (bold, intense, punchy dramatic), Zephyr (light, friendly, conversational, playful). Make sure dialogue speakers get contrasting voices.
8. Strip markdown formatting (*, **, #, bullet dashes) from spoken text.`;

  const interaction = await withRetry(() =>
    ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: systemInstruction,
      input: rawScript,
      generation_config: {
        thinking_level: 'low',
      },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            title: { type: 'string', description: 'Short punchy title in the script language (max 6 words).' },
            mode: { type: 'string', enum: ['monologue', 'dialogue'] },
            speakers: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  suggestedVoice: {
                    type: 'string',
                    enum: ['Puck', 'Kore', 'Charon', 'Fenrir', 'Zephyr'],
                  },
                  tone: { type: 'string', description: 'Short Dutch description of speaker vibe.' },
                },
                required: ['name', 'suggestedVoice', 'tone'],
              },
            },
            beats: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  speaker: { type: 'string' },
                  text: { type: 'string' },
                  emotion: { type: 'string' },
                  style: { type: 'string' },
                },
                required: ['speaker', 'text', 'emotion', 'style'],
              },
            },
          },
          required: ['title', 'mode', 'speakers', 'beats'],
        },
      },
      store: false,
    }),
  );

  const rawJson = interaction.output_text?.trim();
  if (!rawJson) {
    throw new Error('Geen gestructureerde regie ontvangen.');
  }

  const parsed = JSON.parse(rawJson) as {
    title?: string;
    mode?: 'monologue' | 'dialogue';
    speakers?: Array<{ name: string; suggestedVoice: string; tone: string }>;
    beats?: Array<{ speaker: string; text: string; emotion: string; style: string }>;
  };

  const beats: ServerBeat[] = (parsed.beats ?? [])
    .filter((b) => b && typeof b.text === 'string' && b.text.trim().length > 0)
    .map((b, idx) => {
      const speaker = (b.speaker || 'Verteller').replace(/:\s*$/, '').trim();
      return {
        id: `beat-${idx + 1}`,
        speaker,
        text: stripLeadingSpeaker(b.text, speaker),
        emotion: (b.emotion || 'Natuurlijk').trim(),
        style: (b.style || 'Clear, expressive conversational delivery').trim(),
      };
    });

  if (beats.length === 0) {
    throw new Error('Er konden geen spreekregels uit het script worden gehaald.');
  }

  const uniqueBeatSpeakers = Array.from(new Set(beats.map((b) => b.speaker)));
  const incomingSpeakerMap = new Map(
    (parsed.speakers ?? []).map((s) => [s.name.trim().toLowerCase(), s]),
  );

  const speakers = uniqueBeatSpeakers.map((name, index) => {
    const matched = incomingSpeakerMap.get(name.toLowerCase());
    const defaultVoice: AllowedVoice = index === 0 ? 'Puck' : index === 1 ? 'Kore' : 'Zephyr';
    return {
      name,
      suggestedVoice: sanitizeVoice(matched?.suggestedVoice ?? defaultVoice),
      tone: matched?.tone?.trim() || (index === 0 ? 'Energieke verteller' : 'Scherpe tegenspeler'),
    };
  });

  return {
    title: parsed.title?.trim() || 'Nieuw script',
    mode: speakers.length > 1 ? 'dialogue' : 'monologue',
    speakers,
    beats,
  };
}

async function runSynthesizeSpeech(params: {
  beats: IncomingBeat[];
  speakers: IncomingSpeaker[];
  paceMode: PaceMode;
  language: string;
}): Promise<{
  audioBase64: string;
  mimeType: string;
  sampleRate: number;
  normalizedSpeakers: Array<{ name: string; voice: AllowedVoice; tone: string }>;
  normalizedBeats: ServerBeat[];
}> {
  const { paceMode, language } = params;

  const normalizedBeats: ServerBeat[] = params.beats
    .map((b, idx) => {
      const speaker = (b?.speaker || 'Verteller').replace(/:\s*$/, '').trim();
      const text = stripLeadingSpeaker(typeof b?.text === 'string' ? b.text : '', speaker);
      return {
        id: b?.id || `beat-${idx + 1}`,
        speaker,
        text,
        emotion: (b?.emotion || 'Natuurlijk').trim(),
        style: composeStyle(b?.style, paceMode),
      };
    })
    .filter((b) => b.text.length > 0);

  if (normalizedBeats.length === 0) {
    throw new Error('Voeg eerst minstens één spreekregel toe om in te spreken.');
  }

  const totalChars = normalizedBeats.reduce((sum, b) => sum + b.text.length, 0);
  if (totalChars > 12000) {
    throw new Error('Het totale script is te lang voor één opname (max. 12.000 tekens).');
  }

  const voiceMap = new Map<string, AllowedVoice>();
  const toneMap = new Map<string, string>();
  for (const s of params.speakers) {
    if (s?.name) {
      const key = s.name.trim().toLowerCase();
      voiceMap.set(key, sanitizeVoice(s.voice));
      if (s.tone) toneMap.set(key, s.tone);
    }
  }

  const canonicalNames: string[] = [];
  const seen = new Set<string>();
  for (const b of normalizedBeats) {
    const key = b.speaker.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      canonicalNames.push(b.speaker);
    }
  }

  const normalizedSpeakers = canonicalNames.map((name, idx) => {
    const key = name.toLowerCase();
    const voice = voiceMap.get(key) || (idx === 0 ? 'Puck' : idx === 1 ? 'Kore' : 'Zephyr');
    voiceMap.set(key, voice);
    return {
      name,
      voice,
      tone: toneMap.get(key) || (idx === 0 ? 'Energieke verteller' : 'Tegenspeler'),
    };
  });

  const isMultiSpeaker = canonicalNames.length >= 2;

  const inputBlocks = normalizedBeats.map((beat) => ({
    type: 'text' as const,
    text: isMultiSpeaker ? `${beat.speaker}: ${beat.text}` : beat.text,
    annotations: [
      {
        type: 'speech_metadata' as const,
        ...(isMultiSpeaker ? { speaker: beat.speaker } : {}),
        style: beat.style,
      },
    ],
  }));

  const speechConfig = isMultiSpeaker
    ? {
        speakers: normalizedSpeakers.map((s) => ({
          speaker: s.name,
          voice: s.voice,
        })),
      }
    : [
        {
          voice: normalizedSpeakers[0].voice,
          ...(language && language !== 'auto' ? { language } : {}),
        },
      ];

  const interaction = await withRetry(() =>
    audioAi.interactions.create({
      model: 'gemini-3.8-flash-tts',
      input: inputBlocks,
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: speechConfig,
      },
      store: false,
    }),
  );

  const audio = interaction.output_audio;
  if (!audio?.data) {
    throw new Error('De spraakserver gaf geen audiobestand terug.');
  }

  return {
    audioBase64: audio.data,
    mimeType: audio.mime_type || 'audio/wav',
    sampleRate: 24000,
    normalizedSpeakers,
    normalizedBeats,
  };
}

function serializeJobResponse(job: JobRecord, baseUrl: string) {
  const tokenHint = getConfiguredApiToken() ? ' (voeg token header toe)' : '';
  const files =
    job.status === 'completed'
      ? {
          videoUrl: `${baseUrl}/api/v1/jobs/${job.id}/video.mp4`,
          videoDownloadUrl: `${baseUrl}/api/v1/jobs/${job.id}/video.mp4?download=1`,
          audioUrl: `${baseUrl}/api/v1/jobs/${job.id}/audio.wav`,
          srtUrl: `${baseUrl}/api/v1/jobs/${job.id}/captions.srt`,
          assUrl: `${baseUrl}/api/v1/jobs/${job.id}/captions.ass`,
        }
      : undefined;

  return {
    jobId: job.id,
    status: job.status,
    title: job.title,
    mode: job.mode,
    paceMode: job.paceMode,
    captionStyle: job.captionStyle,
    jumpCuts: job.jumpCuts,
    speed: job.speed,
    durationSec: job.durationSec,
    originalDurationSec: job.originalDurationSec,
    removedSilenceSec: job.removedSilenceSec,
    cutsCount: job.cutsCount,
    speakers: job.speakers,
    beats: job.beats,
    files,
    statusUrl: `${baseUrl}/api/v1/jobs/${job.id}`,
    error: job.error,
    note: tokenHint ? `Beveiligde modus actief${tokenHint}.` : undefined,
  };
}

async function processVideoJob(params: {
  job: JobRecord;
  rawScript?: string;
  beats?: IncomingBeat[];
  speakers?: IncomingSpeaker[];
  speakerVoices?: Record<string, string>;
  audioBase64?: string;
  modePreference: 'auto' | 'monologue' | 'dialogue';
  language: string;
}): Promise<void> {
  const { job } = params;
  const jobDir = resolveJobPath(job.id);
  if (!jobDir) throw new Error('Ongeldige job-locatie.');
  await fsp.mkdir(jobDir, { recursive: true });

  let beats: ServerBeat[] = [];
  let speakers: Array<{ name: string; voice: AllowedVoice; tone: string }> = [];

  if (params.beats && params.beats.length > 0) {
    beats = params.beats
      .filter((b) => b && typeof b.text === 'string' && b.text.trim().length > 0)
      .map((b, idx) => ({
        id: b.id || `beat-${idx + 1}`,
        speaker: (b.speaker || 'Verteller').replace(/:\s*$/, '').trim(),
        text: stripLeadingSpeaker(b.text, b.speaker || 'Verteller'),
        emotion: (b.emotion || 'Enthousiast').trim(),
        style: composeStyle(b.style, job.paceMode),
      }));

    const existingMap = new Map(
      (params.speakers ?? []).map((s) => [s.name.trim().toLowerCase(), s]),
    );
    const uniqueNames = Array.from(new Set(beats.map((b) => b.speaker)));
    speakers = uniqueNames.map((name, idx) => {
      const override = params.speakerVoices?.[name];
      const existing = existingMap.get(name.toLowerCase());
      const defaultVoice: AllowedVoice = idx === 0 ? 'Puck' : idx === 1 ? 'Kore' : 'Zephyr';
      return {
        name,
        voice: sanitizeVoice(override || existing?.voice || defaultVoice),
        tone: existing?.tone || (idx === 0 ? 'Energieke verteller' : 'Tegenspeler'),
      };
    });
    job.mode = speakers.length > 1 ? 'dialogue' : 'monologue';
  } else if (params.rawScript) {
    const directed = await runDirectScript({
      rawScript: params.rawScript,
      paceMode: job.paceMode,
      modePreference: params.modePreference,
      languageHint: params.language,
    });
    if (job.title === 'Nieuwe video') {
      job.title = directed.title;
    }
    job.mode = directed.mode;
    beats = directed.beats;
    speakers = directed.speakers.map((s) => ({
      name: s.name,
      voice: sanitizeVoice(params.speakerVoices?.[s.name] || s.suggestedVoice),
      tone: s.tone,
    }));
  } else {
    throw new Error('Stuur rawScript of beats mee.');
  }

  let audioBase64 = params.audioBase64;
  if (!audioBase64) {
    const synth = await runSynthesizeSpeech({
      beats,
      speakers,
      paceMode: job.paceMode,
      language: params.language,
    });
    audioBase64 = synth.audioBase64;
    speakers = synth.normalizedSpeakers;
    beats = synth.normalizedBeats;
  }

  // Decode WAV & optionally apply TikTok jump-cut silence tightening
  const rawWavBuffer = Buffer.from(audioBase64, 'base64');
  const parsedWav = parseWavBuffer(rawWavBuffer);
  const processed = job.jumpCuts
    ? trimSilencesServer(parsedWav.samples, parsedWav.sampleRate, {
        maxPauseMs: job.paceMode === 'tiktok' ? 130 : job.paceMode === 'normal' ? 240 : 420,
        minSilenceMs: job.paceMode === 'tiktok' ? 185 : 340,
        edgePadMs: 35,
      })
    : {
        samples: parsedWav.samples,
        sampleRate: parsedWav.sampleRate,
        duration: parsedWav.duration,
        removedSeconds: 0,
        cutsCount: 0,
      };

  const finalWavBuffer = encodeWavBuffer(processed.samples, processed.sampleRate);
  const wavPath = resolveJobPath(job.id, 'audio.wav')!;
  const srtPath = resolveJobPath(job.id, 'captions.srt')!;
  const assPath = resolveJobPath(job.id, 'captions.ass')!;
  const mp4Path = resolveJobPath(job.id, 'video.mp4')!;

  await fsp.writeFile(wavPath, finalWavBuffer);

  // Scale subtitle timings by playback speed so MP4 captions stay frame-accurate
  const safeSpeed = Math.max(1.0, Math.min(1.35, job.speed || 1.0));
  const videoDurationSec = Math.max(0.5, processed.duration / safeSpeed);

  const timings = buildServerBeatTimings(beats, videoDurationSec);
  const srtContent = buildSrtContent(timings);
  const assContent = buildAssContent(
    timings,
    speakers.map((s) => s.name),
    job.captionStyle,
    job.title,
  );

  await fsp.writeFile(srtPath, srtContent, 'utf8');
  await fsp.writeFile(assPath, assContent, 'utf8');

  await renderVerticalVideoMp4({
    wavPath,
    assPath,
    outputMp4Path: mp4Path,
    durationSec: processed.duration,
    speed: safeSpeed,
  });

  job.status = 'completed';
  job.updatedAt = Date.now();
  job.originalDurationSec = Number(parsedWav.duration.toFixed(2));
  job.durationSec = Number(videoDurationSec.toFixed(2));
  job.removedSilenceSec = Number(processed.removedSeconds.toFixed(2));
  job.cutsCount = processed.cutsCount;
  job.speakers = speakers;
  job.beats = beats;
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '16mb' }));

// Public machine-readable AI discovery docs (safe read-only metadata)
app.get('/llms.txt', (req: Request, res: Response) => {
  const baseUrl = getBaseUrl(req);
  const authActive = Boolean(getConfiguredApiToken());
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.send(`# TempoVoice — Automated TikTok Voiceover & 9:16 Video Studio

Base URL: ${baseUrl}
OpenAPI Spec: ${baseUrl}/openapi.json
Health Check: ${baseUrl}/api/v1/health
Auth Required: ${authActive ? 'YES (send header "Authorization: Bearer <TEMPOVOICE_API_TOKEN>" or "x-api-key")' : 'NO'}

## What TempoVoice Does
TempoVoice turns a raw script (monologue or 2-speaker dialogue, Dutch or English) into:
1. Expressive directed beats with emotions and inline vocal cues (<breath>, <laugh>, <gasp>, |ja|, |echt?|, |mhm|).
2. High-energy 24kHz mono WAV voiceover using Gemini 3.8 TTS.
3. Optional TikTok-style jump-cut silence removal.
4. Kinetic word-highlighted 1080x1920 9:16 H.264/AAC MP4 video with reactive waveform and top progress bar.
5. Synchronized SRT and ASS caption files.

## One-Shot Automated Video Creation (Recommended for Claude)
POST ${baseUrl}/api/v1/create-video
Content-Type: application/json
${authActive ? 'Authorization: Bearer <TEMPOVOICE_API_TOKEN>\n' : ''}
Example Body:
{
  "rawScript": "Stop even met scrollen! Weet je waarom bijna niemand jouw video afkijkt?\\nHet ligt aan die eerste twee seconden stilte.",
  "title": "Stop met scrollen",
  "paceMode": "tiktok",
  "mode": "auto",
  "language": "nl-NL",
  "captionStyle": "bold-hook",
  "jumpCuts": true,
  "speed": 1.05
}

Optional Fields:
- paceMode: "tiktok" (default, rapid punchy beats) | "normal" | "dramatic"
- mode: "auto" (default) | "monologue" | "dialogue"
- language: "auto" (default, handles Dutch/English code-switching) | "nl-NL" | "en-US"
- captionStyle: "bold-hook" (default) | "subtitle" | "dialogue"
- jumpCuts: true (default, tightens long dead air into TikTok jump cuts) | false
- speed: number between 1.0 and 1.35 (default 1.0)
- speakerVoices: { "Verteller": "Puck", "Lotte": "Kore" }
- beats: optional pre-directed array of { speaker, text, emotion, style } instead of rawScript
- responseMode: "sync" (default) | "async" (returns 202 with statusUrl for long scripts)

Available Voices:
- Puck (energetic, bright, youthful — great for TikTok hooks)
- Kore (warm, confident, crisp — great for explanations & dialogue)
- Charon (deep, calm, suspenseful storyteller)
- Fenrir (bold, intense, dramatic hot takes)
- Zephyr (light, playful, conversational humor)

## Downloading Generated Files
The response includes direct URLs:
- files.videoUrl        -> 1080x1920 9:16 MP4 video (add ?download=1 to force attachment)
- files.audioUrl        -> 24kHz mono WAV voiceover
- files.srtUrl          -> SRT captions
- files.assUrl          -> Word-highlighted ASS captions
- statusUrl             -> Poll job metadata/status (GET)

Note: Rendered job files stay available on the server for 2 hours.
`);
});

app.get('/openapi.json', (req: Request, res: Response) => {
  const baseUrl = getBaseUrl(req);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.json({
    openapi: '3.1.0',
    info: {
      title: 'TempoVoice Automation API',
      version: '1.0.0',
      description:
        'Automated cloud pipeline turning scripts into directed emotional beats, multi-speaker WAV voiceovers, jump-cut audio, captions (SRT/ASS), and 1080x1920 9:16 TikTok MP4 videos.',
    },
    servers: [{ url: baseUrl }],
    paths: {
      '/api/v1/health': {
        get: {
          summary: 'Check studio capabilities and authentication status',
          responses: { '200': { description: 'Server is ready' } },
        },
      },
      '/api/v1/create-video': {
        post: {
          summary: 'One-shot script to 9:16 MP4 video, WAV audio, and captions',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    rawScript: { type: 'string', description: 'Raw monologue or dialogue script (max 10,000 chars).' },
                    title: { type: 'string', description: 'Optional video title shown subtly in the frame.' },
                    paceMode: { type: 'string', enum: ['tiktok', 'normal', 'dramatic'], default: 'tiktok' },
                    mode: { type: 'string', enum: ['auto', 'monologue', 'dialogue'], default: 'auto' },
                    language: { type: 'string', enum: ['auto', 'nl-NL', 'en-US'], default: 'auto' },
                    captionStyle: { type: 'string', enum: ['bold-hook', 'subtitle', 'dialogue'] },
                    jumpCuts: { type: 'boolean', default: true },
                    speed: { type: 'number', minimum: 1.0, maximum: 1.35, default: 1.0 },
                    responseMode: { type: 'string', enum: ['sync', 'async'], default: 'sync' },
                    speakerVoices: {
                      type: 'object',
                      additionalProperties: { type: 'string', enum: [...ALLOWED_VOICES] },
                    },
                    beats: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          speaker: { type: 'string' },
                          text: { type: 'string' },
                          emotion: { type: 'string' },
                          style: { type: 'string' },
                        },
                        required: ['speaker', 'text'],
                      },
                    },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: 'Completed video job with download URLs' },
            '202': { description: 'Async job accepted' },
            '400': { description: 'Invalid input' },
            '401': { description: 'Missing or invalid Bearer token' },
          },
        },
      },
      '/api/v1/jobs/{jobId}': {
        get: {
          summary: 'Fetch status and download URLs for a video job',
          parameters: [
            { name: 'jobId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          ],
          responses: {
            '200': { description: 'Job status and URLs' },
            '404': { description: 'Job not found or expired' },
          },
        },
      },
      '/api/v1/jobs/{jobId}/video.mp4': {
        get: {
          summary: 'Download rendered 1080x1920 9:16 MP4 video',
          parameters: [
            { name: 'jobId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
            { name: 'download', in: 'query', required: false, schema: { type: 'string', enum: ['1'] } },
          ],
          responses: { '200': { description: 'MP4 video stream' } },
        },
      },
      '/api/v1/jobs/{jobId}/audio.wav': {
        get: {
          summary: 'Download 24kHz mono WAV voiceover',
          parameters: [
            { name: 'jobId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          ],
          responses: { '200': { description: 'WAV audio stream' } },
        },
      },
      '/api/v1/jobs/{jobId}/captions.srt': {
        get: {
          summary: 'Download SRT subtitles',
          parameters: [
            { name: 'jobId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          ],
          responses: { '200': { description: 'SRT text' } },
        },
      },
      '/api/v1/jobs/{jobId}/captions.ass': {
        get: {
          summary: 'Download kinetic word-highlighted ASS subtitles',
          parameters: [
            { name: 'jobId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          ],
          responses: { '200': { description: 'ASS text' } },
        },
      },
    },
  });
});

app.get('/api/v1/health', (req: Request, res: Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const baseUrl = getBaseUrl(req);
  res.json({
    status: 'ok',
    service: 'TempoVoice',
    videoRendering: true,
    resolution: '1080x1920 (9:16)',
    authRequired: Boolean(getConfiguredApiToken()),
    voices: ALLOWED_VOICES,
    paceModes: ['tiktok', 'normal', 'dramatic'],
    captionStyles: ['bold-hook', 'subtitle', 'dialogue'],
    docs: {
      llmsTxt: `${baseUrl}/llms.txt`,
      openApi: `${baseUrl}/openapi.json`,
    },
  });
});

// One-shot automated cloud video endpoint for Claude & external AI agents
app.post('/api/v1/create-video', requireAutomationAuth, async (req: Request, res: Response) => {
  try {
    await pruneOldJobs();
    const rawScript = typeof req.body?.rawScript === 'string' ? req.body.rawScript.trim() : '';
    const beats: IncomingBeat[] | undefined = Array.isArray(req.body?.beats) ? req.body.beats : undefined;
    const speakers: IncomingSpeaker[] | undefined = Array.isArray(req.body?.speakers)
      ? req.body.speakers
      : undefined;
    const speakerVoices =
      req.body?.speakerVoices && typeof req.body.speakerVoices === 'object'
        ? (req.body.speakerVoices as Record<string, string>)
        : undefined;

    if (!rawScript && (!beats || beats.length === 0)) {
      res.status(400).json({ error: 'Stuur "rawScript" of een lijst met "beats" mee.' });
      return;
    }
    if (rawScript.length > 10000) {
      res.status(400).json({ error: 'rawScript mag maximaal 10.000 tekens bevatten.' });
      return;
    }

    const paceMode = sanitizePaceMode(req.body?.paceMode);
    const modePreference: 'auto' | 'monologue' | 'dialogue' =
      req.body?.mode === 'monologue' || req.body?.mode === 'dialogue' ? req.body.mode : 'auto';
    const language = typeof req.body?.language === 'string' ? req.body.language : 'auto';
    const isDialogueHint =
      modePreference === 'dialogue' ||
      (beats ? new Set(beats.map((b) => (b.speaker || '').toLowerCase())).size > 1 : false);
    const captionStyle = sanitizeCaptionStyle(req.body?.captionStyle, isDialogueHint);
    const jumpCuts = typeof req.body?.jumpCuts === 'boolean' ? req.body.jumpCuts : true;
    const speedRaw = typeof req.body?.speed === 'number' ? req.body.speed : 1.0;
    const speed = Number.isFinite(speedRaw) ? Math.max(1.0, Math.min(1.35, speedRaw)) : 1.0;
    const title =
      typeof req.body?.title === 'string' && req.body.title.trim().length > 0
        ? req.body.title.trim().slice(0, 80)
        : 'Nieuwe video';
    const responseMode = req.body?.responseMode === 'async' ? 'async' : 'sync';

    const jobId = crypto.randomUUID();
    const now = Date.now();
    const job: JobRecord = {
      id: jobId,
      status: 'processing',
      createdAt: now,
      updatedAt: now,
      title,
      mode: isDialogueHint ? 'dialogue' : 'monologue',
      paceMode,
      captionStyle,
      jumpCuts,
      speed,
    };
    jobsMap.set(jobId, job);

    const baseUrl = getBaseUrl(req);
    const workPromise = processVideoJob({
      job,
      rawScript: rawScript || undefined,
      beats,
      speakers,
      speakerVoices,
      modePreference,
      language,
    }).catch((err) => {
      job.status = 'failed';
      job.updatedAt = Date.now();
      job.error = getFriendlyApiError(err, 'Video maken mislukt').message;
      console.error(`[create-video:${jobId}]`, err);
    });

    if (responseMode === 'async') {
      res.status(202).json(serializeJobResponse(job, baseUrl));
      return;
    }

    await workPromise;
    if (job.status === 'failed') {
      res.status(500).json(serializeJobResponse(job, baseUrl));
      return;
    }

    res.json(serializeJobResponse(job, baseUrl));
  } catch (err) {
    console.error('[api/v1/create-video]', err);
    const { status, message } = getFriendlyApiError(err, 'Video aanmaken mislukt');
    res.status(status).json({ error: message });
  }
});

// Studio-friendly MP4 renderer (reuses already-generated audioBase64 when available)
app.post('/api/render-video', async (req: Request, res: Response) => {
  try {
    await pruneOldJobs();
    const beats: IncomingBeat[] = Array.isArray(req.body?.beats) ? req.body.beats : [];
    const speakers: IncomingSpeaker[] = Array.isArray(req.body?.speakers) ? req.body.speakers : [];
    const audioBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64 : undefined;

    if (beats.length === 0) {
      res.status(400).json({ error: 'Voeg eerst beats toe om een video te renderen.' });
      return;
    }

    const paceMode = sanitizePaceMode(req.body?.paceMode);
    const language = typeof req.body?.language === 'string' ? req.body.language : 'auto';
    const isDialogue = new Set(beats.map((b) => (b.speaker || 'Verteller').toLowerCase())).size > 1;
    const captionStyle = sanitizeCaptionStyle(req.body?.captionStyle, isDialogue);
    const jumpCuts = typeof req.body?.jumpCuts === 'boolean' ? req.body.jumpCuts : true;
    const speedRaw = typeof req.body?.speed === 'number' ? req.body.speed : 1.0;
    const speed = Number.isFinite(speedRaw) ? Math.max(1.0, Math.min(1.35, speedRaw)) : 1.0;
    const title =
      typeof req.body?.title === 'string' && req.body.title.trim().length > 0
        ? req.body.title.trim().slice(0, 80)
        : 'TempoVoice Video';

    const jobId = crypto.randomUUID();
    const now = Date.now();
    const job: JobRecord = {
      id: jobId,
      status: 'processing',
      createdAt: now,
      updatedAt: now,
      title,
      mode: isDialogue ? 'dialogue' : 'monologue',
      paceMode,
      captionStyle,
      jumpCuts,
      speed,
    };
    jobsMap.set(jobId, job);

    await processVideoJob({
      job,
      beats,
      speakers,
      audioBase64,
      modePreference: isDialogue ? 'dialogue' : 'monologue',
      language,
    });

    const baseUrl = getBaseUrl(req);
    res.json(serializeJobResponse(job, baseUrl));
  } catch (err) {
    console.error('[api/render-video]', err);
    const { status, message } = getFriendlyApiError(err, 'MP4-video renderen mislukt');
    res.status(status).json({ error: message });
  }
});

// Job status
app.get('/api/v1/jobs/:id', requireAutomationAuth, (req: Request, res: Response) => {
  const jobId = String(req.params.id || '');
  if (!UUID_V4_RE.test(jobId)) {
    res.status(400).json({ error: 'Ongeldige job-ID.' });
    return;
  }
  const job = jobsMap.get(jobId);
  if (!job) {
    res.status(404).json({ error: 'Video-job niet gevonden of verlopen.' });
    return;
  }
  res.json(serializeJobResponse(job, getBaseUrl(req)));
});

// Asset downloads (strict UUID + path confinement)
function sendJobAsset(
  req: Request,
  res: Response,
  filename: string,
  contentType: string,
  downloadName?: string,
): void {
  const jobId = String(req.params.id || '');
  const filePath = resolveJobPath(jobId, filename);
  if (!filePath || !fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Bestand niet gevonden of verlopen.' });
    return;
  }
  res.setHeader('Content-Type', contentType);
  if (req.query.download === '1' && downloadName) {
    res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
  }
  res.sendFile(filePath);
}

app.get('/api/v1/jobs/:id/video.mp4', (req: Request, res: Response) => {
  sendJobAsset(req, res, 'video.mp4', 'video/mp4', 'tempovoice-video.mp4');
});

app.get('/api/v1/jobs/:id/audio.wav', (req: Request, res: Response) => {
  sendJobAsset(req, res, 'audio.wav', 'audio/wav', 'tempovoice-audio.wav');
});

app.get('/api/v1/jobs/:id/captions.srt', (req: Request, res: Response) => {
  sendJobAsset(req, res, 'captions.srt', 'text/plain; charset=utf-8', 'tempovoice-captions.srt');
});

app.get('/api/v1/jobs/:id/captions.ass', (req: Request, res: Response) => {
  sendJobAsset(req, res, 'captions.ass', 'text/plain; charset=utf-8', 'tempovoice-captions.ass');
});

// Existing Studio endpoints
app.post('/api/direct-script', async (req: Request, res: Response) => {
  try {
    const rawScript = typeof req.body?.rawScript === 'string' ? req.body.rawScript.trim() : '';
    const paceMode = sanitizePaceMode(req.body?.paceMode);
    const modePreference: 'auto' | 'monologue' | 'dialogue' =
      req.body?.mode === 'monologue' || req.body?.mode === 'dialogue' ? req.body.mode : 'auto';
    const languageHint = typeof req.body?.language === 'string' ? req.body.language : 'auto';

    if (!rawScript) {
      res.status(400).json({ error: 'Plak eerst een script om te regisseren.' });
      return;
    }
    if (rawScript.length > 10000) {
      res.status(400).json({ error: 'Dit script is langer dan 10.000 tekens. Splits het even in twee delen.' });
      return;
    }

    const result = await runDirectScript({
      rawScript,
      paceMode,
      modePreference,
      languageHint,
    });
    res.json(result);
  } catch (err) {
    console.error('[direct-script]', err);
    const { status, message } = getFriendlyApiError(err, 'Script regisseren mislukt');
    res.status(status).json({ error: message });
  }
});

app.post('/api/synthesize-speech', async (req: Request, res: Response) => {
  try {
    const rawBeats: IncomingBeat[] = Array.isArray(req.body?.beats) ? req.body.beats : [];
    const rawSpeakers: IncomingSpeaker[] = Array.isArray(req.body?.speakers) ? req.body.speakers : [];
    const paceMode = sanitizePaceMode(req.body?.paceMode);
    const language = typeof req.body?.language === 'string' ? req.body.language : 'auto';

    if (rawBeats.length === 0) {
      res.status(400).json({ error: 'Voeg eerst minstens één spreekregel toe om in te spreken.' });
      return;
    }

    const synth = await runSynthesizeSpeech({
      beats: rawBeats,
      speakers: rawSpeakers,
      paceMode,
      language,
    });

    res.json({
      audioBase64: synth.audioBase64,
      mimeType: synth.mimeType,
      sampleRate: synth.sampleRate,
    });
  } catch (err) {
    console.error('[synthesize-speech]', err);
    const { status, message } = getFriendlyApiError(err, 'Inspreken mislukt');
    res.status(status).json({ error: message });
  }
});

app.post('/api/preview-voice', async (req: Request, res: Response) => {
  try {
    const voice = sanitizeVoice(req.body?.voice);
    const sampleText =
      typeof req.body?.sampleText === 'string' && req.body.sampleText.trim().length > 0
        ? req.body.sampleText.trim().slice(0, 260)
        : 'Wacht even, dit klinkt echt alsof ik recht voor je sta!';
    const style =
      typeof req.body?.style === 'string' && req.body.style.trim().length > 0
        ? req.body.style.trim()
        : 'Natural, expressive, brisk Dutch creator voice';
    const language = typeof req.body?.language === 'string' ? req.body.language : 'auto';

    const speechEntry: { voice: AllowedVoice; language?: string } = { voice };
    if (language && language !== 'auto') speechEntry.language = language;

    const interaction = await withRetry(() =>
      audioAi.interactions.create({
        model: 'gemini-3.8-flash-tts',
        input: [
          {
            type: 'text',
            text: sampleText,
            annotations: [
              {
                type: 'speech_metadata',
                style,
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [speechEntry],
        },
        store: false,
      }),
    );

    const audio = interaction.output_audio;
    if (!audio?.data) {
      throw new Error('Geen voorbeeld-audio ontvangen.');
    }

    res.json({
      audioBase64: audio.data,
      mimeType: audio.mime_type || 'audio/wav',
      sampleRate: 24000,
    });
  } catch (err) {
    console.error('[preview-voice]', err);
    const { status, message } = getFriendlyApiError(err, 'Voorbeeld afspelen mislukt');
    res.status(status).json({ error: message });
  }
});

async function startServer() {
  if (!IS_PROD) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`TempoVoice server draait op http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Kon server niet starten:', err);
  process.exit(1);
});
