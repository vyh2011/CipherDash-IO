import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Flag, Play, RefreshCw, RotateCcw, Trophy } from 'lucide-react';
import type {
  CipherPhraseItem,
  LeaderboardEntry,
  SpeedrunSessionPayload,
} from '../types/cipher';
import {
  SPEEDRUN_PHRASE_COUNT,
  evaluateArcadeKeystroke,
  formatStopwatch,
  parseCipherWords,
} from '../utils/a1z26';
import { playFeedbackTone } from '../utils/sound';
import { apiPostJson } from '../utils/api';
import { LeaderboardView } from './LeaderboardView';
import { CipherUnderlineBoard, type SlotRejectionState } from './CipherUnderlineBoard';
import { MobileTouchKeypad } from './MobileTouchKeypad';

function isEditableTextTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (target as HTMLInputElement).type.toLowerCase();
    return !['checkbox', 'radio', 'range', 'button', 'submit', 'reset'].includes(type);
  }
  return false;
}

type SpeedrunStage = 'IDLE' | 'LOADING' | 'READY' | 'RUNNING' | 'COMPLETED';

interface CompletedPhraseSplit {
  phrase: CipherPhraseItem;
  splitMs: number;
}

interface SpeedrunModeProps {
  leaderboard: LeaderboardEntry[];
  leaderboardLoading: boolean;
  leaderboardError: string | null;
  onRefreshLeaderboard: () => void;
  onLeaderboardUpdated: (entries: LeaderboardEntry[], newEntryId: string) => void;
  autoStartSignal?: number;
  userResetSignal?: number;
  onActiveChange?: (active: boolean) => void;
}

const PLAYER_NAME_KEY = 'cipher26_player_name_v1';

export function SpeedrunMode({
  leaderboard,
  leaderboardLoading,
  leaderboardError,
  onRefreshLeaderboard,
  onLeaderboardUpdated,
  autoStartSignal = 0,
  userResetSignal = 0,
  onActiveChange,
}: SpeedrunModeProps) {
  const [stage, setStage] = useState<SpeedrunStage>('IDLE');
  const [genError, setGenError] = useState<string | null>(null);
  const [session, setSession] = useState<SpeedrunSessionPayload | null>(null);

  const [phraseIndex, setPhraseIndex] = useState<number>(0);
  const [matchedInput, setMatchedInput] = useState<string>('');
  const [elapsedMs, setElapsedMs] = useState<number>(0);
  const [splits, setSplits] = useState<CompletedPhraseSplit[]>([]);

  const [totalKeystrokes, setTotalKeystrokes] = useState<number>(0);
  const [correctKeystrokes, setCorrectKeystrokes] = useState<number>(0);

  // Rejection animation state
  const [rejection, setRejection] = useState<SlotRejectionState | null>(null);
  const rejectionSeqRef = useRef<number>(0);
  const rejectionTimerRef = useRef<number | null>(null);

  // Leaderboard submission state
  const [playerName, setPlayerName] = useState<string>(() => {
    try {
      return localStorage.getItem(PLAYER_NAME_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [isSavingScore, setIsSavingScore] = useState<boolean>(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedRank, setSavedRank] = useState<number | null>(null);
  const [savedEntryId, setSavedEntryId] = useState<string | null>(null);

  useEffect(() => {
    if (userResetSignal > 0) {
      setPlayerName('');
    }
  }, [userResetSignal]);

  const timerStartRef = useRef<number | null>(null);
  const lastPhraseStartRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const preloadAbortRef = useRef<AbortController | null>(null);
  const preloadedSessionRef = useRef<SpeedrunSessionPayload | null>(null);
  const preloadPromiseRef = useRef<Promise<SpeedrunSessionPayload | null> | null>(null);
  const isMountedRef = useRef<boolean>(true);
  const lastAutoStartRef = useRef<number>(0);

  const clearRejection = useCallback(() => {
    if (rejectionTimerRef.current !== null) {
      window.clearTimeout(rejectionTimerRef.current);
      rejectionTimerRef.current = null;
    }
    setRejection(null);
  }, []);

  const triggerRejection = useCallback(
    (charIndex: number, letter: string, reason: 'wrong_letter' | 'need_space' = 'wrong_letter') => {
      if (rejectionTimerRef.current !== null) {
        window.clearTimeout(rejectionTimerRef.current);
      }
      rejectionSeqRef.current += 1;
      setRejection({
        charIndex,
        letter,
        id: rejectionSeqRef.current,
        reason,
      });
      rejectionTimerRef.current = window.setTimeout(() => {
        setRejection(null);
        rejectionTimerRef.current = null;
      }, 380);
    },
    []
  );

  const stopTimerLoop = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  useEffect(() => {
    const active = stage === 'LOADING' || stage === 'READY' || stage === 'RUNNING';
    onActiveChange?.(active);
  }, [stage, onActiveChange]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      onActiveChange?.(false);
      stopTimerLoop();
      clearRejection();
      fetchAbortRef.current?.abort();
      preloadAbortRef.current?.abort();
    };
  }, [stopTimerLoop, clearRejection, onActiveChange]);

  const startTimerLoop = useCallback(() => {
    stopTimerLoop();
    const tick = () => {
      if (timerStartRef.current !== null) {
        setElapsedMs(performance.now() - timerStartRef.current);
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [stopTimerLoop]);

  const startBackgroundPreload = useCallback((): Promise<SpeedrunSessionPayload | null> => {
    if (preloadedSessionRef.current) {
      return Promise.resolve(preloadedSessionRef.current);
    }
    if (preloadPromiseRef.current) {
      return preloadPromiseRef.current;
    }

    const controller = new AbortController();
    preloadAbortRef.current = controller;

    const promise = apiPostJson<SpeedrunSessionPayload>(
      '/api/speedrun/generate',
      undefined,
      controller.signal
    )
      .then((data) => {
        if (
          !isMountedRef.current ||
          !data?.phrases ||
          data.phrases.length !== SPEEDRUN_PHRASE_COUNT
        ) {
          return null;
        }
        preloadedSessionRef.current = data;
        return data;
      })
      .catch(() => null)
      .finally(() => {
        if (preloadAbortRef.current === controller) {
          preloadPromiseRef.current = null;
        }
      });

    preloadPromiseRef.current = promise;
    return promise;
  }, []);

  useEffect(() => {
    void startBackgroundPreload();
  }, [startBackgroundPreload]);

  const generateSpeedrun = useCallback(async () => {
    stopTimerLoop();
    clearRejection();
    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;

    timerStartRef.current = null;
    lastPhraseStartRef.current = null;
    setGenError(null);
    setPhraseIndex(0);
    setMatchedInput('');
    setElapsedMs(0);
    setSplits([]);
    setTotalKeystrokes(0);
    setCorrectKeystrokes(0);
    setSavedRank(null);
    setSavedEntryId(null);
    setSaveError(null);

    const applyReadySession = (data: SpeedrunSessionPayload) => {
      setSession(data);
      setStage('READY');
      // Preload the next speedrun batch silently in the background
      void startBackgroundPreload();
    };

    if (preloadedSessionRef.current) {
      const ready = preloadedSessionRef.current;
      preloadedSessionRef.current = null;
      applyReadySession(ready);
      return;
    }

    setStage('LOADING');
    setSession(null);

    try {
      let data: SpeedrunSessionPayload | null = null;
      if (preloadPromiseRef.current) {
        data = await preloadPromiseRef.current;
        if (data) {
          preloadedSessionRef.current = null;
        }
      }

      if (!data) {
        data = await apiPostJson<SpeedrunSessionPayload>(
          '/api/speedrun/generate',
          undefined,
          controller.signal
        );
      }

      if (!data.phrases || data.phrases.length !== SPEEDRUN_PHRASE_COUNT) {
        throw new Error(`Could not generate ${SPEEDRUN_PHRASE_COUNT}-phrase speedrun set.`);
      }
      if (!isMountedRef.current || fetchAbortRef.current !== controller) return;
      applyReadySession(data);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      setGenError(err instanceof Error ? err.message : 'Speedrun generation failed.');
      setStage('IDLE');
    }
  }, [stopTimerLoop, clearRejection, startBackgroundPreload]);

  // Support autostart trigger when user clicks "Start Speedrun" from Top Bar
  useEffect(() => {
    if (autoStartSignal > lastAutoStartRef.current) {
      lastAutoStartRef.current = autoStartSignal;
      if (stage === 'IDLE') {
        void generateSpeedrun();
      }
    }
  }, [autoStartSignal, stage, generateSpeedrun]);

  const currentPhrase = session?.phrases[phraseIndex] ?? null;

  const previewWords = useMemo(() => parseCipherWords('CAT DOG'), []);

  const parsedWords = useMemo(() => {
    if (!currentPhrase) return [];
    return parseCipherWords(currentPhrase.plain);
  }, [currentPhrase]);

  const nextExpectedChar = useMemo(() => {
    if (!currentPhrase) return null;
    if (matchedInput.length >= currentPhrase.plain.length) return null;
    return currentPhrase.plain[matchedInput.length] ?? null;
  }, [currentPhrase, matchedInput]);

  const handleKeyPress = useCallback(
    (key: string) => {
      if (!currentPhrase || !session) return;
      if (stage !== 'READY' && stage !== 'RUNNING') return;

      const outcome = evaluateArcadeKeystroke(currentPhrase.plain, matchedInput, key, {
        autoSkipSpace: false,
      });
      if (outcome.reason === 'ignored') return;

      // Start the stopwatch the exact moment the first letter key is pressed
      let activeStart = timerStartRef.current;
      if (stage === 'READY' && /^[a-zA-Z]$/.test(key)) {
        const now = performance.now();
        timerStartRef.current = now;
        lastPhraseStartRef.current = now;
        activeStart = now;
        setStage('RUNNING');
        startTimerLoop();
      }

      if (key !== 'Backspace') {
        setTotalKeystrokes((n) => n + 1);
      }

      if (outcome.accepted) {
        clearRejection();
        if (key !== 'Backspace') {
          setCorrectKeystrokes((n) => n + 1);
        }
        setMatchedInput(outcome.nextMatchedInput);

        if (outcome.isExactMatch) {
          const now = performance.now();
          const phraseStart = lastPhraseStartRef.current ?? activeStart ?? now;
          const splitMs = Math.max(0, now - phraseStart);
          lastPhraseStartRef.current = now;

          setSplits((prev) => [...prev, { phrase: currentPhrase, splitMs }]);

          if (phraseIndex + 1 < session.phrases.length) {
            playFeedbackTone('phrase', true);
            setPhraseIndex((idx) => idx + 1);
            setMatchedInput('');
          } else {
            // Completed all 5 phrases!
            stopTimerLoop();
            const finalMs =
              timerStartRef.current !== null
                ? Math.max(100, now - timerStartRef.current)
                : splitMs;
            setElapsedMs(finalMs);
            setStage('COMPLETED');
            playFeedbackTone('finish', true);
          }
        } else if (key !== 'Backspace') {
          playFeedbackTone('correct', true);
        }
      } else {
        playFeedbackTone('error', true);
        const slotIdx = outcome.rejectedAtCharIndex ?? matchedInput.length;
        const rejectDisplayChar = outcome.attemptedKey === ' ' ? '⎵' : outcome.attemptedKey;
        triggerRejection(slotIdx, rejectDisplayChar, outcome.reason);
      }
    },
    [
      currentPhrase,
      session,
      stage,
      matchedInput,
      phraseIndex,
      startTimerLoop,
      stopTimerLoop,
      clearRejection,
      triggerRejection,
    ]
  );

  // Global keyboard key-press capture during READY and RUNNING (no input box, no paste)
  useEffect(() => {
    if (stage !== 'READY' && stage !== 'RUNNING') return;
    if (!currentPhrase || !session) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableTextTarget(e.target)) return;

      if (e.metaKey || e.ctrlKey || e.altKey) {
        const lower = e.key.toLowerCase();
        if (
          (e.metaKey || e.ctrlKey) &&
          (lower === 'a' || lower === 'c' || lower === 'v' || lower === 'x')
        ) {
          e.preventDefault();
        }
        return;
      }

      if (e.repeat && e.key !== 'Backspace') return;

      if (e.key === 'Backspace' || e.key === ' ' || /^[a-zA-Z]$/.test(e.key)) {
        e.preventDefault();
        handleKeyPress(e.key);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [stage, currentPhrase, session, handleKeyPress]);

  const accuracyPct =
    totalKeystrokes > 0
      ? Math.min(100, Math.round((correctKeystrokes / totalKeystrokes) * 1000) / 10)
      : 100;

  const totalChars = useMemo(() => {
    if (!session) return 0;
    return session.phrases.reduce((sum, p) => sum + p.plain.length, 0);
  }, [session]);

  const charsPerSec = elapsedMs > 0 ? totalChars / (elapsedMs / 1000) : 0;

  const handleSaveScore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session || savedRank !== null || isSavingScore) return;

    const trimmed = playerName.trim();
    if (!trimmed) {
      setSaveError('Please enter your player name before saving.');
      return;
    }

    setIsSavingScore(true);
    setSaveError(null);
    try {
      localStorage.setItem(PLAYER_NAME_KEY, trimmed);
    } catch {
      // Ignore storage errors
    }

    try {
      const data = await apiPostJson<{
        entry?: LeaderboardEntry;
        rank?: number;
        entries?: LeaderboardEntry[];
      }>('/api/leaderboard', {
        playerName: trimmed,
        elapsedMs: Math.round(elapsedMs),
        accuracy: accuracyPct,
        totalChars,
        runId: session.runId,
      });
      if (!data.entry || !data.entries) {
        throw new Error('Could not save score.');
      }
      setSavedRank(data.rank ?? 1);
      setSavedEntryId(data.entry.id);
      onLeaderboardUpdated(data.entries, data.entry.id);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save score.');
    } finally {
      setIsSavingScore(false);
    }
  };

  const abortRun = () => {
    fetchAbortRef.current?.abort();
    stopTimerLoop();
    clearRejection();
    timerStartRef.current = null;
    setStage('IDLE');
    setSession(null);
    setElapsedMs(0);
    setMatchedInput('');
  };

  const isSessionActive = stage === 'READY' || stage === 'RUNNING' || stage === 'COMPLETED';
  const showLeaderboard = stage === 'IDLE' || stage === 'COMPLETED';

  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-6xl flex-col gap-2.5 sm:gap-3.5">
      {/* Speedrun Arena Card */}
      <section
        aria-label="Speedrun Challenge Arena"
        className={`rounded-2xl border-2 border-[#BFDBFE] bg-white p-3 sm:p-5 shadow-[0_4px_0_#DBEAFE] ${
          showLeaderboard ? 'shrink-0' : 'flex flex-1 min-h-0 flex-col'
        }`}
      >
        {/* Prominent Top-Left Stopwatch Header */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 sm:gap-4 border-b-2 border-[#EFF6FF] pb-2.5 sm:pb-3">
          <div className="flex items-baseline gap-2.5 sm:gap-4">
            <div
              aria-label="Speedrun Stopwatch"
              data-testid="speedrun-stopwatch"
              className={`font-mono text-2xl sm:text-3xl font-extrabold tabular-nums tracking-tight ${
                stage === 'RUNNING'
                  ? 'text-[#2563EB]'
                  : stage === 'COMPLETED'
                    ? 'text-[#059669]'
                    : 'text-[#0B2545]'
              }`}
            >
              {formatStopwatch(elapsedMs)}
            </div>
            <span className="text-[11px] sm:text-xs font-semibold text-[#3B5978]">
              {stage === 'IDLE' && 'Stopwatch starts on first pressed letter'}
              {stage === 'LOADING' && `Preparing ${SPEEDRUN_PHRASE_COUNT}-phrase run…`}
              {stage === 'READY' && 'Armed · Press first letter key to start clock'}
              {stage === 'RUNNING' && 'Clock running'}
              {stage === 'COMPLETED' && 'Run complete'}
            </span>
          </div>

          {isSessionActive && session && (
            <div className="flex items-center gap-3">
              <div className="text-right text-[11px] sm:text-xs text-[#3B5978] tabular-nums">
                <span className="font-bold text-[#0B2545]">
                  Phrase {stage === 'COMPLETED' ? SPEEDRUN_PHRASE_COUNT : phraseIndex + 1} of{' '}
                  {SPEEDRUN_PHRASE_COUNT}
                </span>
                <span className="mx-1.5 sm:mx-2" aria-hidden="true">·</span>
                <span className="font-semibold">Accuracy {accuracyPct.toFixed(0)}%</span>
              </div>
              {stage !== 'COMPLETED' && (
                <button
                  type="button"
                  onClick={(e) => {
                    if (e.detail > 0) e.currentTarget.blur();
                    abortRun();
                  }}
                  className="rounded-xl border-2 border-[#DBEAFE] bg-[#F4F9FF] px-2.5 py-1 sm:px-3 sm:py-1.5 text-[11px] sm:text-xs font-bold text-[#1E3A5F] shadow-[0_2px_0_#DBEAFE] transition-all hover:border-[#60A5FA] active:translate-y-[1px] whitespace-nowrap shrink-0"
                >
                  Abort Run
                </button>
              )}
            </div>
          )}
        </div>

        {/* Pinned full-width 5-phrase progress lines directly beneath the stopwatch divider */}
        {(stage === 'READY' || stage === 'RUNNING') && session && (
          <div
            aria-label="Phrase progress"
            data-testid="speedrun-progress-bars"
            className="grid shrink-0 grid-cols-5 gap-1.5 sm:gap-2 pt-2 sm:pt-2.5"
          >
            {session.phrases.map((p, idx) => (
              <div
                key={p.id}
                className={`h-1.5 sm:h-2 rounded-full transition-colors ${
                  idx < phraseIndex
                    ? 'bg-[#10B981]'
                    : idx === phraseIndex
                      ? 'bg-[#2563EB]'
                      : 'bg-[#DBEAFE]'
                }`}
              />
            ))}
          </div>
        )}

        {/* Stage Body */}
        {stage === 'IDLE' && (
          <div className="grid grid-cols-1 items-center gap-3.5 sm:gap-6 pt-3 sm:pt-4 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <h1 className="font-display text-xl font-extrabold tracking-tight text-[#0B2545] sm:text-2xl">
                {SPEEDRUN_PHRASE_COUNT}-Phrase A1Z26 Speedrun
              </h1>
              <p className="mt-1.5 max-w-xl text-xs sm:text-sm leading-relaxed text-[#3B5978]">
                Solve {SPEEDRUN_PHRASE_COUNT} phrases (2 to 4 words each) as fast as possible with no reference key. Every letter A through Z appears at least once across the run.
              </p>

              <ul className="mt-3 grid grid-cols-2 gap-2 text-[11px] sm:text-xs text-[#3B5978]">
                <li className="rounded-xl border-2 border-[#DBEAFE] bg-[#F4F9FF] px-2.5 py-2 sm:px-3">
                  <span className="font-bold text-[#0B2545]">One phrase at a time</span>
                  <span className="mt-0.5 block">Letters drop onto each underline</span>
                </li>
                <li className="rounded-xl border-2 border-[#DBEAFE] bg-[#F4F9FF] px-2.5 py-2 sm:px-3">
                  <span className="font-bold text-[#0B2545]">Zero-latency trigger</span>
                  <span className="mt-0.5 block">Clock starts on first key</span>
                </li>
              </ul>

              {genError && (
                <div className="mt-3 rounded-xl border-2 border-[#FCA5A5] bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#991B1B]">
                  {genError}
                </div>
              )}

              <div className="mt-3.5 sm:mt-4 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={(e) => {
                    if (e.detail > 0) e.currentTarget.blur();
                    void generateSpeedrun();
                  }}
                  className="inline-flex items-center gap-2 rounded-xl border border-[#60A5FA]/40 bg-[#2563EB] px-4 py-2 text-xs sm:px-5 sm:py-2.5 sm:text-sm font-bold text-white shadow-[0_3px_0_#1E40AF] transition-all hover:bg-[#3B82F6] active:translate-y-[1px] active:shadow-[0_2px_0_#1E40AF] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] whitespace-nowrap shrink-0"
                >
                  <Play className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                  <span>Generate &amp; Ready Run</span>
                </button>
              </div>
            </div>

            <div className="rounded-2xl border-2 border-[#DBEAFE] bg-[#EFF6FF]/60 p-3 sm:p-4 lg:col-span-5">
              <p className="mb-2 text-[11px] sm:text-xs font-bold uppercase tracking-wider text-[#0B2545]">
                Underline Board Preview
              </p>
              <CipherUnderlineBoard
                parsedWords={previewWords}
                matchedCount={3}
                showActiveCursor={false}
                size="compact"
                testId="speedrun-preview-board"
              />
              <p className="mt-2 text-[11px] sm:text-xs leading-relaxed text-[#3B5978]">
                Each number sits beneath an underline. Spaces separate words — press{' '}
                <span className="font-mono font-bold text-[#0B2545]">CAT DOG</span> with Spacebar between words.
              </p>
            </div>
          </div>
        )}

        {stage === 'LOADING' && (
          <div className="flex flex-1 flex-col items-center justify-center py-8 sm:py-12 text-center">
            <RefreshCw className="h-6 w-6 animate-spin text-[#2563EB]" />
            <p className="mt-3 font-display text-sm sm:text-base font-extrabold text-[#0B2545]">
              Generating {SPEEDRUN_PHRASE_COUNT} balanced speedrun phrases…
            </p>
            <p className="mt-1 text-xs text-[#3B5978]">
              Verifying 2–4 word lengths and complete A–Z alphabet coverage
            </p>
          </div>
        )}

        {(stage === 'READY' || stage === 'RUNNING') && currentPhrase && session && (
          <div className="flex flex-1 min-h-0 flex-col justify-between sm:justify-center pt-2 sm:pt-3">
            <div className="mx-auto flex w-full flex-1 min-h-0 flex-col justify-center">
              {/* Single Phrase Underline Board scaled up across the wider arena */}
              <CipherUnderlineBoard
                parsedWords={parsedWords}
                matchedCount={matchedInput.length}
                rejection={rejection}
                showActiveCursor
                nextIsSpace={nextExpectedChar === ' '}
                size="arena"
                testId="speedrun-cipher-display"
              />

              {/* Concise live status below board */}
              <div className="mt-2.5 sm:mt-4 flex items-center justify-between text-xs sm:text-sm font-semibold">
                {rejection?.reason === 'need_space' ? (
                  <span className="text-[#DC2626]">
                    Word finished — press Spacebar before the next word!
                  </span>
                ) : rejection ? (
                  <span className="text-[#DC2626]">
                    Rejected {rejection.letter} — keep typing!
                  </span>
                ) : nextExpectedChar === ' ' ? (
                  <span className="text-[#1D4ED8]">
                    Word complete · Press Spacebar for next word
                  </span>
                ) : (
                  <span className="text-[#3B5978] tabular-nums">
                    {stage === 'READY'
                      ? 'Press the first letter key to start the stopwatch…'
                      : `${matchedInput.length} / ${currentPhrase.plain.length} matched`}
                  </span>
                )}
                <span className="text-[#3B5978] tabular-nums">
                  {currentPhrase.wordCount} words
                </span>
              </div>
            </div>

            {/* Touch keypad shown only on small touch screens (< 640px) */}
            <div className="shrink-0">
              <MobileTouchKeypad onKeyPress={handleKeyPress} />
            </div>
          </div>
        )}

        {stage === 'COMPLETED' && session && (
          <div className="pt-3 sm:pt-4">
            <div className="grid grid-cols-1 gap-3 sm:gap-5 lg:grid-cols-12">
              <div className="lg:col-span-6">
                <div className="flex items-center gap-2 text-[11px] sm:text-xs font-bold text-[#059669]">
                  <Flag className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                  <span>All {SPEEDRUN_PHRASE_COUNT} phrases solved · 26/26 letters covered</span>
                </div>
                <h2 className="mt-1 font-display text-xl sm:text-2xl font-extrabold text-[#0B2545]">
                  Final Time: <span className="font-mono tabular-nums">{formatStopwatch(elapsedMs)}</span>
                </h2>

                <div className="mt-2.5 grid grid-cols-3 gap-2 sm:gap-2.5">
                  <div className="rounded-xl border-2 border-[#DBEAFE] bg-[#F4F9FF] p-2 sm:p-2.5">
                    <span className="block text-[11px] font-semibold text-[#3B5978]">Speed</span>
                    <span className="mt-0.5 block font-mono text-sm sm:text-base font-extrabold tabular-nums text-[#0B2545]">
                      {charsPerSec.toFixed(2)} ch/s
                    </span>
                  </div>
                  <div className="rounded-xl border-2 border-[#DBEAFE] bg-[#F4F9FF] p-2 sm:p-2.5">
                    <span className="block text-[11px] font-semibold text-[#3B5978]">Accuracy</span>
                    <span className="mt-0.5 block font-mono text-sm sm:text-base font-extrabold tabular-nums text-[#0B2545]">
                      {accuracyPct.toFixed(1)}%
                    </span>
                  </div>
                  <div className="rounded-xl border-2 border-[#DBEAFE] bg-[#F4F9FF] p-2 sm:p-2.5">
                    <span className="block text-[11px] font-semibold text-[#3B5978]">Characters</span>
                    <span className="mt-0.5 block font-mono text-sm sm:text-base font-extrabold tabular-nums text-[#0B2545]">
                      {totalChars}
                    </span>
                  </div>
                </div>

                {/* Save to Global Leaderboard Form */}
                {savedRank !== null ? (
                  <div className="mt-2.5 sm:mt-3 rounded-xl border-2 border-[#A7F3D0] bg-[#ECFDF5] p-2.5 sm:p-3">
                    <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-[#059669]">
                      <Trophy className="h-4 w-4" />
                      <span>Saved to Global Leaderboard at Rank #{savedRank}</span>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleSaveScore} className="mt-2.5 sm:mt-3 rounded-xl border-2 border-[#DBEAFE] bg-[#F4F9FF] p-2.5 sm:p-3">
                    <label
                      htmlFor="leaderboard-player-name"
                      className="block text-[11px] sm:text-xs font-bold text-[#0B2545]"
                    >
                      Save your time to the Global Leaderboard
                    </label>
                    <div className="mt-1.5 flex gap-2">
                      <input
                        id="leaderboard-player-name"
                        type="text"
                        maxLength={24}
                        value={playerName}
                        onChange={(e) => setPlayerName(e.target.value)}
                        placeholder="Enter player name or handle"
                        className="flex-1 min-w-0 rounded-xl border-2 border-[#BFDBFE] bg-white px-2.5 py-1.5 text-xs sm:text-sm text-[#0B2545] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]"
                      />
                      <button
                        type="submit"
                        disabled={isSavingScore}
                        className="rounded-xl bg-[#2563EB] px-3 py-1.5 sm:px-4 text-xs font-bold text-white shadow-[0_2px_0_#1E40AF] transition-all hover:bg-[#3B82F6] active:translate-y-[1px] disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        {isSavingScore ? 'Saving…' : 'Save Score'}
                      </button>
                    </div>
                    {saveError && (
                      <p className="mt-1.5 text-xs font-semibold text-[#DC2626]">{saveError}</p>
                    )}
                  </form>
                )}

                <div className="mt-2.5 sm:mt-3">
                  <button
                    type="button"
                    onClick={() => void generateSpeedrun()}
                    className="inline-flex items-center gap-2 rounded-xl border-2 border-[#BFDBFE] bg-[#F4F9FF] px-3.5 py-1.5 text-xs font-bold text-[#0B2545] shadow-[0_2px_0_#DBEAFE] transition-all hover:border-[#60A5FA] active:translate-y-[1px] whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="h-3.5 w-3.5 text-[#2563EB]" />
                    <span>Play New {SPEEDRUN_PHRASE_COUNT}-Phrase Run</span>
                  </button>
                </div>
              </div>

              {/* Phrase Split Breakdown: 5 compact rows */}
              <div className="rounded-2xl border-2 border-[#DBEAFE] bg-[#F4F9FF] p-2.5 sm:p-3.5 lg:col-span-6">
                <h3 className="text-[11px] sm:text-xs font-bold uppercase tracking-wider text-[#0B2545]">
                  {SPEEDRUN_PHRASE_COUNT}-Phrase Split Times
                </h3>
                <ol className="mt-1.5 sm:mt-2 divide-y divide-[#DBEAFE]">
                  {splits.map((item, idx) => (
                    <li key={item.phrase.id} className="flex items-center justify-between gap-2 py-1 sm:py-1.5 text-[11px] sm:text-xs">
                      <div className="min-w-0 truncate">
                        <span className="font-mono font-bold text-[#3B5978] mr-1.5">
                          {String(idx + 1).padStart(2, '0')}.
                        </span>
                        <span className="font-mono font-bold text-[#0B2545]">
                          {item.phrase.plain}
                        </span>
                      </div>
                      <span className="font-mono font-bold tabular-nums text-[#1D4ED8] shrink-0">
                        {(item.splitMs / 1000).toFixed(2)}s
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Global Leaderboard shown only when Speedrun is idle or completed (hidden while running) */}
      {showLeaderboard && (
        <div className="flex-1 min-h-0">
          <LeaderboardView
            entries={leaderboard}
            isLoading={leaderboardLoading}
            error={leaderboardError}
            highlightEntryId={savedEntryId}
            onRefresh={onRefreshLeaderboard}
            compact
          />
        </div>
      )}
    </div>
  );
}
