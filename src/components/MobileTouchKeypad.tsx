import { Delete } from 'lucide-react';

const KEY_ROWS = [
  ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
  ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
  ['Z', 'X', 'C', 'V', 'B', 'N', 'M'],
] as const;

interface MobileTouchKeypadProps {
  onKeyPress: (key: string) => void;
}

export function MobileTouchKeypad({ onKeyPress }: MobileTouchKeypadProps) {
  return (
    <div
      aria-label="Touch Keyboard"
      className="mt-3 flex flex-col gap-1.5 sm:hidden cipher-unselectable"
    >
      <div className="grid grid-cols-10 gap-1">
        {KEY_ROWS[0].map((key) => (
          <button
            key={key}
            type="button"
            onClick={(e) => {
              if (e.detail > 0) e.currentTarget.blur();
              onKeyPress(key);
            }}
            className="flex h-9 items-center justify-center rounded-xl border-2 border-[#BFDBFE] bg-[#F4F9FF] font-mono text-xs font-bold text-[#0B2545] shadow-[0_2px_0_#BFDBFE] active:translate-y-[1px] active:bg-[#DBEAFE] active:shadow-none"
          >
            {key}
          </button>
        ))}
      </div>

      <div className="mx-auto grid w-[92%] grid-cols-9 gap-1">
        {KEY_ROWS[1].map((key) => (
          <button
            key={key}
            type="button"
            onClick={(e) => {
              if (e.detail > 0) e.currentTarget.blur();
              onKeyPress(key);
            }}
            className="flex h-9 items-center justify-center rounded-xl border-2 border-[#BFDBFE] bg-[#F4F9FF] font-mono text-xs font-bold text-[#0B2545] shadow-[0_2px_0_#BFDBFE] active:translate-y-[1px] active:bg-[#DBEAFE] active:shadow-none"
          >
            {key}
          </button>
        ))}
      </div>

      <div className="flex items-center gap-1">
        <div className="grid flex-1 grid-cols-7 gap-1">
          {KEY_ROWS[2].map((key) => (
            <button
              key={key}
              type="button"
              onClick={(e) => {
                if (e.detail > 0) e.currentTarget.blur();
                onKeyPress(key);
              }}
              className="flex h-9 items-center justify-center rounded-xl border-2 border-[#BFDBFE] bg-[#F4F9FF] font-mono text-xs font-bold text-[#0B2545] shadow-[0_2px_0_#BFDBFE] active:translate-y-[1px] active:bg-[#DBEAFE] active:shadow-none"
            >
              {key}
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-label="Backspace"
          onClick={(e) => {
            if (e.detail > 0) e.currentTarget.blur();
            onKeyPress('Backspace');
          }}
          className="flex h-9 w-12 shrink-0 items-center justify-center rounded-xl border-2 border-[#93C5FD] bg-[#E0F2FE] text-[#0B2545] shadow-[0_2px_0_#93C5FD] active:translate-y-[1px] active:shadow-none"
        >
          <Delete className="h-4 w-4" />
        </button>
      </div>

      <button
        type="button"
        onClick={(e) => {
          if (e.detail > 0) e.currentTarget.blur();
          onKeyPress(' ');
        }}
        className="flex h-9 w-full items-center justify-center rounded-xl border-2 border-[#93C5FD] bg-[#E0F2FE] text-xs font-bold text-[#1E3A8A] shadow-[0_2px_0_#93C5FD] active:translate-y-[1px] active:shadow-none"
      >
        Space
      </button>
    </div>
  );
}
