import { useState, type FormEvent } from 'react';
import {
  Check,
  ChevronDown,
  ClipboardList,
  Copy,
  Download,
  History,
  Loader2,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  formatKeyPointsSummary,
  type DomainContext,
  type InterpreterContextConfig,
  type KeyPointCategory,
  type KeyPointItem,
  type ToneStyle,
} from '../utils/interpreterModes';
import type { TranscriptHistoryItem } from '../utils/sessionStorage';

interface MeetingSummaryData {
  esSummary: string;
  enSummary: string;
}

interface MeetingWorkspacePanelProps {
  contextConfig: InterpreterContextConfig;
  onUpdateContext: (patch: Partial<InterpreterContextConfig>) => void;
  contextSynced: boolean;
  isLiveSession: boolean;
  keyPoints: KeyPointItem[];
  onAddManualKeyPoint?: (category: KeyPointCategory, text: string) => void;
  onRemoveKeyPoint?: (id: string) => void;
  onClearKeyPoints: () => void;
  history?: TranscriptHistoryItem[];
  onClearHistory?: () => void;
  onExport?: (format: 'markdown' | 'json') => void;
  ephemeralMode?: boolean;
  meetingSummary?: MeetingSummaryData | null;
  summaryLoading?: boolean;
  onGenerateSummary?: (items: KeyPointItem[]) => void;
  onClearMeetingSummary?: () => void;
}

const TONE_OPTIONS: { id: ToneStyle; label: string }[] = [
  { id: 'natural', label: 'Natural' },
  { id: 'formal', label: 'Formal' },
  { id: 'casual', label: 'Casual' },
];

const DOMAIN_OPTIONS: { id: DomainContext; label: string }[] = [
  { id: 'general', label: 'General' },
  { id: 'business', label: 'Negocios' },
  { id: 'medical', label: 'Médico' },
  { id: 'travel', label: 'Viaje' },
];

const CATEGORY_LABELS: Record<KeyPointCategory, string> = {
  acuerdo: 'Acuerdo',
  fecha: 'Fecha',
  cifra: 'Cifra',
  tarea: 'Tarea',
  dato: 'Dato',
};

const MANUAL_CATEGORIES: KeyPointCategory[] = ['acuerdo', 'fecha', 'cifra', 'tarea', 'dato'];

export function MeetingWorkspacePanel({
  contextConfig,
  onUpdateContext,
  contextSynced,
  isLiveSession,
  keyPoints,
  onAddManualKeyPoint,
  onRemoveKeyPoint,
  onClearKeyPoints,
  history = [],
  onClearHistory,
  onExport,
  ephemeralMode = false,
  meetingSummary = null,
  summaryLoading = false,
  onGenerateSummary,
  onClearMeetingSummary,
}: MeetingWorkspacePanelProps) {
  const [activeTab, setActiveTab] = useState<'context' | 'minutes' | 'history'>('context');
  const [desktopExpanded, setDesktopExpanded] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [termDraft, setTermDraft] = useState('');
  const [manualCategory, setManualCategory] = useState<KeyPointCategory>('acuerdo');
  const [manualNoteDraft, setManualNoteDraft] = useState('');
  const [copied, setCopied] = useState(false);
  const [copiedHistory, setCopiedHistory] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);

  const handleAddTerm = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = termDraft.trim();
    if (!cleaned) return;
    onUpdateContext({ glossary: [...contextConfig.glossary, cleaned] });
    setTermDraft('');
  };

  const handleRemoveTerm = (termToRemove: string) => {
    onUpdateContext({
      glossary: contextConfig.glossary.filter((term) => term !== termToRemove),
    });
  };

  const handleAddManualPoint = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = manualNoteDraft.trim();
    if (!cleaned || !onAddManualKeyPoint) return;
    onAddManualKeyPoint(manualCategory, cleaned);
    setManualNoteDraft('');
  };

  const handleCopyMinutes = async () => {
    const summary = formatKeyPointsSummary(keyPoints);
    if (!summary) return;
    try {
      await navigator.clipboard.writeText(summary);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures in restricted iframes
    }
  };

  const handleCopyHistory = async () => {
    if (history.length === 0) return;
    const formatted = history
      .map(
        (h) =>
          `[${h.timestamp}] ${h.heardText ? `${h.heardText}\n-> ` : ''}${h.translatedText}`,
      )
      .join('\n\n');
    try {
      await navigator.clipboard.writeText(formatted);
      setCopiedHistory(true);
      window.setTimeout(() => setCopiedHistory(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleCopySummary = async () => {
    if (!meetingSummary) return;
    const text = `Resumen (ES):\n${meetingSummary.esSummary}\n\nSummary (EN):\n${meetingSummary.enSummary}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSummary(true);
      window.setTimeout(() => setCopiedSummary(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const renderPanelContent = (onClose: () => void) => (
    <div className="relative rounded-[22px] p-[1.25px] bg-[linear-gradient(115deg,rgba(251,191,36,0.44)_0%,rgba(255,255,255,0.26)_50%,rgba(56,189,248,0.52)_100%)] shadow-[0_26px_70px_-14px_rgba(0,0,0,0.94)]">
      <div className="relative overflow-hidden rounded-[20.75px] bg-[#050912]/84 p-3.5 backdrop-blur-3xl shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-7 top-0 h-px bg-gradient-to-r from-transparent via-white/40 to-transparent"
        />

        {/* Header Row with Segmented Tabs + Minimize */}
        <div className="flex items-center justify-between gap-1.5">
          <div
            role="tablist"
            aria-label="Panel de reunión"
            className="flex items-center gap-0.5 rounded-full bg-white/[0.04] p-0.5 border border-white/[0.08] min-w-0"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'context'}
              onClick={() => setActiveTab('context')}
              className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                activeTab === 'context'
                  ? 'bg-white/[0.14] text-white'
                  : 'text-slate-300/80 hover:text-white'
              }`}
            >
              <SlidersHorizontal className="h-3 w-3" aria-hidden="true" />
              <span>Contexto</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'minutes'}
              onClick={() => setActiveTab('minutes')}
              className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                activeTab === 'minutes'
                  ? 'bg-white/[0.14] text-white'
                  : 'text-slate-300/80 hover:text-white'
              }`}
            >
              <ClipboardList className="h-3 w-3" aria-hidden="true" />
              <span>Acta ({keyPoints.length})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'history'}
              onClick={() => setActiveTab('history')}
              className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                activeTab === 'history'
                  ? 'bg-white/[0.14] text-white'
                  : 'text-slate-300/80 hover:text-white'
              }`}
            >
              <History className="h-3 w-3" aria-hidden="true" />
              <span>Voz ({history.length})</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Minimizar panel"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-white/[0.08] hover:text-white cursor-pointer transition-colors"
          >
            <ChevronDown className="h-4 w-4 lg:block hidden" aria-hidden="true" />
            <X className="h-4 w-4 lg:hidden block" aria-hidden="true" />
          </button>
        </div>

        <div aria-hidden="true" className="my-2.5 h-px w-full bg-white/[0.08]" />

        {activeTab === 'context' ? (
          <div className="space-y-3">
            {/* Register / Tone */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] font-medium text-slate-300/85">
                  Tono del intérprete
                </span>
                {isLiveSession && (
                  <span
                    className={`text-[10.5px] transition-opacity duration-200 ${
                      contextSynced ? 'text-sky-300 opacity-100' : 'text-slate-400 opacity-80'
                    }`}
                  >
                    {contextSynced ? 'Aplicado en vivo' : 'En vivo'}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-3 gap-1 rounded-xl bg-white/[0.03] p-1 border border-white/[0.07]">
                {TONE_OPTIONS.map((t) => {
                  const selected = contextConfig.tone === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => onUpdateContext({ tone: t.id })}
                      className={`rounded-lg py-1.5 text-[11.5px] font-medium whitespace-nowrap cursor-pointer transition-all ${
                        selected
                          ? 'bg-sky-400/20 text-white border border-sky-300/35'
                          : 'text-slate-300/80 hover:text-white border border-transparent'
                      }`}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Domain Profile */}
            <div>
              <span className="block text-[11px] font-medium text-slate-300/85 mb-1.5">
                Perfil de conversación
              </span>
              <div className="grid grid-cols-2 gap-1 rounded-xl bg-white/[0.03] p-1 border border-white/[0.07]">
                {DOMAIN_OPTIONS.map((d) => {
                  const selected = contextConfig.domain === d.id;
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => onUpdateContext({ domain: d.id })}
                      className={`rounded-lg py-1.5 text-[11.5px] font-medium whitespace-nowrap cursor-pointer transition-all ${
                        selected
                          ? 'bg-amber-400/18 text-white border border-amber-300/35'
                          : 'text-slate-300/80 hover:text-white border border-transparent'
                      }`}
                    >
                      {d.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Live Protected Glossary */}
            <div>
              <span className="block text-[11px] font-medium text-slate-300/85 mb-1.5">
                Glosario propio
              </span>
              <form onSubmit={handleAddTerm} className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={termDraft}
                  onChange={(e) => setTermDraft(e.target.value)}
                  placeholder="Nombre, marca o término…"
                  maxLength={48}
                  className="min-w-0 flex-1 rounded-xl border border-white/[0.1] bg-white/[0.04] px-2.5 py-1.5 text-[12px] text-slate-100 placeholder:text-slate-500 focus:border-sky-400/50 focus:outline-none"
                />
                <button
                  type="submit"
                  aria-label="Añadir término al glosario"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-sky-300/30 bg-sky-400/15 text-sky-100 hover:bg-sky-400/25 cursor-pointer transition-colors"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </form>

              {contextConfig.glossary.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5 max-h-20 overflow-y-auto">
                  {contextConfig.glossary.map((term) => (
                    <button
                      key={term}
                      type="button"
                      onClick={() => handleRemoveTerm(term)}
                      title={`Quitar "${term}"`}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/[0.12] bg-white/[0.05] px-2 py-0.5 text-[11px] text-slate-200 hover:border-rose-400/40 hover:text-rose-200 cursor-pointer transition-colors"
                    >
                      <span className="truncate max-w-[140px]">{term}</span>
                      <X className="h-2.5 w-2.5 shrink-0 opacity-70" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : activeTab === 'minutes' ? (
          <div className="space-y-2.5">
            {onAddManualKeyPoint && (
              <form onSubmit={handleAddManualPoint} className="space-y-1.5">
                <div className="flex items-center gap-1 flex-wrap">
                  {MANUAL_CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setManualCategory(cat)}
                      className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium cursor-pointer transition-colors ${
                        manualCategory === cat
                          ? 'bg-sky-400/25 text-sky-100 border border-sky-300/35'
                          : 'text-slate-400 hover:text-slate-200 border border-transparent'
                      }`}
                    >
                      {CATEGORY_LABELS[cat]}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={manualNoteDraft}
                    onChange={(e) => setManualNoteDraft(e.target.value)}
                    placeholder="Anotar punto manual…"
                    maxLength={140}
                    className="min-w-0 flex-1 rounded-xl border border-white/[0.1] bg-white/[0.04] px-2.5 py-1 text-[11.5px] text-slate-100 placeholder:text-slate-500 focus:border-sky-400/50 focus:outline-none"
                  />
                  <button
                    type="submit"
                    aria-label="Añadir punto al acta"
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xl border border-sky-300/30 bg-sky-400/15 text-sky-100 hover:bg-sky-400/25 cursor-pointer transition-colors"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </form>
            )}

            {keyPoints.length === 0 ? (
              <p className="py-2 text-[11.5px] leading-relaxed text-slate-300/75">
                Los acuerdos, fechas, cifras y tareas clave mencionados durante la llamada aparecerán aquí automáticamente sin pausar la voz.
              </p>
            ) : (
              <>
                <div className="max-h-[170px] space-y-2 overflow-y-auto pr-1">
                  {keyPoints.map((item) => (
                    <div
                      key={item.id}
                      className="group relative border-b border-white/[0.08] pb-2 last:border-b-0 last:pb-0"
                    >
                      <div className="flex items-center justify-between gap-2 text-[10.5px] text-slate-400">
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium text-sky-300">
                            {CATEGORY_LABELS[item.category]}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{item.timestamp}</span>
                        </div>
                        {onRemoveKeyPoint && (
                          <button
                            type="button"
                            onClick={() => onRemoveKeyPoint(item.id)}
                            aria-label="Eliminar punto del acta"
                            className="inline-flex h-5 w-5 items-center justify-center rounded text-slate-500 hover:bg-white/[0.08] hover:text-rose-200 cursor-pointer transition-colors"
                          >
                            <X className="h-3 w-3" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                      <p className="mt-0.5 text-[12px] font-medium text-slate-100 leading-snug">
                        {item.esText}
                      </p>
                      {item.enText && item.enText !== item.esText && (
                        <p className="mt-0.5 text-[11.5px] text-slate-300/75 leading-snug">
                          {item.enText}
                        </p>
                      )}
                    </div>
                  ))}
                </div>

                {meetingSummary && (
                  <div
                    data-testid="meeting-summary-card"
                    className="rounded-xl border border-amber-300/28 bg-amber-400/[0.07] p-2.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wide text-amber-200">
                        <Sparkles className="h-3 w-3" aria-hidden="true" />
                        <span>Resumen ejecutivo</span>
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleCopySummary()}
                          aria-label="Copiar resumen ejecutivo"
                          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] text-amber-100/90 hover:bg-white/[0.08] cursor-pointer"
                        >
                          {copiedSummary ? (
                            <Check className="h-2.5 w-2.5" aria-hidden="true" />
                          ) : (
                            <Copy className="h-2.5 w-2.5" aria-hidden="true" />
                          )}
                          <span>{copiedSummary ? 'Ok' : 'Copiar'}</span>
                        </button>
                        {onClearMeetingSummary && (
                          <button
                            type="button"
                            onClick={onClearMeetingSummary}
                            aria-label="Cerrar resumen ejecutivo"
                            className="inline-flex h-5 w-5 items-center justify-center rounded text-slate-400 hover:bg-white/[0.08] hover:text-white cursor-pointer"
                          >
                            <X className="h-3 w-3" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                    {meetingSummary.esSummary && (
                      <p className="text-[11.5px] leading-snug text-slate-100">
                        {meetingSummary.esSummary}
                      </p>
                    )}
                    {meetingSummary.enSummary && (
                      <p className="text-[11px] leading-snug text-slate-300/80">
                        {meetingSummary.enSummary}
                      </p>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1">
                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      onClick={handleCopyMinutes}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-sky-300/30 bg-sky-400/15 px-2.5 py-1.5 text-[11px] font-medium text-sky-100 hover:bg-sky-400/25 cursor-pointer transition-colors whitespace-nowrap"
                    >
                      {copied ? (
                        <>
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Copiado</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Copiar</span>
                        </>
                      )}
                    </button>

                    {onGenerateSummary && (
                      <button
                        type="button"
                        disabled={summaryLoading}
                        onClick={() => onGenerateSummary(keyPoints)}
                        data-testid="generate-summary-btn"
                        title="Generar resumen ejecutivo bilingüe"
                        className="inline-flex items-center gap-1 rounded-xl border border-amber-300/30 bg-amber-400/15 px-2 py-1.5 text-[11px] font-medium text-amber-100 hover:bg-amber-400/25 disabled:opacity-55 cursor-pointer transition-colors whitespace-nowrap"
                      >
                        {summaryLoading ? (
                          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                        ) : (
                          <Sparkles className="h-3 w-3" aria-hidden="true" />
                        )}
                        <span>{summaryLoading ? 'Resumiendo…' : 'Resumen'}</span>
                      </button>
                    )}

                    {onExport && (
                      <>
                        <button
                          type="button"
                          onClick={() => onExport('markdown')}
                          title="Descargar acta en Markdown (.md)"
                          aria-label="Exportar acta en Markdown"
                          className="inline-flex items-center gap-1 rounded-xl border border-white/[0.12] bg-white/[0.05] px-2 py-1.5 text-[11px] font-medium text-slate-200 hover:bg-white/[0.12] hover:text-white cursor-pointer transition-colors whitespace-nowrap"
                        >
                          <Download className="h-3 w-3" aria-hidden="true" />
                          <span>.md</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onExport('json')}
                          title="Descargar acta en JSON (.json)"
                          aria-label="Exportar acta en JSON"
                          className="inline-flex items-center gap-1 rounded-xl border border-white/[0.12] bg-white/[0.05] px-2 py-1.5 text-[11px] font-medium text-slate-200 hover:bg-white/[0.12] hover:text-white cursor-pointer transition-colors whitespace-nowrap"
                        >
                          <Download className="h-3 w-3" aria-hidden="true" />
                          <span>.json</span>
                        </button>
                      </>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={onClearKeyPoints}
                    aria-label="Limpiar acta"
                    className="inline-flex items-center gap-1 rounded-xl px-2 py-1.5 text-[11px] text-slate-400 hover:bg-white/[0.06] hover:text-slate-200 cursor-pointer transition-colors whitespace-nowrap"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                    <span>Limpiar</span>
                  </button>
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="space-y-2.5">
            {history.length === 0 ? (
              <p className="py-3 text-[11.5px] leading-relaxed text-slate-300/75">
                Aquí se guardará el registro reciente de tus frases traducidas para poder revisarlas o copiarlas cuando quieras.
              </p>
            ) : (
              <>
                <div className="max-h-[195px] space-y-2 overflow-y-auto pr-1">
                  {[...history].reverse().map((item) => (
                    <div
                      key={item.id}
                      className="border-b border-white/[0.08] pb-2 last:border-b-0 last:pb-0"
                    >
                      <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
                        <span className="tabular-nums">{item.timestamp}</span>
                        {item.sourceLang && item.targetLang && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="uppercase">
                              {item.sourceLang} → {item.targetLang}
                            </span>
                          </>
                        )}
                      </div>
                      {item.heardText && (
                        <p className="mt-0.5 text-[11px] text-slate-400 leading-snug">
                          {item.heardText}
                        </p>
                      )}
                      {item.translatedText && (
                        <p className="mt-0.5 text-[12px] font-medium text-slate-100 leading-snug">
                          {item.translatedText}
                        </p>
                      )}
                    </div>
                  ))}
                </div>

                <div className="flex items-center justify-between gap-1.5 pt-1">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={handleCopyHistory}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-sky-300/30 bg-sky-400/15 px-2.5 py-1.5 text-[11px] font-medium text-sky-100 hover:bg-sky-400/25 cursor-pointer transition-colors whitespace-nowrap"
                    >
                      {copiedHistory ? (
                        <>
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Copiado</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Copiar</span>
                        </>
                      )}
                    </button>

                    {onExport && (
                      <button
                        type="button"
                        onClick={() => onExport('markdown')}
                        title="Exportar historial y acta (.md)"
                        aria-label="Exportar historial en Markdown"
                        className="inline-flex items-center gap-1 rounded-xl border border-white/[0.12] bg-white/[0.05] px-2 py-1.5 text-[11px] font-medium text-slate-200 hover:bg-white/[0.12] hover:text-white cursor-pointer transition-colors whitespace-nowrap"
                      >
                        <Download className="h-3 w-3" aria-hidden="true" />
                        <span>.md</span>
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    {ephemeralMode && (
                      <span className="text-[10px] text-emerald-300/80 whitespace-nowrap">
                        Efímero
                      </span>
                    )}
                    {onClearHistory && (
                      <button
                        type="button"
                        onClick={onClearHistory}
                        aria-label="Limpiar historial"
                        className="inline-flex items-center gap-1 rounded-xl px-2 py-1.5 text-[11px] text-slate-400 hover:bg-white/[0.06] hover:text-slate-200 cursor-pointer transition-colors whitespace-nowrap"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                        <span>Limpiar</span>
                      </button>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop (>= 1024px & >= 560px tall): Right-side spatial card */}
      <aside
        aria-label="Contexto y acta en vivo"
        data-testid="meeting-workspace-desktop"
        className="hidden lg:[@media(min-height:560px)]:block pointer-events-auto absolute top-[80px] right-8 z-10 w-[308px]"
      >
        {desktopExpanded ? (
          renderPanelContent(() => setDesktopExpanded(false))
        ) : (
          <button
            type="button"
            onClick={() => setDesktopExpanded(true)}
            className="ml-auto flex items-center gap-2 rounded-full p-[1.25px] bg-[linear-gradient(115deg,rgba(251,191,36,0.44)_0%,rgba(255,255,255,0.26)_50%,rgba(56,189,248,0.52)_100%)] shadow-[0_18px_45px_-12px_rgba(0,0,0,0.92)] cursor-pointer"
          >
            <span className="flex items-center gap-2 rounded-full bg-[#050912]/82 px-3.5 py-2 text-[12px] font-medium text-slate-100 backdrop-blur-2xl whitespace-nowrap">
              <SlidersHorizontal className="h-3.5 w-3.5 text-sky-300" aria-hidden="true" />
              <span className="font-display">Contexto · Acta ({keyPoints.length})</span>
            </span>
          </button>
        )}
      </aside>

      {/* Mobile / Tablet / Short Landscape: Compact floating trigger + non-blocking popover */}
      <aside
        aria-label="Contexto y acta móvil"
        className="lg:[@media(min-height:560px)]:hidden pointer-events-auto absolute z-20 [@media(min-height:560px)]:top-[116px] [@media(min-height:560px)]:right-4 [@media(max-height:559px)_and_(min-width:640px)]:bottom-4 [@media(max-height:559px)_and_(min-width:640px)]:right-6 [@media(max-height:559px)_and_(max-width:639px)]:top-[104px] [@media(max-height:559px)_and_(max-width:639px)]:right-3"
      >
        {!mobileOpen ? (
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-expanded={mobileOpen}
            className="flex items-center rounded-full p-[1.25px] bg-[linear-gradient(115deg,rgba(251,191,36,0.44)_0%,rgba(255,255,255,0.26)_50%,rgba(56,189,248,0.52)_100%)] shadow-[0_18px_45px_-12px_rgba(0,0,0,0.92)] cursor-pointer"
          >
            <span className="flex items-center gap-1.5 rounded-full bg-[#050912]/84 px-3 py-2 min-h-[38px] text-[12px] font-medium text-slate-100 backdrop-blur-2xl whitespace-nowrap">
              <SlidersHorizontal className="h-3.5 w-3.5 text-sky-300" aria-hidden="true" />
              <span className="font-display">
                Acta ({keyPoints.length})
              </span>
            </span>
          </button>
        ) : (
          <div className="w-[min(308px,calc(100vw-1.5rem))]">
            {renderPanelContent(() => setMobileOpen(false))}
          </div>
        )}
      </aside>
    </>
  );
}
