import { useEffect } from 'react';
import { Lock, ShieldCheck, Sparkles, X } from 'lucide-react';

interface PrivacyConsentDialogProps {
  open: boolean;
  onAccept: (options?: { ephemeral?: boolean }) => void;
  onCancel: () => void;
}

export function PrivacyConsentDialog({
  open,
  onAccept,
  onCancel,
}: PrivacyConsentDialogProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/65 px-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="kui-consent-title"
      data-testid="privacy-consent-dialog"
    >
      <div className="relative w-[min(440px,100%)] rounded-[24px] p-[1.25px] bg-[linear-gradient(125deg,rgba(251,191,36,0.52)_0%,rgba(255,255,255,0.28)_48%,rgba(56,189,248,0.58)_100%)] shadow-[0_28px_80px_-12px_rgba(0,0,0,0.95)]">
        <div className="relative overflow-hidden rounded-[22.75px] bg-[#060a14]/94 p-5 sm:p-6 backdrop-blur-3xl shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-white/45 to-transparent"
          />

          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky-300/30 bg-sky-400/15 text-sky-200">
                <ShieldCheck className="h-4.5 w-4.5" aria-hidden="true" />
              </div>
              <div>
                <h2
                  id="kui-consent-title"
                  className="font-display text-base sm:text-[17px] font-semibold text-white leading-tight"
                >
                  Privacidad en tiempo real
                </h2>
                <p className="text-[11.5px] text-slate-400">
                  Control transparente antes de activar micrófono o cámara
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onCancel}
              aria-label="Cancelar inicio"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-white/[0.08] hover:text-white cursor-pointer transition-colors"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="mt-4 space-y-2.5 text-[12.5px] leading-relaxed text-slate-300">
            <div className="flex items-start gap-2.5 rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2.5">
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />
              <p>
                Tu audio de voz, fotogramas de cámara y texto se transmiten cifrados en tiempo real a{' '}
                <span className="text-slate-100 font-medium">Google Gemini</span> únicamente para
                interpretar; <span className="text-slate-100 font-medium">no se archivan grabaciones en servidor</span>.
              </p>
            </div>

            <div className="flex items-start gap-2.5 rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2.5">
              <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden="true" />
              <p>
                Las actas e historial locales usan <span className="text-slate-100 font-medium">cifrado AES-GCM</span> y
                borrado automático (24 h), o puedes iniciar en modo efímero sin guardar nada.
              </p>
            </div>
          </div>

          <div className="mt-5 flex flex-col gap-2">
            <button
              type="button"
              onClick={() => onAccept({ ephemeral: false })}
              data-testid="consent-accept-encrypted"
              className="w-full rounded-xl border border-sky-300/45 bg-gradient-to-r from-sky-400/25 via-sky-300/20 to-amber-300/20 px-4 py-2.5 text-[13px] font-semibold text-white shadow-[0_10px_28px_-10px_rgba(56,189,248,0.45)] hover:brightness-110 cursor-pointer transition-all"
            >
              Aceptar y comenzar (Cifrado 24 h)
            </button>

            <button
              type="button"
              onClick={() => onAccept({ ephemeral: true })}
              data-testid="consent-accept-ephemeral"
              className="w-full rounded-xl border border-white/[0.12] bg-white/[0.04] px-4 py-2 text-[12.5px] font-medium text-slate-200 hover:bg-white/[0.08] hover:text-white cursor-pointer transition-colors"
            >
              Comenzar en Modo Efímero (sin guardar datos)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
