import type { CipherWord } from '../utils/a1z26';

export interface SlotRejectionState {
  charIndex: number;
  letter: string;
  id: number;
  reason?: 'wrong_letter' | 'need_space';
}

const VOWELS = new Set(['A', 'E', 'I', 'O', 'U']);

interface CipherUnderlineBoardProps {
  parsedWords: CipherWord[];
  matchedCount: number;
  rejection?: SlotRejectionState | null;
  showActiveCursor?: boolean;
  showVowelCues?: boolean;
  nextIsSpace?: boolean;
  size?: 'compact' | 'medium' | 'large' | 'arena' | 'single';
  testId?: string;
  numberTestId?: string;
}

export function CipherUnderlineBoard({
  parsedWords,
  matchedCount,
  rejection = null,
  showActiveCursor = true,
  showVowelCues = false,
  nextIsSpace = false,
  size = 'compact',
  testId,
  numberTestId,
}: CipherUnderlineBoardProps) {
  const isSingle = size === 'single';
  const isArena = size === 'arena';
  const isLarge = size === 'large' || isArena;
  const isMedium = size === 'medium';

  const slotWidthClass = isSingle
    ? 'w-20 sm:w-24'
    : isArena
      ? 'w-8 sm:w-12 lg:w-14 xl:w-[58px]'
      : isLarge
        ? 'w-8 sm:w-11 lg:w-12'
        : isMedium
          ? 'w-6 sm:w-9 lg:w-11'
          : 'w-6 sm:w-9 lg:w-10';

  const letterBoxHeightClass = isSingle
    ? 'h-14 sm:h-16'
    : isArena
      ? 'h-9 sm:h-14 lg:h-15'
      : isLarge
        ? 'h-8 sm:h-11 lg:h-12'
        : isMedium
          ? 'h-7 sm:h-10 lg:h-11'
          : 'h-7 sm:h-9 lg:h-10';

  const letterFontClass = isSingle
    ? 'text-4xl sm:text-5xl'
    : isArena
      ? 'text-2xl sm:text-4xl lg:text-[44px]'
      : isLarge
        ? 'text-xl sm:text-3xl lg:text-4xl'
        : isMedium
          ? 'text-lg sm:text-2xl lg:text-3xl'
          : 'text-lg sm:text-2xl lg:text-[26px]';

  const numberFontClass = isSingle
    ? 'mt-2 text-2xl sm:text-3xl'
    : isArena
      ? 'mt-1.5 sm:mt-2 text-sm sm:text-xl lg:text-2xl'
      : isLarge
        ? 'mt-1.5 text-xs sm:text-base lg:text-lg'
        : isMedium
          ? 'mt-1 text-[11px] sm:text-sm lg:text-base'
          : 'mt-1 text-[11px] sm:text-sm lg:text-base';

  return (
    <div
      draggable={false}
      onCopy={(e) => e.preventDefault()}
      onCut={(e) => e.preventDefault()}
      onDragStart={(e) => e.preventDefault()}
      onContextMenu={(e) => e.preventDefault()}
      className={`cipher-unselectable rounded-2xl border-2 border-[#BFDBFE] bg-[#F4F9FF] shadow-[inset_0_2px_0_rgba(255,255,255,0.9)] ${
        isSingle
          ? 'px-6 py-4 sm:px-8 sm:py-5'
          : isArena
            ? 'px-3.5 py-5 sm:px-8 sm:py-10 lg:px-10 lg:py-12'
            : isLarge
              ? 'px-4 py-5 sm:px-7 sm:py-8'
              : isMedium
                ? 'px-3 py-3 sm:px-6 sm:py-6'
                : 'px-3 py-3 sm:px-5 sm:py-4'
      }`}
    >
      <div
        data-testid={testId}
        className={`cipher-unselectable flex flex-wrap items-start ${
          isSingle
            ? 'justify-center'
            : isArena
              ? 'justify-center gap-x-6 sm:gap-x-10 lg:gap-x-11 gap-y-4 sm:gap-y-6 lg:gap-y-8'
              : isLarge
                ? 'justify-center gap-x-6 sm:gap-x-9 gap-y-4 sm:gap-y-5'
                : 'justify-center gap-x-5 sm:gap-x-7 gap-y-3 sm:gap-y-4'
        }`}
      >
        {parsedWords.map((word, wIdx) => {
          const prevWordLastCharIndex =
            wIdx > 0 ? parsedWords[wIdx - 1].letters[parsedWords[wIdx - 1].letters.length - 1]?.charIndex ?? -1 : -1;
          const spaceCharIndex = prevWordLastCharIndex + 1;
          const isSpaceNextHere = wIdx > 0 && nextIsSpace && matchedCount === spaceCharIndex;
          const isSpaceErrorHere =
            isSpaceNextHere && rejection?.reason === 'need_space';

          return (
            <div key={wIdx} className="flex items-start">
              {wIdx > 0 && (
                <div
                  aria-hidden="true"
                  className={`flex flex-col items-center justify-end ${
                    isLarge ? 'w-4 sm:w-6' : 'w-3 sm:w-5'
                  }`}
                >
                  <div className={`${letterBoxHeightClass} flex items-end justify-center pb-1`}>
                    {(isSpaceNextHere && showActiveCursor) || isSpaceErrorHere ? (
                      <span
                        className={`text-[10px] sm:text-xs font-mono font-bold ${
                          isSpaceErrorHere ? 'text-[#DC2626]' : 'text-[#2563EB]'
                        }`}
                      >
                        ⎵
                      </span>
                    ) : null}
                  </div>
                  {(isSpaceNextHere && showActiveCursor) || isSpaceErrorHere ? (
                    <div
                      className={`h-[3px] w-3/4 rounded-full ${
                        isSpaceErrorHere ? 'bg-[#EF4444]' : 'bg-[#38BDF8]'
                      }`}
                    />
                  ) : null}
                </div>
              )}

              <div className={`flex flex-wrap items-start ${isArena ? 'gap-1 sm:gap-2 lg:gap-2.5' : isLarge ? 'gap-1.5 sm:gap-2.5' : 'gap-1 sm:gap-2'}`}>
                {word.letters.map((tok) => {
                  const isMatched = tok.charIndex < matchedCount;
                  const isRejectedHere = rejection !== null && rejection.charIndex === tok.charIndex;
                  const isCurrentTarget =
                    showActiveCursor && !nextIsSpace && tok.charIndex === matchedCount;

                  return (
                    <div
                      key={tok.charIndex}
                      data-slot-index={tok.charIndex}
                      className={`flex flex-col items-center ${slotWidthClass} ${
                        isRejectedHere ? 'animate-underline-reject' : ''
                      }`}
                    >
                      {/* Letter landing area directly above the underline */}
                      <div
                        className={`relative flex w-full items-end justify-center pb-1 ${letterBoxHeightClass}`}
                      >
                        {isMatched ? (
                          <span
                            key={`matched-${tok.charIndex}-${tok.letter}`}
                            className={`animate-cipher-fall font-display font-extrabold leading-none text-[#059669] ${letterFontClass}`}
                          >
                            {tok.letter}
                          </span>
                        ) : isRejectedHere ? (
                          <span
                            key={`reject-${rejection.id}`}
                            className={`animate-cipher-reject font-display font-extrabold leading-none text-[#DC2626] ${letterFontClass}`}
                          >
                            {rejection.letter}
                          </span>
                        ) : showVowelCues && VOWELS.has(tok.letter) ? (
                          <span
                            aria-hidden="true"
                            title="Vowel slot"
                            className="mb-1.5 h-2 w-2 rounded-full bg-[#0EA5E9]"
                          />
                        ) : null}
                      </div>

                      {/* The Underline */}
                      <div
                        className={`w-full rounded-full transition-colors duration-150 ${
                          isSingle || isArena ? 'h-1 lg:h-[5px]' : 'h-[3px] sm:h-[3.5px]'
                        } ${
                          isRejectedHere
                            ? 'bg-[#EF4444]'
                            : isMatched
                              ? 'bg-[#10B981]'
                              : isCurrentTarget
                                ? 'bg-[#2563EB]'
                                : 'bg-[#93C5FD]'
                        }`}
                      />

                      {/* Number below the underline */}
                      <span
                        data-testid={numberTestId}
                        className={`font-mono font-bold tabular-nums leading-none transition-colors ${numberFontClass} ${
                          isRejectedHere
                            ? 'text-[#DC2626]'
                            : isMatched
                              ? 'text-[#059669]'
                              : isCurrentTarget
                                ? 'text-[#1D4ED8]'
                                : 'text-[#1E3A5F]'
                        }`}
                      >
                        {tok.num}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
