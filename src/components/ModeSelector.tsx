import { AudioLines, Camera, ClipboardList, Layers } from 'lucide-react';
import {
  INTERPRETER_MODES,
  type InterpreterMode,
} from '../utils/interpreterModes';

interface ModeSelectorProps {
  mode: InterpreterMode;
  onChangeMode: (next: InterpreterMode) => void;
}

function ModeIcon({ id, active }: { id: InterpreterMode; active: boolean }) {
  const cls = `h-3.5 w-3.5 shrink-0 transition-colors duration-200 ${
    active ? 'text-sky-200' : 'text-slate-400 group-hover:text-slate-200'
  }`;
  switch (id) {
    case 'vision':
      return <Camera className={cls} aria-hidden="true" />;
    case 'meeting':
      return <ClipboardList className={cls} aria-hidden="true" />;
    case 'all':
      return <Layers className={cls} aria-hidden="true" />;
    case 'voice':
    default:
      return <AudioLines className={cls} aria-hidden="true" />;
  }
}

export function ModeSelector({ mode, onChangeMode }: ModeSelectorProps) {
  return (
    <nav
      aria-label="Modo de interpretación"
      className="pointer-events-auto absolute z-20 [@media(min-height:560px)]:top-[64px] [@media(min-height:560px)]:left-1/2 [@media(min-height:560px)]:-translate-x-1/2 [@media(max-height:559px)_and_(min-width:640px)]:top-[46px] [@media(max-height:559px)_and_(min-width:640px)]:left-3 [@media(max-height:559px)_and_(max-width:639px)]:top-[52px] [@media(max-height:559px)_and_(max-width:639px)]:left-1/2 [@media(max-height:559px)_and_(max-width:639px)]:-translate-x-1/2 max-w-[calc(100vw-1.5rem)]"
    >
      <div className="relative rounded-full p-[1.25px] bg-[linear-gradient(112deg,rgba(251,191,36,0.42)_0%,rgba(255,255,255,0.26)_50%,rgba(56,189,248,0.46)_100%)] shadow-[0_18px_45px_-12px_rgba(0,0,0,0.92)]">
        <div
          role="radiogroup"
          aria-label="Modo de interpretación"
          className="relative flex items-center gap-0.5 sm:gap-1 overflow-hidden rounded-full bg-[#050912]/80 p-1 backdrop-blur-2xl shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]"
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-white/40 to-transparent"
          />

          {INTERPRETER_MODES.map((item) => {
            const active = mode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={active}
                title={item.shortDesc}
                onClick={() => onChangeMode(item.id)}
                className={`group relative flex items-center gap-1.5 rounded-full px-2.5 sm:px-3.5 py-1.5 min-h-[34px] text-[12px] sm:text-[12.5px] font-medium tracking-[-0.01em] whitespace-nowrap shrink-0 cursor-pointer transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 ${
                  active
                    ? 'bg-[linear-gradient(135deg,rgba(251,191,36,0.18)_0%,rgba(255,255,255,0.14)_48%,rgba(56,189,248,0.24)_100%)] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.34),0_4px_14px_-4px_rgba(56,189,248,0.35)]'
                    : 'text-slate-300/80 hover:text-white hover:bg-white/[0.05]'
                }`}
              >
                <ModeIcon id={item.id} active={active} />
                <span className="font-display">{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </nav>
  );
}
