import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Delete,
  Lightbulb,
  RefreshCw,
  RotateCcw,
  SkipForward,
  SlidersHorizontal,
  Space,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { CipherPhraseItem, TrainDifficulty } from '../types/cipher';
import {
  ALPHABET,
  evaluateArcadeKeystroke,
  letterToNumber,
  parseCipherWords,
  pickNextTrainingLetter,
  type LetterPoolRange,
} from '../utils/a1z26';
import { playFeedbackTone } from '../utils/sound';
import { apiPostJson } from '../utils/api';
import { AlphabetReferenceBar, type LetterStats } from './AlphabetReferenceBar';
import { CipherUnderlineBoard, type SlotRejectionState } from './CipherUnderlineBoard';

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

const STATS_STORAGE_KEY = 'cipher26_train_letter_stats_v1';

function loadStoredStats(): Record<string, LetterStats> {
  try {
    const raw = localStorage.getItem(STATS_STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, LetterStats>;
  } catch {
    return {};
  }
}

function formatDrillTimer(ms: number): string {
  const tenthsTotal = Math.max(0, Math.floor(ms / 100));
  const tenths = tenthsTotal % 10;
  const totalSec = Math.floor(tenthsTotal / 10);
  const sec = totalSec % 60;
  const min = Math.floor(totalSec / 60);
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${tenths}`;
}

export interface TrainSettingsState {
  autoAdvance: boolean;
  showActiveCursor: boolean;
  showLandmarks: boolean;
  highlightKeyTarget: boolean;
  showVowelCues: boolean;
  autoSkipSpace: boolean;
  showDrillTimer: boolean;
  arcadeComboMode: boolean;
  soundEnabled: boolean;
  strictMistakeReset: boolean;
}

const DEFAULT_TRAIN_SETTINGS: TrainSettingsState = {
  autoAdvance: true,
  showActiveCursor: false,
  showLandmarks: false,
  highlightKeyTarget: false,
  showVowelCues: false,
  autoSkipSpace: false,
  showDrillTimer: false,
  arcadeComboMode: false,
  soundEnabled: false,
  strictMistakeReset: false,
};

interface SettingDefinition {
  key: keyof TrainSettingsState;
  label: string;
  description: string;
}

const TRAIN_SETTING_ITEMS: readonly SettingDefinition[] = [
  {
    key: 'autoAdvance',
    label: 'Auto-advance on exact match',
    description: 'Jump right into the next puzzle when solved.',
  },
  {
    key: 'showActiveCursor',
    label: 'Active slot cursor',
    description: 'Highlight the current underline slot waiting for a key.',
  },
  {
    key: 'showLandmarks',
    label: 'Landmark anchors',
    description: 'Show anchor cues (A, E, J, M, O, T, Z) on drills and key.',
  },
  {
    key: 'highlightKeyTarget',
    label: 'Highlight target in key',
    description: 'Light up the current target letter in the A1Z26 key below.',
  },
  {
    key: 'showVowelCues',
    label: 'Vowel spotter cues',
    description: 'Mark blank vowel slots with a subtle sky dot.',
  },
  {
    key: 'autoSkipSpace',
    label: 'Auto-skip word spaces',
    description: 'Let letters jump across word gaps without pressing Space.',
  },
  {
    key: 'showDrillTimer',
    label: 'Live drill timer',
    description: 'Show a live stopwatch counter for the current drill.',
  },
  {
    key: 'arcadeComboMode',
    label: 'Arcade combo & XP',
    description: 'Track hit multipliers (x2–x4) and session XP points.',
  },
  {
    key: 'soundEnabled',
    label: 'Sound effects',
    description: 'Play tactile audio chimes for hits, rejections, and solves.',
  },
  {
    key: 'strictMistakeReset',
    label: 'Strict reset on mistake',
    description: 'Reset current phrase progress back to zero on any wrong key.',
  },
];

interface TrainModeProps {
  onResetUserData?: () => void;
}

export function TrainMode({ onResetUserData }: TrainModeProps = {}) {
  const [difficulty, setDifficulty] = useState<TrainDifficulty>('letters');
  const [letterRange, setLetterRange] = useState<LetterPoolRange>('all');
  const [wordCount, setWordCount] = useState<number>(2);
  const [focusWeakLetters, setFocusWeakLetters] = useState<boolean>(false);

  // Settings — all disabled by default except autoAdvance: true
  const [settings, setSettings] = useState<TrainSettingsState>(DEFAULT_TRAIN_SETTINGS);
  const [mobileSettingsOpen, setMobileSettingsOpen] = useState<boolean>(false);

  // Single-letter state
  const [currentLetter, setCurrentLetter] = useState<string>(() =>
    pickNextTrainingLetter({ range: 'all' })
  );
  const [singleLetterMatched, setSingleLetterMatched] = useState<boolean>(false);
  const [singleLetterHinted, setSingleLetterHinted] = useState<boolean>(false);
  const [lastWrongTyped, setLastWrongTyped] = useState<string | null>(null);

  // Phrase queue state
  const [phraseQueue, setPhraseQueue] = useState<CipherPhraseItem[]>([]);
  const [phraseIndex, setPhraseIndex] = useState<number>(0);
  const [phraseMatchedInput, setPhraseMatchedInput] = useState<string>('');
  const [isLoadingBatch, setIsLoadingBatch] = useState<boolean>(false);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [revealedCount, setRevealedCount] = useState<number>(0);
  const [phraseSolvedBanner, setPhraseSolvedBanner] = useState<boolean>(false);

  // Rejection animation state (both single-letter & phrase)
  const [rejection, setRejection] = useState<SlotRejectionState | null>(null);
  const rejectionSeqRef = useRef<number>(0);
  const rejectionTimerRef = useRef<number | null>(null);

  // Live drill timer (enabled via settings.showDrillTimer)
  const [drillElapsedMs, setDrillElapsedMs] = useState<number>(0);
  const drillStartRef = useRef<number>(Date.now());

  // Session progress, combo & per-letter mastery
  const [solvedCount, setSolvedCount] = useState<number>(0);
  const [streak, setStreak] = useState<number>(0);
  const [bestStreak, setBestStreak] = useState<number>(0);
  const [combo, setCombo] = useState<number>(0);
  const [xp, setXp] = useState<number>(0);
  const [totalAttempts, setTotalAttempts] = useState<number>(0);
  const [correctAttempts, setCorrectAttempts] = useState<number>(0);
  const [letterStats, setLetterStats] = useState<Record<string, LetterStats>>(loadStoredStats);

  const fetchAbortRef = useRef<AbortController | null>(null);
  const advanceTimerRef = useRef<number | null>(null);

  const toggleSetting = useCallback((key: keyof TrainSettingsState) => {
    setSettings((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const enabledSettingsCount = useMemo(
    () => TRAIN_SETTING_ITEMS.filter((item) => settings[item.key]).length,
    [settings]
  );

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

  const clearAdvanceTimer = useCallback(() => {
    if (advanceTimerRef.current !== null) {
      window.clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
  }, []);

  const resetDrillClock = useCallback(() => {
    drillStartRef.current = Date.now();
    setDrillElapsedMs(0);
  }, []);

  useEffect(() => {
    return () => {
      clearAdvanceTimer();
      clearRejection();
      fetchAbortRef.current?.abort();
    };
  }, [clearAdvanceTimer, clearRejection]);

  useEffect(() => {
    if (!settings.showDrillTimer) return;
    if ((difficulty === 'letters' && singleLetterMatched) || (difficulty !== 'letters' && phraseSolvedBanner)) {
      return;
    }
    const id = window.setInterval(() => {
      setDrillElapsedMs(Date.now() - drillStartRef.current);
    }, 100);
    return () => window.clearInterval(id);
  }, [settings.showDrillTimer, difficulty, singleLetterMatched, phraseSolvedBanner]);

  useEffect(() => {
    try {
      if (Object.keys(letterStats).length === 0) {
        localStorage.removeItem(STATS_STORAGE_KEY);
      } else {
        localStorage.setItem(STATS_STORAGE_KEY, JSON.stringify(letterStats));
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [letterStats]);

  const weakLetters = useMemo(() => {
    return ALPHABET.filter((ch) => {
      const st = letterStats[ch];
      return st && st.attempts >= 2 && st.mistakes / st.attempts >= 0.25;
    });
  }, [letterStats]);

  const weakLettersRef = useRef<string[]>(weakLetters);
  weakLettersRef.current = weakLetters;

  const recordLetterOutcome = useCallback((letter: string, isCorrect: boolean) => {
    const upper = letter.toUpperCase();
    if (upper < 'A' || upper > 'Z') return;
    setLetterStats((prev) => {
      const current = prev[upper] ?? { attempts: 0, mistakes: 0 };
      return {
        ...prev,
        [upper]: {
          attempts: current.attempts + 1,
          mistakes: current.mistakes + (isCorrect ? 0 : 1),
        },
      };
    });
  }, []);

  const fetchPhraseBatch = useCallback(
    async (
      targetDifficulty: Exclude<TrainDifficulty, 'letters'>,
      targetWordCount: number,
      useWeakFocus: boolean
    ) => {
      clearAdvanceTimer();
      clearRejection();
      fetchAbortRef.current?.abort();
      const controller = new AbortController();
      fetchAbortRef.current = controller;

      setIsLoadingBatch(true);
      setBatchError(null);
      try {
        const data = await apiPostJson<{ phrases?: CipherPhraseItem[] }>(
          '/api/train/generate',
          {
            count: 5,
            wordCount: targetWordCount,
            difficulty: targetDifficulty,
            focusLetters: useWeakFocus ? weakLettersRef.current : [],
          },
          controller.signal
        );
        if (!data.phrases || data.phrases.length === 0) {
          throw new Error('Could not generate training phrases.');
        }
        setPhraseQueue(data.phrases);
        setPhraseIndex(0);
        setPhraseMatchedInput('');
        setRevealedCount(0);
        setPhraseSolvedBanner(false);
        resetDrillClock();
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        setBatchError(err instanceof Error ? err.message : 'Failed to load training phrases.');
      } finally {
        if (fetchAbortRef.current === controller) {
          setIsLoadingBatch(false);
        }
      }
    },
    [clearAdvanceTimer, clearRejection, resetDrillClock]
  );

  // Fetch phrases automatically when entering a phrase difficulty or changing wordCount/difficulty
  useEffect(() => {
    clearAdvanceTimer();
    clearRejection();
    if (difficulty === 'letters') {
      fetchAbortRef.current?.abort();
      setIsLoadingBatch(false);
      resetDrillClock();
      return;
    }
    void fetchPhraseBatch(difficulty, wordCount, focusWeakLetters);
  }, [difficulty, wordCount, focusWeakLetters, fetchPhraseBatch, clearAdvanceTimer, clearRejection, resetDrillClock]);

  const currentPhrase = phraseQueue[phraseIndex] ?? null;

  const singleParsedWords = useMemo(() => parseCipherWords(currentLetter), [currentLetter]);
  const parsedWords = useMemo(() => {
    if (!currentPhrase) return [];
    return parseCipherWords(currentPhrase.plain);
  }, [currentPhrase]);

  const nextExpectedChar = useMemo(() => {
    if (!currentPhrase) return null;
    if (phraseMatchedInput.length >= currentPhrase.plain.length) return null;
    return currentPhrase.plain[phraseMatchedInput.length] ?? null;
  }, [currentPhrase, phraseMatchedInput]);

  const activeTargetLetter = useMemo(() => {
    if (difficulty === 'letters') return currentLetter;
    if (!nextExpectedChar) return null;
    if (nextExpectedChar === ' ' && currentPhrase) {
      const afterSpace = currentPhrase.plain[phraseMatchedInput.length + 1];
      return afterSpace && afterSpace >= 'A' && afterSpace <= 'Z' ? afterSpace : null;
    }
    return nextExpectedChar >= 'A' && nextExpectedChar <= 'Z' ? nextExpectedChar : null;
  }, [difficulty, currentLetter, nextExpectedChar, currentPhrase, phraseMatchedInput.length]);

  const advanceLetter = useCallback(
    (nextRange: LetterPoolRange = letterRange, prev: string = currentLetter) => {
      clearAdvanceTimer();
      clearRejection();
      const next = pickNextTrainingLetter({
        range: nextRange,
        weakLetters: weakLettersRef.current,
        previousLetter: prev,
      });
      setCurrentLetter(next);
      setSingleLetterMatched(false);
      setSingleLetterHinted(false);
      setLastWrongTyped(null);
      resetDrillClock();
    },
    [letterRange, currentLetter, clearAdvanceTimer, clearRejection, resetDrillClock]
  );

  const handleSingleLetterGuess = useCallback(
    (guessRaw: string) => {
      if (singleLetterMatched) return;
      const guess = guessRaw.toUpperCase();
      if (guess < 'A' || guess > 'Z') return;

      setTotalAttempts((n) => n + 1);
      if (guess === currentLetter) {
        clearRejection();
        setLastWrongTyped(null);
        setCorrectAttempts((n) => n + 1);
        setSolvedCount((n) => n + 1);
        setStreak((s) => {
          const next = s + 1;
          setBestStreak((b) => Math.max(b, next));
          return next;
        });
        setCombo((c) => {
          const nextCombo = c + 1;
          const mult = Math.min(4, 1 + Math.floor(nextCombo / 4));
          setXp((prevXp) => prevXp + 10 * mult);
          return nextCombo;
        });
        recordLetterOutcome(currentLetter, true);
        playFeedbackTone('correct', settings.soundEnabled);
        setSingleLetterMatched(true);
        if (settings.autoAdvance) {
          clearAdvanceTimer();
          advanceTimerRef.current = window.setTimeout(() => {
            advanceLetter(letterRange, currentLetter);
          }, 260);
        }
      } else {
        setStreak(0);
        setCombo(0);
        setLastWrongTyped(guess);
        recordLetterOutcome(currentLetter, false);
        playFeedbackTone('error', settings.soundEnabled);
        triggerRejection(0, guess, 'wrong_letter');
      }
    },
    [
      singleLetterMatched,
      currentLetter,
      clearRejection,
      recordLetterOutcome,
      settings.soundEnabled,
      settings.autoAdvance,
      clearAdvanceTimer,
      advanceLetter,
      letterRange,
      triggerRejection,
    ]
  );

  const advancePhrase = useCallback(() => {
    clearAdvanceTimer();
    clearRejection();
    setPhraseSolvedBanner(false);
    setPhraseMatchedInput('');
    setRevealedCount(0);
    setLastWrongTyped(null);
    resetDrillClock();

    if (phraseIndex + 1 < phraseQueue.length) {
      setPhraseIndex((idx) => idx + 1);
    } else if (difficulty !== 'letters') {
      void fetchPhraseBatch(difficulty, wordCount, focusWeakLetters);
    }
  }, [
    clearAdvanceTimer,
    clearRejection,
    resetDrillClock,
    phraseIndex,
    phraseQueue.length,
    difficulty,
    wordCount,
    focusWeakLetters,
    fetchPhraseBatch,
  ]);

  const handlePhraseKeyPress = useCallback(
    (key: string) => {
      if (!currentPhrase || phraseSolvedBanner) return;
      const outcome = evaluateArcadeKeystroke(currentPhrase.plain, phraseMatchedInput, key, {
        autoSkipSpace: settings.autoSkipSpace,
      });

      if (outcome.reason === 'ignored') return;

      if (outcome.accepted) {
        clearRejection();
        setLastWrongTyped(null);
        setPhraseMatchedInput(outcome.nextMatchedInput);

        if (key !== 'Backspace') {
          if (outcome.expectedChar && outcome.expectedChar >= 'A' && outcome.expectedChar <= 'Z') {
            recordLetterOutcome(outcome.expectedChar, true);
            setTotalAttempts((n) => n + 1);
            setCorrectAttempts((n) => n + 1);
            setCombo((c) => {
              const nextCombo = c + 1;
              const mult = Math.min(4, 1 + Math.floor(nextCombo / 5));
              setXp((prevXp) => prevXp + 5 * mult);
              return nextCombo;
            });
          }

          if (outcome.isExactMatch) {
            setSolvedCount((n) => n + 1);
            setStreak((s) => {
              const next = s + 1;
              setBestStreak((b) => Math.max(b, next));
              return next;
            });
            setXp((prevXp) => prevXp + 25);
            playFeedbackTone('phrase', settings.soundEnabled);
            setPhraseSolvedBanner(true);
            if (settings.autoAdvance) {
              clearAdvanceTimer();
              advanceTimerRef.current = window.setTimeout(() => {
                advancePhrase();
              }, 380);
            }
          } else {
            playFeedbackTone('correct', settings.soundEnabled);
          }
        }
      } else {
        // Rejected keystroke: wrong letter or forgot space between words
        if (outcome.expectedChar && outcome.expectedChar >= 'A' && outcome.expectedChar <= 'Z') {
          recordLetterOutcome(outcome.expectedChar, false);
        }
        setTotalAttempts((n) => n + 1);
        setStreak(0);
        setCombo(0);
        setLastWrongTyped(
          outcome.reason === 'need_space' ? 'SPACE' : outcome.attemptedKey
        );
        playFeedbackTone('error', settings.soundEnabled);

        const slotIdx = outcome.rejectedAtCharIndex ?? phraseMatchedInput.length;
        const rejectDisplayChar =
          outcome.attemptedKey === ' ' ? '⎵' : outcome.attemptedKey;
        triggerRejection(slotIdx, rejectDisplayChar, outcome.reason);

        if (settings.strictMistakeReset) {
          setPhraseMatchedInput('');
        }
      }
    },
    [
      currentPhrase,
      phraseSolvedBanner,
      phraseMatchedInput,
      settings.autoSkipSpace,
      settings.soundEnabled,
      settings.autoAdvance,
      settings.strictMistakeReset,
      clearRejection,
      recordLetterOutcome,
      clearAdvanceTimer,
      advancePhrase,
      triggerRejection,
    ]
  );

  const handleRevealHint = useCallback(() => {
    if (difficulty === 'letters') {
      setSingleLetterHinted(true);
      return;
    }
    if (!currentPhrase || phraseSolvedBanner) return;
    const nextChar = currentPhrase.plain[phraseMatchedInput.length];
    if (!nextChar) return;
    setRevealedCount((c) => c + 1);
    handlePhraseKeyPress(nextChar);
  }, [difficulty, currentPhrase, phraseSolvedBanner, phraseMatchedInput, handlePhraseKeyPress]);

  // Global keyboard handler for both Single-Letter and Phrase drills (zero text input box, zero paste)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (mobileSettingsOpen) {
        if (e.key === 'Escape') setMobileSettingsOpen(false);
        return;
      }
      if (isEditableTextTarget(e.target)) return;

      if (e.metaKey || e.ctrlKey || e.altKey) {
        const lower = e.key.toLowerCase();
        if ((e.metaKey || e.ctrlKey) && (lower === 'a' || lower === 'c' || lower === 'v' || lower === 'x')) {
          e.preventDefault();
        }
        return;
      }

      if (difficulty === 'letters') {
        if (e.repeat) return;
        if (/^[a-zA-Z]$/.test(e.key)) {
          e.preventDefault();
          handleSingleLetterGuess(e.key);
        } else if (e.key === 'Enter' && singleLetterMatched && !settings.autoAdvance) {
          e.preventDefault();
          advanceLetter();
        }
        return;
      }

      if (e.repeat && e.key !== 'Backspace') return;

      if (e.key === 'Enter' && phraseSolvedBanner && !settings.autoAdvance) {
        e.preventDefault();
        advancePhrase();
        return;
      }

      if (!currentPhrase || phraseSolvedBanner) return;

      if (
        e.key === ' ' &&
        (e.target instanceof HTMLButtonElement ||
          (e.target instanceof HTMLInputElement && e.target.type === 'checkbox'))
      ) {
        return;
      }

      if (e.key === 'Backspace' || e.key === ' ' || /^[a-zA-Z]$/.test(e.key)) {
        e.preventDefault();
        handlePhraseKeyPress(e.key);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    mobileSettingsOpen,
    difficulty,
    handleSingleLetterGuess,
    singleLetterMatched,
    settings.autoAdvance,
    advanceLetter,
    phraseSolvedBanner,
    advancePhrase,
    currentPhrase,
    handlePhraseKeyPress,
  ]);

  const handleReferenceTileClick = useCallback(
    (letter: string) => {
      if (difficulty === 'letters') {
        handleSingleLetterGuess(letter);
      } else if (currentPhrase && !phraseSolvedBanner) {
        handlePhraseKeyPress(letter);
      }
    },
    [difficulty, handleSingleLetterGuess, currentPhrase, phraseSolvedBanner, handlePhraseKeyPress]
  );

  const handleResetStats = useCallback(() => {
    clearAdvanceTimer();
    clearRejection();
    setSolvedCount(0);
    setStreak(0);
    setBestStreak(0);
    setCombo(0);
    setXp(0);
    setTotalAttempts(0);
    setCorrectAttempts(0);
    setLetterStats({});
    weakLettersRef.current = [];
    setFocusWeakLetters(false);
    setLetterRange('all');
    setRevealedCount(0);
    setSingleLetterHinted(false);
    setSingleLetterMatched(false);
    setLastWrongTyped(null);
    setPhraseMatchedInput('');
    setPhraseSolvedBanner(false);
    resetDrillClock();
    try {
      localStorage.removeItem(STATS_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    onResetUserData?.();
    if (difficulty === 'letters') {
      setCurrentLetter(pickNextTrainingLetter({ range: 'all' }));
    }
  }, [clearAdvanceTimer, clearRejection, resetDrillClock, onResetUserData, difficulty]);

  const accuracyPct =
    totalAttempts > 0 ? Math.round((correctAttempts / totalAttempts) * 100) : 100;
  const comboMultiplier = Math.min(4, 1 + Math.floor(combo / (difficulty === 'letters' ? 4 : 5)));

  const currentLetterNum = letterToNumber(currentLetter) ?? 1;
  const nearestLandmark = useMemo(() => {
    const landmarks = [
      { letter: 'A', num: 1 },
      { letter: 'E', num: 5 },
      { letter: 'J', num: 10 },
      { letter: 'M', num: 13 },
      { letter: 'O', num: 15 },
      { letter: 'T', num: 20 },
      { letter: 'Z', num: 26 },
    ].filter((item) => item.num !== currentLetterNum);
    return landmarks.reduce((best, item) =>
      Math.abs(item.num - currentLetterNum) < Math.abs(best.num - currentLetterNum) ? item : best
    );
  }, [currentLetterNum]);

  const renderSettingsList = (compact = false) => (
    <div className={compact ? 'grid grid-cols-1 gap-1.5' : 'grid grid-cols-1 gap-1.5'}>
      {TRAIN_SETTING_ITEMS.map((item) => {
        const checked = settings[item.key];
        return (
          <label
            key={item.key}
            title={item.description}
            className={`flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-xs transition-colors ${
              checked
                ? 'border-[#60A5FA] bg-[#EFF6FF] text-[#0B2545]'
                : 'border-[#E0ECFF] bg-[#F4F9FF] text-[#3B5978] hover:border-[#93C5FD]'
            }`}
          >
            <div className="min-w-0">
              <span className="block truncate font-semibold text-[#0B2545]">{item.label}</span>
              {compact && (
                <span className="block truncate text-[11px] text-[#3B5978]">
                  {item.description}
                </span>
              )}
            </div>
            <input
              type="checkbox"
              checked={checked}
              onChange={() => toggleSetting(item.key)}
              onClick={(e) => {
                if (e.detail > 0) e.currentTarget.blur();
              }}
              aria-label={item.label}
              className="h-4 w-4 shrink-0 cursor-pointer accent-[#2563EB]"
            />
          </label>
        );
      })}
    </div>
  );

  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-6xl flex-col">
      {/* Main 2-Zone Game Layout: Control & Settings Deck on Left + Interactive Stage & Key on Right */}
      <div className="flex flex-1 min-h-0 min-w-0 flex-col gap-2 sm:gap-4 lg:grid lg:grid-cols-12">
        {/* Left Control & Settings Deck */}
        <aside
          aria-label="Training Difficulty and Settings"
          className="flex min-w-0 shrink-0 flex-col justify-between gap-2 rounded-2xl border-2 border-[#BFDBFE] bg-white p-2.5 sm:p-4 shadow-[0_4px_0_#DBEAFE] lg:col-span-4 lg:h-full lg:min-h-0"
        >
          <div className="flex min-h-0 flex-1 flex-col gap-2 sm:gap-3">
            {/* Difficulty Selector */}
            <div className="shrink-0">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-xs sm:text-sm font-extrabold uppercase tracking-wider text-[#0B2545]">
                  Difficulty
                </h2>
                <button
                  type="button"
                  onClick={() => setMobileSettingsOpen(true)}
                  className="inline-flex items-center gap-1 rounded-xl border-2 border-[#BFDBFE] bg-[#F4F9FF] px-2 py-0.5 text-[11px] font-bold text-[#1D4ED8] shadow-[0_2px_0_#DBEAFE] lg:hidden whitespace-nowrap shrink-0"
                >
                  <SlidersHorizontal className="h-3 w-3" />
                  <span>Settings ({enabledSettingsCount})</span>
                </button>
              </div>
              <div className="mt-1 sm:mt-2 grid grid-cols-4 gap-1 sm:grid-cols-2 sm:gap-1.5">
                {(
                  [
                    { id: 'letters', label: 'Single Letters', shortLabel: 'Letters' },
                    { id: 'beginner', label: 'Beginner', shortLabel: 'Beginner' },
                    { id: 'intermediate', label: 'Intermediate', shortLabel: 'Interm.' },
                    { id: 'advanced', label: 'Advanced', shortLabel: 'Advanced' },
                  ] as const
                ).map((item) => {
                  const active = difficulty === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={(e) => {
                        if (e.detail > 0) e.currentTarget.blur();
                        setDifficulty(item.id);
                      }}
                      aria-pressed={active}
                      className={`rounded-xl border-2 px-1.5 py-1 sm:px-2.5 sm:py-1.5 text-center sm:text-left text-[11px] sm:text-xs font-bold transition-all active:translate-y-[1px] whitespace-nowrap shrink-0 ${
                        active
                          ? 'border-[#1D4ED8] bg-[#2563EB] text-white shadow-[0_2px_0_#1E40AF]'
                          : 'border-[#DBEAFE] bg-[#F4F9FF] text-[#0B2545] shadow-[0_2px_0_#DBEAFE] hover:border-[#60A5FA]'
                      }`}
                    >
                      <span className="sm:hidden">{item.shortLabel}</span>
                      <span className="hidden sm:inline">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Pool / Phrase Length Controls */}
            <div className="shrink-0 border-t-2 border-[#EFF6FF] pt-1.5 sm:pt-2.5">
              {difficulty === 'letters' ? (
                <div className="flex items-center justify-between gap-2 sm:block">
                  <label
                    htmlFor="letter-pool-select"
                    className="block shrink-0 text-[11px] sm:text-xs font-bold text-[#0B2545]"
                  >
                    Letter Focus Pool
                  </label>
                  <select
                    id="letter-pool-select"
                    value={letterRange}
                    onChange={(e) => {
                      const nextRange = e.target.value as LetterPoolRange;
                      setLetterRange(nextRange);
                      advanceLetter(nextRange, currentLetter);
                      e.currentTarget.blur();
                    }}
                    className="sm:mt-1 w-full min-w-0 rounded-xl border-2 border-[#BFDBFE] bg-[#F4F9FF] px-2 py-1 sm:px-2.5 sm:py-1.5 text-[11px] sm:text-xs font-semibold text-[#0B2545] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]"
                  >
                    <option value="all">All 26 Letters (1–26)</option>
                    <option value="1-13">First Half: A–M (1–13)</option>
                    <option value="14-26">Second Half: N–Z (14–26)</option>
                    <option value="landmarks">Landmarks (A, E, J, M, O, T, Z)</option>
                    <option value="weakest">
                      Weakest Letters ({weakLetters.length > 0 ? weakLetters.join(', ') : 'All'})
                    </option>
                  </select>
                </div>
              ) : (
                <div className="flex flex-col gap-1.5">
                  <div>
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="phrase-length-slider"
                        className="text-[11px] sm:text-xs font-bold text-[#0B2545]"
                      >
                        Phrase Length
                      </label>
                      <span className="font-mono text-[11px] sm:text-xs font-extrabold tabular-nums text-[#1D4ED8]">
                        {wordCount} {wordCount === 1 ? 'word' : 'words'}
                      </span>
                    </div>
                    <input
                      id="phrase-length-slider"
                      type="range"
                      min={1}
                      max={6}
                      step={1}
                      value={wordCount}
                      onChange={(e) => setWordCount(Number(e.target.value))}
                      onPointerUp={(e) => e.currentTarget.blur()}
                      className="mt-0.5 w-full accent-[#2563EB]"
                    />
                  </div>

                  <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-[#DBEAFE] bg-[#F4F9FF] px-2.5 py-1 text-[11px] sm:text-xs">
                    <span className="font-semibold text-[#0B2545]">
                      Prioritize weak letters ({weakLetters.length})
                    </span>
                    <input
                      type="checkbox"
                      checked={focusWeakLetters}
                      onChange={(e) => setFocusWeakLetters(e.target.checked)}
                      onClick={(e) => {
                        if (e.detail > 0) e.currentTarget.blur();
                      }}
                      className="h-3.5 w-3.5 sm:h-4 sm:w-4 accent-[#2563EB]"
                    />
                  </label>
                </div>
              )}
            </div>

            {/* Desktop Settings Section (10 Settings, disabled by default except autoAdvance) */}
            <div className="hidden min-h-0 flex-1 flex-col border-t-2 border-[#EFF6FF] pt-2.5 lg:flex">
              <div className="mb-1.5 flex shrink-0 items-center justify-between">
                <h3 className="font-display text-xs font-extrabold uppercase tracking-wider text-[#0B2545]">
                  Settings
                </h3>
                <span className="text-[11px] font-semibold text-[#3B5978] tabular-nums">
                  {enabledSettingsCount} / {TRAIN_SETTING_ITEMS.length} active
                </span>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
                {renderSettingsList(false)}
              </div>
            </div>
          </div>

          {weakLetters.length > 0 && (
            <div className="shrink-0 border-t-2 border-[#EFF6FF] pt-1.5 text-[11px] sm:text-xs text-[#3B5978]">
              <span className="font-bold text-[#0B2545]">Needs review: </span>
              <span className="font-mono font-bold text-[#D97706]">{weakLetters.join(', ')}</span>
            </div>
          )}
        </aside>

        {/* Right Interactive Game Stage + Embedded Bottom Reference Key */}
        <section
          aria-label="Training Stage"
          className="flex flex-1 min-h-0 min-w-0 flex-col justify-between gap-1.5 sm:gap-3 rounded-2xl border-2 border-[#BFDBFE] bg-white p-2.5 sm:p-5 shadow-[0_4px_0_#DBEAFE] lg:col-span-8 lg:h-full"
        >
          {/* Quiet unboxed session HUD */}
          <div className="flex shrink-0 items-center justify-between gap-1.5 sm:gap-2 border-b-2 border-[#EFF6FF] pb-1.5 sm:pb-2.5">
            <div className="flex min-w-0 items-center gap-1 sm:gap-1.5 overflow-hidden text-[11px] sm:text-xs text-[#3B5978]">
              <span className="font-display font-extrabold text-[#0B2545] whitespace-nowrap">
                {difficulty === 'letters'
                  ? 'Single Letter'
                  : `${difficulty.charAt(0).toUpperCase() + difficulty.slice(1)} · ${wordCount}w`}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-semibold tabular-nums whitespace-nowrap">
                Solved {solvedCount}
              </span>
              <span aria-hidden="true" className="hidden sm:inline">·</span>
              <span className="hidden sm:inline font-semibold tabular-nums whitespace-nowrap">
                Acc {accuracyPct}%
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-semibold tabular-nums whitespace-nowrap">
                Streak {streak}
                {!(settings.arcadeComboMode && settings.showDrillTimer) && (
                  <span className="hidden xl:inline"> (Best {bestStreak})</span>
                )}
              </span>
              {settings.arcadeComboMode && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono font-extrabold text-[#1D4ED8] tabular-nums whitespace-nowrap">
                    x{comboMultiplier} · {xp}XP
                  </span>
                </>
              )}
              {settings.showDrillTimer && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono font-bold text-[#0284C7] tabular-nums whitespace-nowrap">
                    {formatDrillTimer(drillElapsedMs)}
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <button
                type="button"
                onClick={(e) => {
                  if (e.detail > 0) e.currentTarget.blur();
                  toggleSetting('soundEnabled');
                }}
                aria-label={settings.soundEnabled ? 'Mute sound effects' : 'Enable sound effects'}
                className="inline-flex items-center gap-1 rounded-xl border-2 border-[#DBEAFE] bg-[#F4F9FF] px-2 py-1 sm:px-2.5 text-[11px] sm:text-xs font-bold text-[#1E3A5F] shadow-[0_2px_0_#DBEAFE] transition-all hover:border-[#60A5FA] active:translate-y-[1px] whitespace-nowrap shrink-0"
              >
                {settings.soundEnabled ? (
                  <Volume2 className="h-3.5 w-3.5 text-[#2563EB]" />
                ) : (
                  <VolumeX className="h-3.5 w-3.5 text-[#64748B]" />
                )}
                <span className="hidden sm:inline">
                  {settings.soundEnabled ? 'Sound On' : 'Muted'}
                </span>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  if (e.detail > 0) e.currentTarget.blur();
                  handleResetStats();
                }}
                className="inline-flex items-center gap-1 rounded-xl border-2 border-[#DBEAFE] bg-[#F4F9FF] px-2 py-1 sm:px-2.5 text-[11px] sm:text-xs font-bold text-[#1E3A5F] shadow-[0_2px_0_#DBEAFE] transition-all hover:border-[#60A5FA] active:translate-y-[1px] whitespace-nowrap shrink-0"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset Stats</span>
              </button>
            </div>
          </div>

          {/* Drill Content */}
          {difficulty === 'letters' ? (
            <div className="flex flex-1 min-h-0 flex-col items-center justify-center py-1 sm:py-2 text-center">
              <p className="text-[11px] sm:text-xs font-semibold text-[#3B5978]">
                Press the matching letter key or tap a tile below to drop it onto the line
              </p>

              <div className="mt-2 sm:mt-4">
                <CipherUnderlineBoard
                  parsedWords={singleParsedWords}
                  matchedCount={singleLetterMatched ? 1 : 0}
                  rejection={rejection}
                  showActiveCursor={settings.showActiveCursor}
                  showVowelCues={settings.showVowelCues}
                  size="single"
                  testId="train-single-board"
                  numberTestId="train-letter-number"
                />
              </div>

              {settings.showLandmarks && (
                <p className="mt-1.5 sm:mt-2.5 text-[11px] sm:text-xs font-medium text-[#3B5978] tabular-nums">
                  Landmark anchor:{' '}
                  <span className="font-mono font-bold text-[#0284C7]">
                    {nearestLandmark.letter} = {nearestLandmark.num}
                  </span>
                </p>
              )}

              {/* Explicit non-hue-only status readout */}
              <div className="mt-1.5 sm:mt-2.5 min-h-[22px] sm:min-h-[28px]">
                {singleLetterMatched ? (
                  <div className="inline-flex items-center gap-2 text-xs sm:text-sm font-bold text-[#059669]">
                    <span>Correct! {currentLetterNum} = {currentLetter}</span>
                    {!settings.autoAdvance && (
                      <button
                        type="button"
                        onClick={(e) => {
                          if (e.detail > 0) e.currentTarget.blur();
                          advanceLetter();
                        }}
                        className="rounded-xl bg-[#2563EB] px-3 py-1 text-xs font-bold text-white shadow-[0_2px_0_#1E40AF] hover:bg-[#1D4ED8] active:translate-y-[1px]"
                      >
                        Next Letter
                      </button>
                    )}
                  </div>
                ) : rejection ? (
                  <p className="text-xs sm:text-sm font-bold text-[#DC2626]">
                    Rejected {rejection.letter} — try another letter!
                  </p>
                ) : lastWrongTyped ? (
                  <p className="text-xs sm:text-sm font-medium text-[#DC2626]">
                    Not {lastWrongTyped} — try matching {currentLetterNum}
                  </p>
                ) : (
                  <p className="text-xs sm:text-sm font-medium text-[#3B5978]">
                    Awaiting keystroke…
                  </p>
                )}
              </div>

              <div className="mt-1.5 sm:mt-3 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={(e) => {
                    if (e.detail > 0) e.currentTarget.blur();
                    handleRevealHint();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border-2 border-[#DBEAFE] bg-[#F4F9FF] px-3 py-1.5 text-xs font-bold text-[#0B2545] shadow-[0_2px_0_#DBEAFE] transition-all hover:border-[#60A5FA] active:translate-y-[1px] whitespace-nowrap shrink-0"
                >
                  <Lightbulb className="h-3.5 w-3.5 text-[#D97706]" />
                  <span>Highlight in Key</span>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    if (e.detail > 0) e.currentTarget.blur();
                    advanceLetter();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border-2 border-[#DBEAFE] bg-[#F4F9FF] px-3 py-1.5 text-xs font-bold text-[#0B2545] shadow-[0_2px_0_#DBEAFE] transition-all hover:border-[#60A5FA] active:translate-y-[1px] whitespace-nowrap shrink-0"
                >
                  <SkipForward className="h-3.5 w-3.5 text-[#2563EB]" />
                  <span>Skip Letter</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-1 min-h-0 flex-col justify-center py-0.5 sm:py-1">
              {isLoadingBatch ? (
                <div className="flex flex-col items-center justify-center py-6 text-center">
                  <RefreshCw className="h-6 w-6 animate-spin text-[#2563EB]" />
                  <p className="mt-3 font-display text-sm font-bold text-[#0B2545]">
                    Generating {wordCount}-word {difficulty} drills…
                  </p>
                  <p className="mt-1 text-xs text-[#3B5978]">
                    Setting up letter underlines with A1Z26 numbers below
                  </p>
                </div>
              ) : batchError ? (
                <div className="flex flex-col items-center justify-center rounded-2xl border-2 border-[#FCA5A5] bg-[#FEF2F2] p-4 sm:p-5 text-center">
                  <p className="text-sm font-bold text-[#991B1B]">
                    Phrase generation unavailable
                  </p>
                  <p className="mt-1.5 max-w-md text-xs text-[#7F1D1D]">{batchError}</p>
                  <button
                    type="button"
                    onClick={() => void fetchPhraseBatch(difficulty, wordCount, focusWeakLetters)}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-[#2563EB] px-4 py-2 text-xs font-bold text-white shadow-[0_3px_0_#1E40AF] hover:bg-[#1D4ED8]"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Retry Generation</span>
                  </button>
                </div>
              ) : currentPhrase ? (
                <div className="flex flex-col gap-2 sm:gap-3">
                  <div className="flex items-center justify-between text-[11px] sm:text-xs text-[#3B5978]">
                    <span className="font-semibold tabular-nums">
                      Drill {phraseIndex + 1} of {phraseQueue.length}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        if (e.detail > 0) e.currentTarget.blur();
                        void fetchPhraseBatch(difficulty, wordCount, focusWeakLetters);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] sm:text-xs font-bold text-[#1D4ED8] hover:underline"
                    >
                      <RefreshCw className="h-3 w-3" />
                      <span>New Batch</span>
                    </button>
                  </div>

                  {/* Underline + Number-Below Board */}
                  <CipherUnderlineBoard
                    parsedWords={parsedWords}
                    matchedCount={phraseMatchedInput.length}
                    rejection={rejection}
                    showActiveCursor={settings.showActiveCursor}
                    showVowelCues={settings.showVowelCues}
                    nextIsSpace={nextExpectedChar === ' '}
                    size="medium"
                    testId="train-cipher-display"
                  />

                  {/* Live explicit status + action controls */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-h-[20px] text-[11px] sm:text-xs font-semibold">
                      {phraseSolvedBanner ? (
                        <div className="flex items-center gap-2 sm:gap-3 text-[#059669]">
                          <span>Solved: {currentPhrase.plain}</span>
                          {!settings.autoAdvance && (
                            <button
                              type="button"
                              onClick={(e) => {
                                if (e.detail > 0) e.currentTarget.blur();
                                advancePhrase();
                              }}
                              className="rounded-xl bg-[#059669] px-3 py-1 text-xs font-bold text-white shadow-[0_2px_0_#047857] hover:bg-[#047857]"
                            >
                              Next Phrase
                            </button>
                          )}
                        </div>
                      ) : rejection?.reason === 'need_space' ? (
                        <span className="text-[#DC2626]">
                          Word finished — press Spacebar before the next word!
                        </span>
                      ) : rejection ? (
                        <span className="text-[#DC2626]">
                          Rejected {rejection.letter} — try another letter!
                        </span>
                      ) : nextExpectedChar === ' ' ? (
                        <span className="text-[#1D4ED8]">
                          Word complete · Press Spacebar for next word
                        </span>
                      ) : (
                        <span className="text-[#3B5978] tabular-nums">
                          Matched {phraseMatchedInput.length} / {currentPhrase.plain.length}
                          {revealedCount > 0 ? ` · Hints ${revealedCount}` : ''}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                      <button
                        type="button"
                        onClick={(e) => {
                          if (e.detail > 0) e.currentTarget.blur();
                          handlePhraseKeyPress(' ');
                        }}
                        aria-label="Insert space between words"
                        className="inline-flex items-center gap-1 rounded-xl border-2 border-[#DBEAFE] bg-[#F4F9FF] px-2 py-1 text-[11px] sm:text-xs font-bold text-[#0B2545] shadow-[0_2px_0_#DBEAFE] hover:border-[#60A5FA] active:translate-y-[1px] whitespace-nowrap shrink-0"
                      >
                        <Space className="h-3.5 w-3.5 text-[#2563EB]" />
                        <span>Space</span>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          if (e.detail > 0) e.currentTarget.blur();
                          handlePhraseKeyPress('Backspace');
                        }}
                        aria-label="Backspace last letter"
                        className="inline-flex items-center gap-1 rounded-xl border-2 border-[#DBEAFE] bg-[#F4F9FF] px-2 py-1 text-[11px] sm:text-xs font-bold text-[#0B2545] shadow-[0_2px_0_#DBEAFE] hover:border-[#60A5FA] active:translate-y-[1px] whitespace-nowrap shrink-0 sm:hidden"
                      >
                        <Delete className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          if (e.detail > 0) e.currentTarget.blur();
                          handleRevealHint();
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl border-2 border-[#DBEAFE] bg-[#F4F9FF] px-2.5 py-1 sm:px-3 text-[11px] sm:text-xs font-bold text-[#0B2545] shadow-[0_2px_0_#DBEAFE] transition-all hover:border-[#60A5FA] active:translate-y-[1px] whitespace-nowrap shrink-0"
                      >
                        <Lightbulb className="h-3.5 w-3.5 text-[#D97706]" />
                        <span className="hidden sm:inline">Reveal Next</span>
                        <span className="sm:hidden">Hint</span>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          if (e.detail > 0) e.currentTarget.blur();
                          advancePhrase();
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl border-2 border-[#DBEAFE] bg-[#F4F9FF] px-2.5 py-1 sm:px-3 text-[11px] sm:text-xs font-bold text-[#0B2545] shadow-[0_2px_0_#DBEAFE] transition-all hover:border-[#60A5FA] active:translate-y-[1px] whitespace-nowrap shrink-0"
                      >
                        <SkipForward className="h-3.5 w-3.5 text-[#2563EB]" />
                        <span>Skip</span>
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          )}

          {/* Always-Visible Reference Key directly below the drill inside the same section */}
          <AlphabetReferenceBar
            embedded
            activeLetter={activeTargetLetter}
            highlightEnabled={
              settings.highlightKeyTarget || (difficulty === 'letters' && singleLetterHinted)
            }
            showLandmarks={settings.showLandmarks}
            letterStats={letterStats}
            onSelectLetter={handleReferenceTileClick}
          />
        </section>
      </div>

      {/* Mobile Settings Modal/Drawer (< lg screens) so 390x844 fits with zero scrolling */}
      {mobileSettingsOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Train Mode Settings"
          className="fixed inset-0 z-50 flex items-end justify-center bg-[#0B2545]/50 p-3 sm:items-center lg:hidden"
          onClick={() => setMobileSettingsOpen(false)}
        >
          <div
            className="flex max-h-[82dvh] w-full max-w-md flex-col rounded-2xl border-2 border-[#BFDBFE] bg-white p-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between border-b-2 border-[#EFF6FF] pb-2">
              <div>
                <h2 className="font-display text-base font-extrabold text-[#0B2545]">Settings</h2>
                <p className="text-xs text-[#3B5978]">
                  {enabledSettingsCount} of {TRAIN_SETTING_ITEMS.length} enabled
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMobileSettingsOpen(false)}
                aria-label="Close settings"
                className="rounded-xl border-2 border-[#DBEAFE] bg-[#F4F9FF] p-1.5 text-[#0B2545]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto pr-1">
              {renderSettingsList(true)}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
