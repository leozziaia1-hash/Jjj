import { useEffect, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Download,
  FileJson,
  FileText,
  Lock,
  Send,
  Shield,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BargeInSensitivity,
  PrivacySettings,
  RetentionOption,
} from '../utils/privacyPolicy';
import type { SessionUsageStats } from '../hooks/useLiveTranslator';

interface PrivacyTrustModalProps {
  open: boolean;
  onClose: () => void;
  privacySettings: PrivacySettings;
  onUpdatePrivacy: (patch: Partial<PrivacySettings>) => void;
  encryptionActive: boolean;
  onPurgeAllData: () => Promise<void>;
  onExport: (format: 'markdown' | 'json') => void;
  sessionUsage: SessionUsageStats;
  keyPointsCount: number;
  historyCount: number;
  onTranslateQuickText?: (text: string) => Promise<boolean>;
}

const RETENTION_OPTIONS: { id: RetentionOption; label: string }[] = [
  { id: '1h', label: '1 hora' },
  { id: '24h', label: '24 horas' },
  { id: '7d', label: '7 días' },
];

const BARGE_IN_OPTIONS: { id: BargeInSensitivity; label: string }[] = [
  { id: 'high', label: 'Alta (voz suave)' },
  { id: 'medium', label: 'Media' },
  { id: 'low', label: 'Baja (ruido)' },
];

function formatDurationMMSS(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

interface ToggleRowProps {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onToggle: () => void;
}

function ToggleRow({
  id,
  label,
  description,
  checked,
  disabled = false,
  onToggle,
}: ToggleRowProps) {
  return (
    <div
      className={`flex items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2.5 ${
        disabled ? 'opacity-50' : ''
      }`}
    >
      <div className="min-w-0">
        <label htmlFor={id} className="block text-[12.5px] font-medium text-slate-100 cursor-pointer">
          {label}
        </label>
        <p className="mt-0.5 text-[11px] leading-snug text-slate-400">{description}</p>
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={onToggle}
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/75 disabled:cursor-not-allowed ${
          checked
            ? 'border-sky-300/60 bg-sky-400/35'
            : 'border-white/[0.14] bg-white/[0.08]'
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform ${
            checked ? 'translate-x-4.5' : 'translate-x-0.5'
          }`}
        />
      </button>
    </div>
  );
}

export function PrivacyTrustModal({
  open,
  onClose,
  privacySettings,
  onUpdatePrivacy,
  encryptionActive,
  onPurgeAllData,
  onExport,
  sessionUsage,
  keyPointsCount,
  historyCount,
  onTranslateQuickText,
}: PrivacyTrustModalProps) {
  const [activeTab, setActiveTab] = useState<'privacy' | 'export'>('privacy');
  const [confirmPurge, setConfirmPurge] = useState(false);
  const [purging, setPurging] = useState(false);
  const [quickText, setQuickText] = useState('');
  const [quickSending, setQuickSending] = useState(false);
  const [quickFeedback, setQuickFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setConfirmPurge(false);
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handlePurge = async () => {
    if (!confirmPurge) {
      setConfirmPurge(true);
      return;
    }
    setPurging(true);
    try {
      await onPurgeAllData();
      setConfirmPurge(false);
    } finally {
      setPurging(false);
    }
  };

  const handleQuickTranslate = async (e: FormEvent) => {
    e.preventDefault();
    if (!onTranslateQuickText || !quickText.trim() || quickSending) return;
    setQuickSending(true);
    setQuickFeedback(null);
    try {
      await onTranslateQuickText(quickText);
      setQuickText('');
      setQuickFeedback('Traducido y añadido al historial.');
      window.setTimeout(() => setQuickFeedback(null), 2500);
    } catch (err) {
      setQuickFeedback(err instanceof Error ? err.message : 'Error al traducir');
    } finally {
      setQuickSending(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/65 px-3 sm:px-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="kui-privacy-title"
      data-testid="privacy-trust-modal"
    >
      <div className="relative w-[min(490px,100%)] max-h-[88vh] rounded-[24px] p-[1.25px] bg-[linear-gradient(120deg,rgba(251,191,36,0.48)_0%,rgba(255,255,255,0.28)_50%,rgba(56,189,248,0.55)_100%)] shadow-[0_30px_85px_-12px_rgba(0,0,0,0.96)]">
        <div className="relative flex max-h-[calc(88vh-3px)] flex-col overflow-hidden rounded-[22.75px] bg-[#060a14]/94 p-4 sm:p-5 backdrop-blur-3xl shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-white/45 to-transparent"
          />

          {/* Modal Header */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-sky-300/30 bg-sky-400/15 text-sky-200">
                <Shield className="h-4 w-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h2
                  id="kui-privacy-title"
                  className="font-display text-[15px] sm:text-base font-semibold text-white truncate"
                >
                  Privacidad y Centro de Sesión
                </h2>
                <p className="text-[11px] text-slate-400 truncate">
                  {privacySettings.ephemeralMode
                    ? 'Modo Efímero · Cero almacenamiento local'
                    : encryptionActive
                      ? `Cifrado AES-GCM · Retención ${privacySettings.retention}`
                      : `Retención automática · ${privacySettings.retention}`}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setConfirmPurge(false);
                onClose();
              }}
              aria-label="Cerrar centro de privacidad"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-white/[0.08] hover:text-white cursor-pointer transition-colors"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {/* Segmented Tabs */}
          <div
            role="tablist"
            aria-label="Secciones de privacidad y exportación"
            className="mt-3.5 grid grid-cols-2 gap-1 rounded-xl border border-white/[0.08] bg-white/[0.03] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'privacy'}
              onClick={() => setActiveTab('privacy')}
              className={`rounded-lg py-1.5 text-[12px] font-medium cursor-pointer transition-colors ${
                activeTab === 'privacy'
                  ? 'bg-white/[0.14] text-white'
                  : 'text-slate-300/80 hover:text-white'
              }`}
            >
              Privacidad y Datos
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'export'}
              onClick={() => setActiveTab('export')}
              className={`rounded-lg py-1.5 text-[12px] font-medium cursor-pointer transition-colors ${
                activeTab === 'export'
                  ? 'bg-white/[0.14] text-white'
                  : 'text-slate-300/80 hover:text-white'
              }`}
            >
              Exportar y Sesión
            </button>
          </div>

          {/* Scrollable Body */}
          <div className="mt-3.5 flex-1 overflow-y-auto pr-0.5 space-y-3">
            {activeTab === 'privacy' ? (
              <>
                <div className="flex items-center gap-2.5 rounded-xl border border-emerald-400/20 bg-emerald-500/[0.08] px-3 py-2 text-[11.5px] text-emerald-100">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
                  <span>
                    Procesamiento en tiempo real con Google Gemini: tu voz y cámara se transmiten cifradas para interpretar y nunca se guardan en nuestros servidores.
                  </span>
                </div>

                <div className="space-y-2">
                  <ToggleRow
                    id="privacy-ephemeral"
                    label="Modo Efímero (cero guardado local)"
                    description="No almacena actas, contexto ni historial en este navegador."
                    checked={privacySettings.ephemeralMode}
                    onToggle={() =>
                      onUpdatePrivacy({ ephemeralMode: !privacySettings.ephemeralMode })
                    }
                  />

                  <ToggleRow
                    id="privacy-encrypt"
                    label="Cifrado local AES-GCM (256-bit)"
                    description="Cifra los datos guardados con una clave no exportable del navegador."
                    checked={privacySettings.encryptAtRest && !privacySettings.ephemeralMode}
                    disabled={privacySettings.ephemeralMode}
                    onToggle={() =>
                      onUpdatePrivacy({ encryptAtRest: !privacySettings.encryptAtRest })
                    }
                  />

                  <ToggleRow
                    id="privacy-redact"
                    label="Enmascarar datos sensibles (PII)"
                    description="Oculta emails, teléfonos, IBAN y tarjetas en actas y exportaciones."
                    checked={privacySettings.redactSensitiveData}
                    onToggle={() =>
                      onUpdatePrivacy({
                        redactSensitiveData: !privacySettings.redactSensitiveData,
                      })
                    }
                  />

                  <ToggleRow
                    id="privacy-barge-in"
                    label="Voz interrumpible natural"
                    description="Permite hablar mientras Kui traduce para corregir o tomar la palabra."
                    checked={privacySettings.interruptibleVoice}
                    onToggle={() =>
                      onUpdatePrivacy({
                        interruptibleVoice: !privacySettings.interruptibleVoice,
                      })
                    }
                  />

                  {privacySettings.interruptibleVoice && (
                    <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2">
                      <span className="block text-[11px] font-medium text-slate-300 mb-1.5">
                        Sensibilidad de interrupción
                      </span>
                      <div className="grid grid-cols-3 gap-1 rounded-lg border border-white/[0.07] bg-white/[0.03] p-0.5">
                        {BARGE_IN_OPTIONS.map((opt) => {
                          const selected = privacySettings.bargeInSensitivity === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => onUpdatePrivacy({ bargeInSensitivity: opt.id })}
                              className={`rounded-md py-1 text-[10.5px] font-medium cursor-pointer transition-all ${
                                selected
                                  ? 'border border-sky-300/35 bg-sky-400/20 text-white'
                                  : 'border border-transparent text-slate-300/80 hover:text-white'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Retention Policy */}
                <div className={privacySettings.ephemeralMode ? 'opacity-50 pointer-events-none' : ''}>
                  <span className="block text-[11.5px] font-medium text-slate-300 mb-1.5">
                    Eliminación automática de datos locales
                  </span>
                  <div className="grid grid-cols-3 gap-1 rounded-xl border border-white/[0.08] bg-white/[0.03] p-1">
                    {RETENTION_OPTIONS.map((opt) => {
                      const selected = privacySettings.retention === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onUpdatePrivacy({ retention: opt.id })}
                          className={`rounded-lg py-1.5 text-[11.5px] font-medium cursor-pointer transition-all ${
                            selected
                              ? 'border border-sky-300/35 bg-sky-400/20 text-white'
                              : 'border border-transparent text-slate-300/80 hover:text-white'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Purge All Data */}
                <div className="pt-1">
                  {confirmPurge ? (
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-400/35 bg-rose-500/12 px-3 py-2">
                      <div className="flex items-center gap-2 text-[11.5px] text-rose-100">
                        <ShieldAlert className="h-4 w-4 shrink-0 text-rose-300" aria-hidden="true" />
                        <span>¿Borrar actas, historial y claves ahora?</span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setConfirmPurge(false)}
                          className="rounded-lg px-2 py-1 text-[11px] text-slate-300 hover:bg-white/[0.08] cursor-pointer"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          disabled={purging}
                          onClick={() => void handlePurge()}
                          data-testid="confirm-purge-all"
                          className="rounded-lg border border-rose-300/45 bg-rose-500/30 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-500/45 cursor-pointer"
                        >
                          {purging ? 'Borrando…' : 'Sí, borrar'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handlePurge()}
                      data-testid="purge-all-btn"
                      className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-400/25 bg-rose-500/[0.08] px-3 py-2 text-[12px] font-medium text-rose-200 hover:border-rose-400/45 hover:bg-rose-500/16 cursor-pointer transition-colors"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Eliminar todos mis datos locales</span>
                    </button>
                  )}
                </div>
              </>
            ) : (
              <>
                {/* Export Actions */}
                <div className="space-y-2">
                  <span className="block text-[11.5px] font-medium text-slate-300">
                    Exportar acta bilingüe y transcripción
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => onExport('markdown')}
                      data-testid="export-markdown-btn"
                      className="flex items-center justify-between gap-2 rounded-xl border border-sky-300/30 bg-sky-400/12 px-3 py-2.5 text-left hover:bg-sky-400/22 cursor-pointer transition-colors"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <FileText className="h-4 w-4 shrink-0 text-sky-300" aria-hidden="true" />
                        <div className="min-w-0">
                          <span className="block text-[12px] font-medium text-white">
                            Acta Markdown
                          </span>
                          <span className="block text-[10.5px] text-slate-300/80 truncate">
                            Formato .md listo para notas
                          </span>
                        </div>
                      </div>
                      <Download className="h-3.5 w-3.5 shrink-0 text-sky-200" aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onExport('json')}
                      data-testid="export-json-btn"
                      className="flex items-center justify-between gap-2 rounded-xl border border-amber-300/30 bg-amber-400/12 px-3 py-2.5 text-left hover:bg-amber-400/22 cursor-pointer transition-colors"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <FileJson className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
                        <div className="min-w-0">
                          <span className="block text-[12px] font-medium text-white">
                            Archivo JSON
                          </span>
                          <span className="block text-[10.5px] text-slate-300/80 truncate">
                            Datos estructurados .json
                          </span>
                        </div>
                      </div>
                      <Download className="h-3.5 w-3.5 shrink-0 text-amber-200" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {/* Quick Text Fallback Translation */}
                {onTranslateQuickText && (
                  <div className="space-y-1.5">
                    <span className="block text-[11.5px] font-medium text-slate-300">
                      Traducción rápida por texto (modo silencioso)
                    </span>
                    <form onSubmit={(e) => void handleQuickTranslate(e)} className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={quickText}
                        onChange={(e) => setQuickText(e.target.value)}
                        placeholder="Escribe en español o inglés…"
                        maxLength={600}
                        className="min-w-0 flex-1 rounded-xl border border-white/[0.1] bg-white/[0.04] px-3 py-2 text-[12px] text-slate-100 placeholder:text-slate-500 focus:border-sky-400/50 focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={quickSending || !quickText.trim()}
                        aria-label="Traducir texto"
                        className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky-300/35 bg-sky-400/18 text-sky-100 hover:bg-sky-400/28 disabled:opacity-45 cursor-pointer transition-colors"
                      >
                        <Send className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </form>
                    {quickFeedback && (
                      <p className="text-[11px] text-sky-300">{quickFeedback}</p>
                    )}
                  </div>
                )}

                {/* Session Quota & Usage Overview */}
                <div className="space-y-1.5">
                  <span className="block text-[11.5px] font-medium text-slate-300">
                    Capacidad y uso de sesión actual
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2">
                      <span className="block text-[10.5px] text-slate-400">Duración de llamada</span>
                      <span className="mt-0.5 block font-display text-[13.5px] font-semibold text-white tabular-nums">
                        {formatDurationMMSS(sessionUsage.elapsedMs)} /{' '}
                        {formatDurationMMSS(sessionUsage.maxSessionDurationMs)}
                      </span>
                    </div>
                    <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2">
                      <span className="block text-[10.5px] text-slate-400">Fotogramas de visión</span>
                      <span className="mt-0.5 block font-display text-[13.5px] font-semibold text-white tabular-nums">
                        {sessionUsage.videoFramesUsed} / {sessionUsage.maxVideoFrames}
                      </span>
                      {sessionUsage.framesSaved > 0 && (
                        <span className="block text-[10px] text-emerald-300/90 tabular-nums">
                          {sessionUsage.framesSaved} estáticos omitidos
                        </span>
                      )}
                    </div>
                    <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2">
                      <span className="block text-[10.5px] text-slate-400">Registros en memoria</span>
                      <span className="mt-0.5 block font-display text-[13.5px] font-semibold text-white tabular-nums">
                        {historyCount} frases · {keyPointsCount} puntos
                      </span>
                    </div>
                    <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2">
                      <span className="block text-[10.5px] text-slate-400">Protección local</span>
                      <span className="mt-0.5 flex items-center gap-1 font-display text-[12.5px] font-semibold text-sky-200">
                        <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>
                          {privacySettings.ephemeralMode
                            ? 'Efímero'
                            : encryptionActive
                              ? 'AES-GCM 256'
                              : 'Estándar'}
                        </span>
                      </span>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
