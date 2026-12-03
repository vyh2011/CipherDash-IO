import { ALPHABET } from '../utils/a1z26';

export interface LetterStats {
  attempts: number;
  mistakes: number;
}

const LANDMARK_LETTERS = new Set(['A', 'E', 'J', 'M', 'O', 'T', 'Z']);

interface AlphabetReferenceBarProps {
  activeLetter: string | null;
  highlightEnabled: boolean;
  showLandmarks?: boolean;
  letterStats: Record<string, LetterStats>;
  onSelectLetter?: (letter: string) => void;
  embedded?: boolean;
}

export function AlphabetReferenceBar({
  activeLetter,
  highlightEnabled,
  showLandmarks = false,
  letterStats,
  onSelectLetter,
  embedded = false,
}: AlphabetReferenceBarProps) {
  return (
    <section
      aria-label="A1Z26 Alphabet Reference Key"
      data-testid="train-reference-bar"
      className={
        embedded
          ? 'w-full shrink-0 border-t-2 border-[#DBEAFE] pt-2 sm:pt-3'
          : 'w-full rounded-2xl border-2 border-[#BFDBFE] bg-white px-4 py-3.5 shadow-[0_4px_0_#DBEAFE]'
      }
    >
      <div className="mb-1.5 sm:mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[11px] sm:text-xs text-[#3B5978]">
          <span className="font-display font-bold text-[#0B2545]">A1Z26 Key</span>
          <span aria-hidden="true">·</span>
          <span>Click a tile or press key</span>
        </div>
        {showLandmarks && (
          <div className="hidden text-[11px] font-medium text-[#0284C7] sm:block">
            Sky rings mark anchors (A, E, J, M, O, T, Z)
          </div>
        )}
      </div>

      <div className="grid grid-cols-9 gap-1 sm:grid-cols-13 sm:gap-1.5">
        {ALPHABET.map((letter, idx) => {
          const num = idx + 1;
          const isHighlighted = highlightEnabled && activeLetter === letter;
          const isLandmark = showLandmarks && LANDMARK_LETTERS.has(letter);
          const stats = letterStats[letter];
          const errorRate =
            stats && stats.attempts >= 2 ? stats.mistakes / stats.attempts : 0;
          const needsPractice = errorRate >= 0.35;

          return (
            <button
              key={letter}
              type="button"
              onClick={(e) => {
                if (e.detail > 0) e.currentTarget.blur();
                onSelectLetter?.(letter);
              }}
              aria-label={`Letter ${letter} equals ${num}${isHighlighted ? ', current target' : ''}`}
              className={`group relative flex min-h-[30px] sm:min-h-[38px] flex-col items-center justify-center rounded-xl border-2 px-0.5 py-0.5 sm:py-1 text-center transition-all active:translate-y-[1px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] ${
                isHighlighted
                  ? 'border-[#1D4ED8] bg-[#2563EB] text-white shadow-[0_2px_0_#1E40AF]'
                  : needsPractice
                    ? 'border-[#F59E0B] bg-[#FFFBEB] text-[#0B2545] shadow-[0_2px_0_#FDE68A] hover:border-[#D97706]'
                    : isLandmark
                      ? 'border-[#38BDF8] bg-[#E0F2FE] text-[#0B2545] shadow-[0_2px_0_#BAE6FD] hover:border-[#0284C7]'
                      : 'border-[#DBEAFE] bg-[#F4F9FF] text-[#0B2545] shadow-[0_2px_0_#DBEAFE] hover:border-[#60A5FA] hover:bg-white'
              }`}
            >
              <span
                className={`font-mono text-[10px] sm:text-[11px] font-bold tabular-nums leading-none ${
                  isHighlighted
                    ? 'text-[#DBEAFE]'
                    : isLandmark
                      ? 'text-[#0284C7]'
                      : 'text-[#3B5978]'
                }`}
              >
                {num}
              </span>
              <span className="mt-0.5 font-display text-xs sm:text-sm font-extrabold leading-none">
                {letter}
              </span>
              {needsPractice && !isHighlighted && (
                <span
                  aria-label="Needs practice"
                  className="mt-0.5 hidden sm:inline text-[9px] font-semibold leading-none text-[#B45309]"
                >
                  miss
                </span>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}
