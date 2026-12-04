import React, { useEffect, useState } from 'react';
import { ChefHat, Download, Loader2, Printer, Share2, X } from 'lucide-react';
import {
  buildComandaEscPosPayload,
  renderComandaThermalPng,
  sendComandaToPrinter,
  triggerRawBtComandaPrint,
  verifyRawBtSwitch,
} from '../services/hardwareBridge';
import { CartItem, ComandaPrinterConfig, StoreSettings } from '../types/pos';
import { formatWeightOrQty } from '../utils/posCalculations';

interface ComandaModalProps {
  isOpen: boolean;
  items: CartItem[];
  nextProgressiveNumber: number;
  storeSettings: StoreSettings;
  comandaPrinter?: ComandaPrinterConfig;
  initialFeedback?: {
    ok: boolean;
    text: string;
    showFallbacks?: boolean;
  } | null;
  onClose: () => void;
}

export const ComandaModal: React.FC<ComandaModalProps> = ({
  isOpen,
  items,
  nextProgressiveNumber,
  storeSettings,
  comandaPrinter,
  initialFeedback = null,
  onClose,
}) => {
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<{
    ok: boolean;
    text: string;
    showFallbacks?: boolean;
  } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setSending(false);
    setFeedback(initialFeedback ?? null);
  }, [isOpen, initialFeedback]);

  if (!isOpen) return null;

  const nowStr = new Date().toLocaleString('it-IT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const hasDedicatedPrinter = Boolean(comandaPrinter?.enabled);
  const isLanOnlyMode =
    comandaPrinter?.protocol === 'custom-p3l-lan' &&
    comandaPrinter?.fallbackToRawBt !== true;
  const canNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const triggerPngDownload = (dataUrl: string, fileName: string) => {
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = fileName;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    window.setTimeout(() => link.remove(), 1200);
  };

  const handleDownloadComandaPng = async () => {
    try {
      const { dataUrl, fileName } = await renderComandaThermalPng({
        items,
        progressiveNumber: nextProgressiveNumber,
        storeSettings,
      });
      triggerPngDownload(dataUrl, fileName);
      setFeedback({
        ok: true,
        text: `Immagine comanda (${fileName}) scaricata: aprila e seleziona Stampa / RawBT / Custom.`,
        showFallbacks: true,
      });
    } catch (err) {
      setFeedback({
        ok: false,
        text:
          err instanceof Error
            ? err.message
            : 'Impossibile generare file stampa comanda.',
        showFallbacks: true,
      });
    }
  };

  const handleShareComanda = async () => {
    try {
      const { blob, dataUrl, fileName } = await renderComandaThermalPng({
        items,
        progressiveNumber: nextProgressiveNumber,
        storeSettings,
      });
      const pngFile = new File([blob], fileName, { type: 'image/png' });
      const navWithShare = navigator as Navigator & {
        canShare?: (data: ShareData) => boolean;
      };

      if (canNativeShare && navWithShare.canShare?.({ files: [pngFile] })) {
        await navigator.share({
          title: `Comanda #${String(nextProgressiveNumber).padStart(3, '0')}`,
          files: [pngFile],
        });
        return;
      }

      if (canNativeShare) {
        const lines = [
          storeSettings.storeName,
          `COMANDA LABORATORIO - Ordine #${String(nextProgressiveNumber).padStart(3, '0')}`,
          nowStr,
          '--------------------------------',
          ...items.flatMap((item) => {
            const base = `${formatWeightOrQty(item.unit, item.quantityOrGrams)}  ${item.name}`;
            return item.notes.length > 0
              ? [base, `  NOTA: ${item.notes.join(' / ')}`]
              : [base];
          }),
          '--------------------------------',
          `Totale righe: ${items.length}`,
        ];
        await navigator.share({
          title: `Comanda #${String(nextProgressiveNumber).padStart(3, '0')}`,
          text: lines.join('\n'),
        });
        return;
      }

      triggerPngDownload(dataUrl, fileName);
      setFeedback({
        ok: true,
        text: `Comanda scaricata (${fileName}): aprila con la tua app di stampa.`,
        showFallbacks: true,
      });
    } catch {
      // user cancelled share sheet or browser refused
    }
  };

  const triggerSystemPrint = (initialSuccessText?: string) => {
    if (typeof window === 'undefined') return;
    const inIframe = window.self !== window.top;
    let printDialogOpened = false;

    const markOpened = () => {
      printDialogOpened = true;
    };

    window.addEventListener('beforeprint', markOpened, { once: true });
    window.addEventListener('afterprint', markOpened, { once: true });
    window.addEventListener('blur', markOpened, { once: true });

    try {
      window.print();
    } catch {
      // handled below if printDialogOpened remains false
    }

    if (initialSuccessText) {
      setFeedback({
        ok: true,
        text: initialSuccessText,
        showFallbacks: true,
      });
    }

    window.setTimeout(() => {
      window.removeEventListener('beforeprint', markOpened);
      window.removeEventListener('afterprint', markOpened);
      window.removeEventListener('blur', markOpened);

      if (!printDialogOpened) {
        setFeedback({
          ok: false,
          text: inIframe
            ? 'Questa anteprima blocca la finestra di stampa di sistema. Usa "Stampa / Condividi 80mm" (scegliendo Custom / RawBT / Stampante) oppure "Scarica PNG 80mm" o "Invia via RawBT".'
            : 'Il browser non ha aperto la finestra di stampa di sistema. Usa "Stampa / Condividi 80mm", "Scarica PNG 80mm" oppure "Invia via RawBT".',
          showFallbacks: true,
        });
      }
    }, 450);
  };

  const triggerRawBtWithCheck = () => {
    if (!comandaPrinter) return;
    const { base64 } = buildComandaEscPosPayload(comandaPrinter, {
      items,
      progressiveNumber: nextProgressiveNumber,
      storeSettings,
    });
    const target = `${comandaPrinter.ipAddress || '192.168.16.95'}:${
      comandaPrinter.port || 9100
    }`;

    let appSwitched = false;
    const markSwitched = () => {
      appSwitched = true;
    };
    const onVisChange = () => {
      if (document.hidden) appSwitched = true;
    };

    window.addEventListener('blur', markSwitched, { once: true });
    document.addEventListener('visibilitychange', onVisChange);

    const res = triggerRawBtComandaPrint(base64, target);
    setFeedback({
      ok: res.ok,
      text: res.message,
      showFallbacks: true,
    });

    window.setTimeout(() => {
      window.removeEventListener('blur', markSwitched);
      document.removeEventListener('visibilitychange', onVisChange);
      if (res.ok && !appSwitched) {
        setFeedback({
          ok: false,
          text: `RawBT non si è aperto automaticamente da questa anteprima. Verifica che l'app RawBT sia installata su Android (impostata su ${target}) oppure usa "Stampa / Condividi 80mm" o "Scarica PNG 80mm" qui sotto.`,
          showFallbacks: true,
        });
      }
    }, 650);
  };

  const handlePrint = async () => {
    if (!hasDedicatedPrinter || !comandaPrinter || comandaPrinter.protocol === 'system-print') {
      triggerSystemPrint();
      return;
    }

    if (comandaPrinter.protocol === 'custom-p3l-rawbt') {
      triggerRawBtWithCheck();
      return;
    }

    setSending(true);
    setFeedback(null);
    const res = await sendComandaToPrinter(comandaPrinter, {
      items,
      progressiveNumber: nextProgressiveNumber,
      storeSettings,
    });
    setSending(false);
    if (res.ok && res.rawBtIntentLaunched) {
      setFeedback({
        ok: true,
        text: res.message,
        showFallbacks: true,
      });
      const switched = await verifyRawBtSwitch(700);
      if (!switched) {
        const target = `${comandaPrinter.ipAddress || '192.168.16.95'}:${
          comandaPrinter.port || 9100
        }`;
        setFeedback({
          ok: false,
          text: `LAN diretta non raggiungibile e RawBT non si è aperto automaticamente. Verifica che RawBT sia installato (su ${target}) oppure usa "Stampa Sistema" o "Stampa / Condividi 80mm" qui sotto.`,
          showFallbacks: true,
        });
      }
      return;
    }
    setFeedback({
      ok: res.ok,
      text: res.message,
      showFallbacks: !res.ok && !isLanOnlyMode && Boolean(res.needsLocalBridge),
    });
  };

  const handleRawBtFallback = () => {
    triggerRawBtWithCheck();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/55 backdrop-blur-xs p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="comanda-modal-title"
    >
      <div className="w-full max-w-md bg-white rounded-2xl border border-stone-200 shadow-2xl overflow-hidden flex flex-col max-h-[92vh] supports-[max-height:92dvh]:max-h-[92dvh]">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-stone-200 bg-stone-50 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
              <ChefHat className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 id="comanda-modal-title" className="text-lg font-bold text-stone-900 truncate">
                Comanda Laboratorio
              </h2>
              <p className="text-xs text-stone-500 truncate">
                {hasDedicatedPrinter && comandaPrinter
                  ? comandaPrinter.protocol === 'custom-p3l-lan' ||
                    comandaPrinter.protocol === 'custom-p3l-rawbt'
                    ? `${comandaPrinter.printerName || 'Custom P3L'} · ${
                        comandaPrinter.protocol === 'custom-p3l-rawbt' ? 'RawBT ' : ''
                      }${comandaPrinter.ipAddress || '192.168.16.95'}:${
                        comandaPrinter.port || 9100
                      }`
                    : `Stampante: ${comandaPrinter.printerName || 'Comande'}`
                  : 'Riepilogo articoli da preparare'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi comanda"
            className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-stone-500 hover:bg-stone-200/70 hover:text-stone-900 active:scale-95 transition-all cursor-pointer touch-manipulation shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Printable slip */}
        <div className="overflow-y-auto p-4 sm:p-6 bg-stone-100/70 pos-scroll">
          <div
            id="printable-area"
            className="bg-white border border-stone-200 rounded-xl p-5 font-mono-num text-stone-900 shadow-xs"
          >
            <div className="text-center border-b border-dashed border-stone-300 pb-3 mb-3">
              <p className="text-xs uppercase tracking-wider text-stone-500">
                {storeSettings.storeName}
              </p>
              <h3 className="text-lg font-extrabold tracking-tight mt-0.5">
                COMANDA LABORATORIO
              </h3>
              <p className="text-xs text-stone-600 mt-1">
                Ordine #{String(nextProgressiveNumber).padStart(3, '0')} · {nowStr}
              </p>
            </div>

            <div className="space-y-3">
              {items.map((item) => (
                <div
                  key={item.lineId}
                  className="pb-2.5 border-b border-stone-100 last:border-b-0 last:pb-0"
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="font-bold text-sm text-stone-900 font-sans">
                      {item.name}
                    </span>
                    <span className="font-extrabold text-sm text-stone-900 shrink-0">
                      {formatWeightOrQty(item.unit, item.quantityOrGrams)}
                    </span>
                  </div>
                  <div className="text-[11px] text-stone-500 font-sans mt-0.5">
                    {item.category}
                  </div>
                  {item.notes.length > 0 && (
                    <div className="mt-1.5 text-xs font-bold text-orange-800 bg-orange-50 border border-orange-200 rounded-md px-2.5 py-1 font-sans">
                      Nota: {item.notes.join(' · ')}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="border-t border-dashed border-stone-300 mt-4 pt-3 flex items-center justify-between text-xs text-stone-600">
              <span>Totale righe preparazione</span>
              <span className="font-bold text-stone-900">{items.length}</span>
            </div>
          </div>
        </div>

        {feedback && (
          <div
            className={`px-4 py-2.5 text-xs font-semibold border-t space-y-2 shrink-0 max-h-[38vh] supports-[max-height:38dvh]:max-h-[38dvh] overflow-y-auto ${
              feedback.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            <div>{feedback.text}</div>
            {feedback.showFallbacks && (
              <div className="flex flex-wrap gap-2">
                {comandaPrinter && (
                  <button
                    type="button"
                    onClick={handleRawBtFallback}
                    className="h-9 px-3 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold inline-flex items-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer touch-manipulation"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Invia via RawBT</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => triggerSystemPrint()}
                  className="h-9 px-3 rounded-lg bg-orange-700 hover:bg-orange-800 text-white text-xs font-bold inline-flex items-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer touch-manipulation"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Stampa Sistema</span>
                </button>
                {canNativeShare && (
                  <button
                    type="button"
                    onClick={() => void handleShareComanda()}
                    className="h-9 px-3 rounded-lg border border-stone-300 bg-white hover:bg-stone-100 text-stone-800 text-xs font-bold inline-flex items-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer touch-manipulation"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>Stampa / Condividi 80mm</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleDownloadComandaPng()}
                  className="h-9 px-3 rounded-lg border border-stone-300 bg-white hover:bg-stone-100 text-stone-800 text-xs font-bold inline-flex items-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer touch-manipulation"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Scarica PNG 80mm</span>
                </button>
              </div>
            )}
          </div>
        )}

        <div className="p-3.5 sm:p-4 border-t border-stone-200 bg-white flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="h-12 px-3.5 sm:px-4 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-stone-700 font-semibold active:scale-[0.98] transition-all cursor-pointer touch-manipulation"
          >
            Chiudi
          </button>
          {hasDedicatedPrinter &&
            comandaPrinter?.protocol !== 'system-print' &&
            !isLanOnlyMode && (
            <button
              type="button"
              onClick={() => triggerSystemPrint()}
              title="Stampa con driver di sistema"
              className="h-12 px-3 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-stone-700 text-xs font-bold flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer touch-manipulation"
            >
              <Printer className="w-4 h-4" />
              <span>Sistema</span>
            </button>
          )}
          <button
            type="button"
            disabled={sending}
            onClick={() => void handlePrint()}
            className="flex-1 h-12 rounded-xl bg-stone-900 hover:bg-stone-800 disabled:bg-stone-400 text-white font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer touch-manipulation"
          >
            {sending ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Printer className="w-4 h-4" />
            )}
            <span>{sending ? 'Invio...' : 'Stampa Comanda'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
