import { Loader2, Mic, MicOff, Square } from 'lucide-react';

interface TranslationDockProps {
  isListening: boolean;
  isConnecting: boolean;
  isTranslatorSpeaking: boolean;
  micMuted?: boolean;
  statusLabel: string;
  onToggle: () => void;
  onToggleMicMute?: () => void;
}

export function TranslationDock({
  isListening,
  isConnecting,
  isTranslatorSpeaking,
  micMuted = false,
  statusLabel,
  onToggle,
  onToggleMicMute,
}: TranslationDockProps) {
  return (
    <footer className="pointer-events-none absolute bottom-4 [@media(min-height:560px)]:bottom-7 left-1/2 z-10 -translate-x-1/2 flex items-center gap-2.5">
      <button
        type="button"
        onClick={onToggle}
        disabled={isConnecting}
        aria-label={isListening ? 'Detener traducción' : 'Iniciar traducción'}
        aria-pressed={isListening}
        className={`group pointer-events-auto relative inline-flex rounded-full p-[1.5px] transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-[#070a12] whitespace-nowrap shrink-0 cursor-pointer active:scale-[0.975] disabled:opacity-65 disabled:cursor-wait ${
          isListening
            ? 'bg-[linear-gradient(115deg,rgba(56,189,248,0.82)_0%,rgba(224,242,254,0.58)_48%,rgba(14,165,233,0.82)_100%)] shadow-[0_22px_55px_-12px_rgba(14,165,233,0.42),0_12px_28px_-10px_rgba(0,0,0,0.9)]'
            : 'bg-[linear-gradient(115deg,rgba(251,191,36,0.48)_0%,rgba(255,255,255,0.30)_48%,rgba(56,189,248,0.52)_100%)] shadow-[0_22px_55px_-12px_rgba(0,0,0,0.95)] hover:-translate-y-0.5 hover:bg-[linear-gradient(115deg,rgba(251,191,36,0.68)_0%,rgba(255,255,255,0.48)_48%,rgba(56,189,248,0.72)_100%)]'
        }`}
      >
        <span
          className={`relative flex items-center gap-3.5 overflow-hidden rounded-full pl-2 ${
            isListening ? 'pr-4' : 'pr-6'
          } py-2 min-h-[50px] [@media(min-height:560px)]:min-h-[54px] backdrop-blur-2xl transition-colors duration-300 ${
            isListening
              ? 'bg-[#071525]/92 shadow-[inset_0_1px_0_rgba(186,230,253,0.28)] group-hover:bg-[#091b2f]/95'
              : 'bg-[#070b15]/92 shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] group-hover:bg-[#0a101f]/95'
          }`}
        >
          {/* Precision top specular glass highlight */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-7 top-0 h-px bg-gradient-to-r from-transparent via-white/40 to-transparent"
          />

          {/* Spatial Voice Orb */}
          <span
            aria-hidden="true"
            className={`relative flex h-9 w-9 items-center justify-center rounded-full transition-all duration-300 ${
              isListening
                ? micMuted
                  ? 'bg-amber-500/20 text-amber-200 shadow-[inset_0_1px_1px_rgba(255,255,255,0.3)]'
                  : 'bg-[radial-gradient(circle_at_30%_25%,rgba(224,242,254,0.45),rgba(56,189,248,0.32)_55%,rgba(2,132,199,0.25)_100%)] text-sky-50 shadow-[inset_0_1px_1px_rgba(255,255,255,0.45)]'
                : 'bg-[radial-gradient(circle_at_30%_25%,rgba(255,255,255,0.28),rgba(251,191,36,0.20)_48%,rgba(56,189,248,0.22)_100%)] text-white shadow-[inset_0_1px_1px_rgba(255,255,255,0.38)] group-hover:scale-105'
            }`}
          >
            {isConnecting ? (
              <Loader2 className="h-4 w-4 animate-spin text-sky-200" />
            ) : isListening ? (
              micMuted ? (
                <MicOff className="h-4 w-4" />
              ) : (
                <span className="flex h-4 items-center gap-[3px]">
                  <span
                    className="kui-voice-bar w-[2.5px] h-2.5 rounded-full bg-sky-100"
                    style={{ animationDelay: '0ms', animationDuration: isTranslatorSpeaking ? '0.65s' : '1.15s' }}
                  />
                  <span
                    className="kui-voice-bar w-[2.5px] h-4 rounded-full bg-white"
                    style={{ animationDelay: '160ms', animationDuration: isTranslatorSpeaking ? '0.58s' : '1.05s' }}
                  />
                  <span
                    className="kui-voice-bar w-[2.5px] h-3 rounded-full bg-sky-100"
                    style={{ animationDelay: '320ms', animationDuration: isTranslatorSpeaking ? '0.72s' : '1.2s' }}
                  />
                  <span
                    className="kui-voice-bar w-[2.5px] h-2 rounded-full bg-sky-200"
                    style={{ animationDelay: '120ms', animationDuration: isTranslatorSpeaking ? '0.68s' : '1.1s' }}
                  />
                </span>
              )
            ) : (
              <Mic className="h-[17px] w-[17px] stroke-[2]" />
            )}
          </span>

          {/* Crisp Display Action Label */}
          <span className="font-display text-[15px] font-medium tracking-[-0.015em] text-white">
            {statusLabel}
          </span>

          {/* Subtle Stop Affordance When Session Is Live */}
          {isListening && (
            <span
              aria-hidden="true"
              className="ml-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-white/[0.08] text-sky-200/80 transition-colors group-hover:bg-white/[0.16] group-hover:text-white"
            >
              <Square className="h-2.5 w-2.5 fill-current" />
            </span>
          )}
        </span>
      </button>

      {isListening && onToggleMicMute && (
        <button
          type="button"
          onClick={onToggleMicMute}
          aria-pressed={micMuted}
          aria-label={micMuted ? 'Reactivar micrófono' : 'Silenciar micrófono'}
          title={micMuted ? 'Reactivar micrófono' : 'Silenciar micrófono'}
          className={`pointer-events-auto inline-flex h-[50px] w-[50px] [@media(min-height:560px)]:h-[54px] [@media(min-height:560px)]:w-[54px] shrink-0 items-center justify-center rounded-full border backdrop-blur-2xl transition-all duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 ${
            micMuted
              ? 'border-amber-300/45 bg-amber-500/20 text-amber-200 shadow-[0_14px_34px_-10px_rgba(245,158,11,0.4)] hover:bg-amber-500/30'
              : 'border-white/[0.14] bg-[#070b15]/88 text-slate-200 shadow-[0_14px_34px_-10px_rgba(0,0,0,0.9)] hover:border-white/[0.26] hover:text-white'
          }`}
        >
          {micMuted ? (
            <MicOff className="h-[18px] w-[18px]" aria-hidden="true" />
          ) : (
            <Mic className="h-[18px] w-[18px]" aria-hidden="true" />
          )}
        </button>
      )}
    </footer>
  );
}
