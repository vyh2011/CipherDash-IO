import 'dotenv/config';
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  SPEEDRUN_PHRASE_COUNT,
  encodeA1Z26,
  getAlphabetCoverage,
  normalizePhraseText,
  validateSpeedrunPhrases,
} from './src/utils/a1z26.ts';
import {
  repairOrSynthesizeSpeedrunPhrases,
  synthesizeSpeedrunPhrases,
  synthesizeTrainPhrases,
} from './src/utils/phraseSynthesizer.ts';
import type {
  CipherPhraseItem,
  LeaderboardEntry,
  SpeedrunSessionPayload,
  TrainGenerateRequest,
} from './src/types/cipher.ts';

const PORT = Number(process.env.PORT) || 3000;
const FAST_MODEL = 'gemini-3.1-flash-lite';
const FALLBACK_FAST_MODEL = 'gemini-4-hydrogen';
const DATA_DIR = path.resolve(process.cwd(), 'data');
const LEADERBOARD_FILE = path.resolve(DATA_DIR, 'leaderboard.json');

interface GeminiPhraseSchema {
  plain: string;
}

const cryptoRng = () => crypto.randomInt(0, 1_000_000) / 1_000_000;

const activeRuns = new Map<string, { createdAt: number; totalChars: number }>();

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function buildPhraseItem(rawPlain: string): CipherPhraseItem | null {
  const plain = normalizePhraseText(rawPlain);
  if (!plain) return null;
  const words = plain.split(' ').filter(Boolean);
  const letterCount = plain.replace(/\s+/g, '').length;
  if (words.length === 0 || letterCount === 0) return null;
  return {
    id: crypto.randomUUID(),
    plain,
    cipher: encodeA1Z26(plain),
    wordCount: words.length,
    letterCount,
  };
}

function isTransientGeminiError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const name = err instanceof Error ? err.name : '';
  return (
    name === 'AbortError' ||
    name === 'TimeoutError' ||
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('ECONNRESET') ||
    msg.includes('ETIMEDOUT') ||
    msg.includes('aborted') ||
    msg.includes('fetch failed')
  );
}

function extractGeminiError(err: unknown): { status: number; message: string } {
  const rawMessage = err instanceof Error ? err.message : String(err);
  if (rawMessage.includes('GEMINI_API_KEY')) {
    return {
      status: 500,
      message: 'Gemini API key is missing. Add GEMINI_API_KEY in Settings > Secrets or .env.',
    };
  }
  if (rawMessage.includes('429') || rawMessage.includes('RESOURCE_EXHAUSTED')) {
    return { status: 429, message: 'Gemini rate limit reached. Please try again in a few seconds.' };
  }
  if (rawMessage.includes('503') || rawMessage.includes('UNAVAILABLE')) {
    return {
      status: 500,
      message: 'Gemini is temporarily experiencing high demand. Please click Retry in a moment.',
    };
  }
  if (rawMessage.includes('403') || rawMessage.includes('PERMISSION_DENIED') || rawMessage.includes('API_KEY_INVALID')) {
    return { status: 401, message: 'Gemini API key was rejected. Check Settings > Secrets.' };
  }
  if (rawMessage.includes('ETIMEDOUT')) {
    return {
      status: 500,
      message: 'Gemini took too long to respond. Please click Retry.',
    };
  }
  return { status: 500, message: 'Gemini phrase generation failed. Please try again.' };
}

async function generateGeminiPhraseList(
  ai: GoogleGenAI,
  prompt: string,
  systemInstruction: string
): Promise<{ items: GeminiPhraseSchema[]; model: string }> {
  const candidates: Array<{ model: string; thinkingLevel: ThinkingLevel; timeoutMs: number }> = [
    { model: FALLBACK_FAST_MODEL, thinkingLevel: ThinkingLevel.LOW, timeoutMs: 9000 },
    { model: FAST_MODEL, thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 7000 },
  ];
  let lastErr: unknown;

  for (const candidate of candidates) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), candidate.timeoutMs);
    try {
      const response = await ai.models.generateContent({
        model: candidate.model,
        contents: prompt,
        config: {
          abortSignal: controller.signal,
          systemInstruction,
          thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                plain: {
                  type: Type.STRING,
                  description: 'Uppercase English words separated by single spaces, A-Z letters only.',
                },
              },
              required: ['plain'],
            },
          },
        },
      });

      const jsonText = (response.text ?? '[]').trim();
      const parsed = JSON.parse(jsonText) as unknown;
      if (!Array.isArray(parsed)) {
        throw new Error('Unexpected response structure from Gemini.');
      }
      return {
        model: candidate.model,
        items: parsed.filter(
          (item): item is GeminiPhraseSchema =>
            typeof item === 'object' &&
            item !== null &&
            typeof (item as GeminiPhraseSchema).plain === 'string'
        ),
      };
    } catch (err) {
      lastErr = err;
      if (!isTransientGeminiError(err)) {
        throw err;
      }
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastErr;
}

async function readLeaderboard(): Promise<LeaderboardEntry[]> {
  try {
    const raw = await fs.readFile(LEADERBOARD_FILE, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is LeaderboardEntry => {
        return (
          typeof entry === 'object' &&
          entry !== null &&
          typeof entry.id === 'string' &&
          typeof entry.playerName === 'string' &&
          typeof entry.elapsedMs === 'number' &&
          entry.elapsedMs > 0
        );
      })
      .sort((a, b) => a.elapsedMs - b.elapsedMs);
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return [];
    }
    throw err;
  }
}

async function writeLeaderboard(entries: LeaderboardEntry[]): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const sorted = [...entries].sort((a, b) => a.elapsedMs - b.elapsedMs).slice(0, 100);
  await fs.writeFile(LEADERBOARD_FILE, JSON.stringify(sorted, null, 2), 'utf8');
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, model: FAST_MODEL });
  });

  app.post('/api/train/generate', async (req, res) => {
    const body = (req.body ?? {}) as Partial<TrainGenerateRequest>;
    const count = Math.min(10, Math.max(1, Number(body.count) || 5));
    const wordCount = Math.min(6, Math.max(1, Number(body.wordCount) || 2));
    const difficulty =
      body.difficulty === 'beginner' || body.difficulty === 'intermediate' || body.difficulty === 'advanced'
        ? body.difficulty
        : 'beginner';

    const focusLetters = Array.isArray(body.focusLetters)
      ? body.focusLetters
          .map((l) => String(l).toUpperCase().replace(/[^A-Z]/g, ''))
          .filter((l) => l.length === 1)
          .slice(0, 8)
      : [];

    try {
      const difficultyGuide =
        difficulty === 'beginner'
          ? 'Use simple, common 3 to 4 letter everyday English words (e.g. CAT, SUN, BLUE, JUMP).'
          : difficulty === 'intermediate'
            ? 'Use natural 4 to 6 letter English words forming clear everyday phrases (e.g. SILVER RIVER, QUIET NIGHT).'
            : 'Use vivid, varied 5 to 8 letter English words including uncommon letters like J, K, Q, V, X, Z.';

      const focusClause =
        focusLetters.length > 0
          ? ` Prioritize words containing these practice letters: ${focusLetters.join(', ')}.`
          : '';

      const systemInstruction =
        'You generate English word/phrase decoding drills. ' +
        'Every item in plain must use ONLY uppercase A-Z letters and single spaces. ' +
        'Never include punctuation, apostrophes, hyphens, or digits.';

      const prompt =
        `Generate ${count} distinct English ${wordCount === 1 ? 'words' : `${wordCount}-word phrases`}. ` +
        `${difficultyGuide}${focusClause} ` +
        `Each item must have exactly ${wordCount} word${wordCount === 1 ? '' : 's'}. ` +
        `Seed salt: ${crypto.randomUUID().slice(0, 8)}.`;

      const ai = getGeminiClient();
      const { items: rawItems, model: modelUsed } = await generateGeminiPhraseList(
        ai,
        prompt,
        systemInstruction
      );

      const exactMatches: CipherPhraseItem[] = [];
      const seen = new Set<string>();
      for (const raw of rawItems) {
        const item = buildPhraseItem(raw.plain);
        if (!item || item.wordCount !== wordCount) continue;
        if (seen.has(item.plain)) continue;
        seen.add(item.plain);
        exactMatches.push(item);
      }

      if (exactMatches.length >= count) {
        res.json({
          phrases: exactMatches.slice(0, count),
          model: modelUsed,
        });
        return;
      }

      const topUp = synthesizeTrainPhrases({
        count: count - exactMatches.length,
        wordCount,
        difficulty,
        focusLetters,
        rng: cryptoRng,
      }).filter((item) => !seen.has(item.plain));

      res.json({
        phrases: [...exactMatches, ...topUp].slice(0, count),
        model: exactMatches.length > 0 ? modelUsed : 'synthesizer',
      });
    } catch {
      const phrases = synthesizeTrainPhrases({
        count,
        wordCount,
        difficulty,
        focusLetters,
        rng: cryptoRng,
      });
      res.json({
        phrases,
        model: 'synthesizer',
      });
    }
  });

  app.post('/api/speedrun/generate', async (_req, res) => {
    let selected: CipherPhraseItem[] = [];
    let modelUsed = 'synthesizer';

    try {
      const ai = getGeminiClient();
      const systemInstruction =
        'You generate competitive A1Z26 speedrun phrase sets. ' +
        'Use ONLY uppercase English letters A-Z and single spaces in plain text (no punctuation, no digits, no apostrophes).';

      const prompt =
        `Generate 7 random, fresh, and varied English phrases for a ${SPEEDRUN_PHRASE_COUNT}-phrase speedrun. ` +
        `Strict rules:\n` +
        `1. 7 distinct phrases across varied everyday topics.\n` +
        `2. Each phrase must be 2 to 4 words long using recognizable English words.\n` +
        `3. Collectively across the first ${SPEEDRUN_PHRASE_COUNT} phrases, include EVERY letter A through Z (including J, K, Q, V, W, X, Y, Z).\n` +
        `4. Do NOT reuse cliché pangrams or repeated openers.\n` +
        `Random seed: ${crypto.randomUUID()}.`;

      const { items: rawItems, model } = await generateGeminiPhraseList(
        ai,
        prompt,
        systemInstruction
      );
      modelUsed = model;

      const validPool: CipherPhraseItem[] = [];
      const seen = new Set<string>();
      for (const raw of rawItems) {
        const item = buildPhraseItem(raw.plain);
        if (!item) continue;
        if (item.wordCount < 2 || item.wordCount > 4) continue;
        if (seen.has(item.plain)) continue;
        seen.add(item.plain);
        validPool.push(item);
      }

      const directCheck = validateSpeedrunPhrases(
        validPool.slice(0, SPEEDRUN_PHRASE_COUNT).map((p) => p.plain)
      );
      if (directCheck.valid) {
        selected = validPool.slice(0, SPEEDRUN_PHRASE_COUNT);
      } else {
        selected = repairOrSynthesizeSpeedrunPhrases(validPool, cryptoRng);
        if (validPool.length === 0) modelUsed = 'synthesizer';
      }
    } catch {
      selected = synthesizeSpeedrunPhrases(cryptoRng);
      modelUsed = 'synthesizer';
    }

    const finalValidation = validateSpeedrunPhrases(selected.map((p) => p.plain));
    if (!finalValidation.valid) {
      selected = synthesizeSpeedrunPhrases(cryptoRng);
      modelUsed = 'synthesizer';
    }

    const finalCoverage = getAlphabetCoverage(selected.map((p) => p.plain));
    const totalLetters = selected.reduce((sum, p) => sum + p.letterCount, 0);
    const totalChars = selected.reduce((sum, p) => sum + p.plain.length, 0);
    const runId = crypto.randomUUID();
    activeRuns.set(runId, { createdAt: Date.now(), totalChars });

    // Prune stale runs older than 2 hours
    const cutoff = Date.now() - 2 * 60 * 60 * 1000;
    for (const [key, value] of activeRuns.entries()) {
      if (value.createdAt < cutoff) activeRuns.delete(key);
    }

    const payload: SpeedrunSessionPayload = {
      runId,
      phrases: selected,
      coveredLetters: finalCoverage.covered,
      totalLetters,
      model: modelUsed,
    };
    res.json(payload);
  });

  app.get('/api/leaderboard', async (_req, res) => {
    try {
      const entries = await readLeaderboard();
      res.json({ entries: entries.slice(0, 50) });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load leaderboard.',
      });
    }
  });

  app.post('/api/leaderboard', async (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        playerName?: unknown;
        elapsedMs?: unknown;
        accuracy?: unknown;
        totalChars?: unknown;
        runId?: unknown;
      };

      const rawName = typeof body.playerName === 'string' ? body.playerName.trim() : '';
      const playerName = rawName.replace(/\s+/g, ' ').slice(0, 24);
      if (!playerName) {
        res.status(400).json({ error: 'Please enter a player name (1–24 characters).' });
        return;
      }

      const elapsedMs = Math.round(Number(body.elapsedMs));
      if (!Number.isFinite(elapsedMs) || elapsedMs < 100 || elapsedMs > 3600000) {
        res.status(400).json({ error: 'Invalid speedrun time.' });
        return;
      }

      const runId = typeof body.runId === 'string' ? body.runId : '';
      const trackedRun = activeRuns.get(runId);
      const totalChars = trackedRun
        ? trackedRun.totalChars
        : Math.max(20, Math.min(400, Math.round(Number(body.totalChars) || 80)));

      if (trackedRun) {
        activeRuns.delete(runId);
      }

      const rawAccuracy = Number(body.accuracy);
      const accuracy = Number.isFinite(rawAccuracy)
        ? Math.max(1, Math.min(100, Math.round(rawAccuracy * 10) / 10))
        : 100;

      const charsPerSec = Math.round((totalChars / (elapsedMs / 1000)) * 100) / 100;

      const newEntry: LeaderboardEntry = {
        id: crypto.randomUUID(),
        playerName,
        elapsedMs,
        accuracy,
        charsPerSec,
        totalChars,
        createdAt: new Date().toISOString(),
      };

      const existing = await readLeaderboard();
      const updated = [...existing, newEntry].sort((a, b) => a.elapsedMs - b.elapsedMs);
      await writeLeaderboard(updated);

      const rank = updated.findIndex((item) => item.id === newEntry.id) + 1;
      res.status(201).json({
        entry: newEntry,
        rank,
        entries: updated.slice(0, 50),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to save leaderboard score.',
      });
    }
  });

  // Ensure unknown /api routes always return JSON instead of falling through to SPA HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  const distDir = path.resolve(process.cwd(), 'dist');
  const distIndex = path.join(distDir, 'index.html');
  const runningUnderTsx = process.execArgv.some((arg) => arg.includes('tsx'));
  const useViteDevMiddleware =
    process.env.NODE_ENV === 'development' ||
    (process.env.NODE_ENV !== 'production' &&
      (runningUnderTsx || !fsSync.existsSync(distIndex)));

  if (useViteDevMiddleware) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(distIndex);
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CipherDash server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
