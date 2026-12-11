import { useState } from 'react';
import { ArrowRight, Check, Copy, History, Trash2 } from 'lucide-react';
import type { SpokenLanguage } from '../utils/languageDetect';
import type { TranscriptHistoryItem } from '../utils/sessionStorage';

interface LiveTranscriptCardProps {
  heardText: string;
  translatedText: string;
  sourceLang: SpokenLanguage | null;
  targetLang: SpokenLanguage | null;
  isTranslatorSpeaking: boolean;
  history?: TranscriptHistoryItem[];
  onClearHistory?: () => void;
}

export function LiveTranscriptCard({
  heardText,
  translatedText,
  sourceLang,
  targetLang,
  isTranslatorSpeaking,
  history = [],
  onClearHistory,
}: LiveTranscriptCardProps) {
  const [copied, setCopied] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  if (!heardText && !translatedText && (!showHistory || history.length === 0)) {
    return null;
  }

  const sourceLabel =
    sourceLang === 'en'
      ? 'English'
      : sourceLang === 'es'
        ? 'Español'
        : 'Detección automática';

  const targetLabel =
    targetLang === 'en'
      ? 'English'
      : targetLang === 'es'
        ? 'Español'
        : 'Traducción';

  const isEsToEn = targetLang !== 'es';

  const prismBezel = isEsToEn
    ? 'bg-[linear-gradient(112deg,rgba(251,191,36,0.48)_0%,rgba(255,255,255,0.28)_48%,rgba(56,189,248,0.56)_100%)]'
    : 'bg-[linear-gradient(112deg,rgba(56,189,248,0.56)_0%,rgba(255,255,255,0.28)_48%,rgba(251,191,36,0.48)_100%)]';

  const bridgeBeam = isEsToEn
    ? 'bg-gradient-to-r from-amber-300/75 via-white/60 to-sky-300/80'
    : 'bg-gradient-to-r from-sky-300/80 via-white/60 to-amber-300/75';

  const hairlineDivider = isEsToEn
    ? 'bg-gradient-to-r from-amber-300/20 via-white/[0.12] to-sky-300/25'
    : 'bg-gradient-to-r from-sky-300/25 via-white/[0.12] to-amber-300/20';

  const handleCopyCurrent = async () => {
    const textToCopy = translatedText || heardText;
    if (!textToCopy) return;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failures inside restricted iframes
    }
  };

  return (
    <section
      aria-live="polite"
      aria-label="Traducción en vivo"
      data-testid="live-transcript-card"
      className={`pointer-events-none absolute z-10 [@media(min-height:560px)]:bottom-[134px] [@media(min-height:560px)]:left-1/2 [@media(min-height:560px)]:-translate-x-1/2 [@media(min-height:560px)]:w-[min(540px,calc(100vw-1.5rem))] [@media(min-height:560px)_and_(min-width:640px)]:bottom-[90px] [@media(max-height:559px)_and_(max-width:639px)]:bottom-[128px] [@media(max-height:559px)_and_(max-width:639px)]:left-1/2 [@media(max-height:559px)_and_(max-width:639px)]:-translate-x-1/2 [@media(max-height:559px)_and_(max-width:639px)]:w-[min(500px,calc(100vw-1.5rem))] [@media(max-height:559px)_and_(min-width:640px)]:top-3 [@media(max-height:559px)_and_(min-width:640px)]:right-[64px] [@media(max-height:559px)_and_(min-width:640px)]:w-[min(282px,31vw)] rounded-[22px] p-[1.25px] shadow-[0_26px_70px_-14px_rgba(0,0,0,0.92)] ${prismBezel}`}
    >
      <div className="relative overflow-hidden rounded-[20.75px] bg-[#050912]/72 px-3.5 py-2 sm:px-5 sm:py-2.5 [@media(max-height:559px)_and_(min-width:640px)]:px-3.5 backdrop-blur-3xl shadow-[inset_0_1px_0_rgba(255,255,255,0.24)]">
        {/* Signature top specular glass gleam */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-white/45 to-transparent"
        />

        {/* Dual-pole subtle atmospheric corner refraction */}
        <div
          aria-hidden="true"
          className={
            isEsToEn
              ? 'pointer-events-none absolute inset-0 bg-[radial-gradient(65%_90%_at_0%_0%,rgba(251,191,36,0.07),transparent_60%),radial-gradient(65%_90%_at_100%_0%,rgba(56,189,248,0.09),transparent_60%)]'
              : 'pointer-events-none absolute inset-0 bg-[radial-gradient(65%_90%_at_0%_0%,rgba(56,189,248,0.09),transparent_60%),radial-gradient(65%_90%_at_100%_0%,rgba(251,191,36,0.07),transparent_60%)]'
          }
        />

        {/* Compact Futuristic Direction Rail */}
        <div className="relative flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 sm:gap-2 text-[11px] font-medium tracking-[0.04em] min-w-0">
            <span
              className={`truncate ${
                sourceLang === 'es'
                  ? 'text-amber-300'
                  : sourceLang === 'en'
                    ? 'text-sky-300'
                    : 'text-slate-300'
              }`}
            >
              {sourceLabel}
            </span>

            <span aria-hidden="true" className="flex items-center gap-1 shrink-0">
              <span className={`h-[1.5px] w-3 sm:w-4 rounded-full ${bridgeBeam}`} />
              <ArrowRight className="h-3 w-3 text-slate-300/80" />
            </span>

            <span
              className={`truncate ${
                targetLang === 'en'
                  ? 'text-sky-300'
                  : targetLang === 'es'
                    ? 'text-amber-300'
                    : 'text-slate-100'
              }`}
            >
              {targetLabel}
            </span>
          </div>

          <div className="flex items-center gap-1.5 text-[10.5px] font-medium tracking-[0.04em] text-slate-300/75 whitespace-nowrap shrink-0">
            {isTranslatorSpeaking && (
              <span aria-hidden="true" className="flex h-3 items-center gap-[2px]">
                <span
                  className="kui-voice-bar w-[2px] h-2 rounded-full bg-sky-300"
                  style={{ animationDelay: '0ms', animationDuration: '0.68s' }}
                />
                <span
                  className="kui-voice-bar w-[2px] h-3 rounded-full bg-white"
                  style={{ animationDelay: '150ms', animationDuration: '0.58s' }}
                />
                <span
                  className="kui-voice-bar w-[2px] h-1.5 rounded-full bg-sky-200"
                  style={{ animationDelay: '280ms', animationDuration: '0.72s' }}
                />
              </span>
            )}
            <span className="[@media(max-height:559px)_and_(min-width:640px)]:hidden">
              {isTranslatorSpeaking ? 'Voz en vivo' : 'Escuchando'}
            </span>

            {(translatedText || heardText) && (
              <button
                type="button"
                onClick={handleCopyCurrent}
                aria-label="Copiar traducción actual"
                title="Copiar traducción actual"
                className="pointer-events-auto ml-0.5 inline-flex h-5 w-5 items-center justify-center rounded-md text-slate-300/70 hover:bg-white/[0.1] hover:text-white cursor-pointer transition-colors"
              >
                {copied ? (
                  <Check className="h-3 w-3 text-sky-300" aria-hidden="true" />
                ) : (
                  <Copy className="h-3 w-3" aria-hidden="true" />
                )}
              </button>
            )}

            {history.length > 0 && (
              <button
                type="button"
                onClick={() => setShowHistory((prev) => !prev)}
                aria-expanded={showHistory}
                aria-label="Historial de traducciones"
                title="Ver historial reciente"
                className={`pointer-events-auto inline-flex h-5 items-center gap-0.5 rounded-md px-1 text-[10px] cursor-pointer transition-colors ${
                  showHistory
                    ? 'bg-sky-400/20 text-sky-200'
                    : 'text-slate-300/70 hover:bg-white/[0.1] hover:text-white'
                }`}
              >
                <History className="h-3 w-3" aria-hidden="true" />
                <span className="tabular-nums">{history.length}</span>
              </button>
            )}
          </div>
        </div>

        {/* Hairline prism divider */}
        <div aria-hidden="true" className={`relative my-2 h-px w-full ${hairlineDivider}`} />

        {showHistory && history.length > 0 ? (
          <div className="pointer-events-auto relative space-y-1.5">
            <div className="flex items-center justify-between text-[10.5px] text-slate-400">
              <span>Últimas traducciones ({history.length})</span>
              {onClearHistory && (
                <button
                  type="button"
                  onClick={() => {
                    onClearHistory();
                    setShowHistory(false);
                  }}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-slate-400 hover:bg-white/[0.08] hover:text-rose-200 cursor-pointer"
                >
                  <Trash2 className="h-2.5 w-2.5" aria-hidden="true" />
                  <span>Limpiar</span>
                </button>
              )}
            </div>
            <div className="max-h-[110px] space-y-1.5 overflow-y-auto pr-1 text-left">
              {[...history].reverse().map((entry) => (
                <div
                  key={entry.id}
                  className="border-b border-white/[0.07] pb-1 last:border-b-0 last:pb-0"
                >
                  {entry.heardText && (
                    <p className="text-[10.5px] text-slate-400 truncate">
                      <span className="tabular-nums mr-1.5 opacity-75">{entry.timestamp}</span>
                      {entry.heardText}
                    </p>
                  )}
                  {entry.translatedText && (
                    <p className="text-[12px] font-medium text-slate-100 leading-snug">
                      {entry.translatedText}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="relative text-left">
            {heardText && (
              <p
                className={
                  translatedText
                    ? 'text-[11px] sm:text-[11.5px] leading-snug text-slate-300/70 truncate'
                    : 'font-display text-[13px] sm:text-[14.5px] font-medium leading-snug text-slate-100 [text-wrap:pretty] line-clamp-3'
                }
              >
                {heardText}
              </p>
            )}
            {translatedText && (
              <p
                className={`font-display text-[13.5px] sm:text-[15.5px] font-medium leading-[1.34] tracking-[-0.015em] bg-gradient-to-b from-white via-white to-slate-200/95 bg-clip-text text-transparent [text-wrap:pretty] line-clamp-4 ${
                  heardText ? 'mt-1' : ''
                }`}
              >
                {translatedText}
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
