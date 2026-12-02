import React, { useEffect, useState } from 'react';
import { CheckCircle2, Printer, Send, X, XCircle } from 'lucide-react';
import { Receipt, StoreSettings } from '../types/pos';
import { sendReceiptToRt } from '../services/hardwareBridge';
import {
  calculateLineTotal,
  formatCurrency,
  formatDateTime,
  formatWeightOrQty,
} from '../utils/posCalculations';

interface ReceiptDetailModalProps {
  receipt: Receipt | null;
  storeSettings: StoreSettings;
  justCompleted?: boolean;
  onClose: () => void;
}

export const ReceiptDetailModal: React.FC<ReceiptDetailModalProps> = ({
  receipt,
  storeSettings,
  justCompleted = false,
  onClose,
}) => {
  const [rtFeedback, setRtFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [sendingRt, setSendingRt] = useState(false);

  useEffect(() => {
    setRtFeedback(null);
    setSendingRt(false);
  }, [receipt?.id]);

  if (!receipt) return null;

  const handlePrint = () => {
    window.print();
  };

  const handleSendToRt = async () => {
    const rtConfig = storeSettings.connections?.rt;
    if (!rtConfig || sendingRt) return;
    setSendingRt(true);
    setRtFeedback(null);
    const res = await sendReceiptToRt(rtConfig, receipt, storeSettings);
    setSendingRt(false);
    setRtFeedback({ ok: res.ok, text: res.message });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/55 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="receipt-modal-title"
    >
      <div className="w-full max-w-md bg-white rounded-2xl border border-stone-200 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        <div className="flex items-center justify-between px-6 py-4 border-b border-stone-200 bg-stone-50 shrink-0">
          <div className="flex items-center gap-3">
            {receipt.status === 'voided' ? (
              <div className="w-10 h-10 rounded-xl bg-red-100 text-red-700 flex items-center justify-center">
                <XCircle className="w-5 h-5" />
              </div>
            ) : (
              <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
                <CheckCircle2 className="w-5 h-5" />
              </div>
            )}
            <div>
              <h2 id="receipt-modal-title" className="text-lg font-bold text-stone-900">
                {justCompleted
                  ? 'Incasso Registrato'
                  : `Scontrino #${String(receipt.progressiveNumber).padStart(3, '0')}`}
              </h2>
              <p className="text-xs text-stone-500">
                {receipt.status === 'voided'
                  ? 'Operazione annullata'
                  : `${receipt.paymentMethod} · ${formatDateTime(receipt.timestamp)}`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi ricevuta"
            className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-stone-500 hover:bg-stone-200/70 hover:text-stone-900 active:scale-95 transition-all"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Highlight change banner right after cash checkout */}
        {justCompleted &&
          receipt.paymentMethod === 'Contanti' &&
          typeof receipt.changeGiven === 'number' &&
          receipt.changeGiven > 0 && (
            <div className="px-6 py-3 bg-emerald-700 text-white flex items-center justify-between shrink-0">
              <span className="text-sm font-semibold">Resto da consegnare</span>
              <span className="font-mono-num text-2xl font-extrabold">
                {formatCurrency(receipt.changeGiven)}
              </span>
            </div>
          )}

        {/* Thermal Receipt Paper */}
        <div className="overflow-y-auto p-6 bg-stone-100/70 pos-scroll">
          <div
            id="printable-area"
            className="bg-white border border-stone-200 rounded-xl p-5 font-mono-num text-xs text-stone-900 shadow-xs"
          >
            <div className="text-center border-b border-dashed border-stone-300 pb-3 mb-3">
              <p className="font-sans text-base font-extrabold text-stone-900">
                {storeSettings.storeName}
              </p>
              <p className="text-[11px] text-stone-600 font-sans mt-0.5 whitespace-pre-line">
                {storeSettings.address}
              </p>
              <p className="text-[11px] text-stone-500 mt-0.5">{storeSettings.vatNumber}</p>
              {storeSettings.phone && (
                <p className="text-[11px] text-stone-600 font-sans mt-0.5">
                  {storeSettings.phone}
                </p>
              )}
              <p className="text-[11px] font-bold mt-2">
                DOCUMENTO GESTIONALE #{String(receipt.progressiveNumber).padStart(3, '0')}
              </p>
              <p className="text-[11px] text-stone-500">
                {formatDateTime(receipt.timestamp)}
              </p>
              {receipt.status === 'voided' && (
                <p className="mt-1.5 font-sans font-bold text-red-700 uppercase">
                  *** SCONTRINO ANNULLATO ***
                </p>
              )}
            </div>

            {/* Line items */}
            <div className="space-y-2 border-b border-dashed border-stone-300 pb-3 mb-3">
              {receipt.items.map((item) => {
                const lineTotal = calculateLineTotal(
                  item.unit,
                  item.unitPrice,
                  item.quantityOrGrams
                );
                const isVentilated = (receipt.vatMode ?? 'ventilata') === 'ventilata';
                return (
                  <div key={item.lineId}>
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-sans font-semibold text-stone-900">
                        {item.name}
                      </span>
                      <span className="font-bold shrink-0">
                        {formatCurrency(lineTotal)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-stone-500">
                      <span>
                        {formatWeightOrQty(item.unit, item.quantityOrGrams)} ×{' '}
                        {formatCurrency(item.unitPrice)}/{item.unit}
                      </span>
                      <span>{isVentilated ? 'IVA VI' : `IVA ${item.vatRate}%`}</span>
                    </div>
                    {item.notes.length > 0 && (
                      <p className="text-[11px] text-stone-600 font-sans italic">
                        Note: {item.notes.join(', ')}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Subtotal, discount, rounding, total */}
            <div className="space-y-1 border-b border-dashed border-stone-300 pb-3 mb-3">
              {(() => {
                const rawAfterDiscount = Math.max(
                  0,
                  Math.round((receipt.subtotalGross - receipt.discountAmount) * 100) / 100
                );
                const roundingAdj =
                  Math.round((receipt.totalGross - rawAfterDiscount) * 100) / 100;
                const showSubtotal =
                  receipt.discountAmount > 0 || Math.abs(roundingAdj) >= 0.005;

                return (
                  <>
                    {showSubtotal && (
                      <div className="flex justify-between text-stone-600">
                        <span>Subtotale</span>
                        <span>{formatCurrency(receipt.subtotalGross)}</span>
                      </div>
                    )}
                    {receipt.discountAmount > 0 && (
                      <div className="flex justify-between text-orange-700 font-semibold">
                        <span>{receipt.discountLabel || 'Sconto'}</span>
                        <span>-{formatCurrency(receipt.discountAmount)}</span>
                      </div>
                    )}
                    {Math.abs(roundingAdj) >= 0.005 && (
                      <div className="flex justify-between text-stone-500 text-[11px]">
                        <span>Arrotondamento 5 cent</span>
                        <span>
                          {roundingAdj > 0 ? '+' : ''}
                          {formatCurrency(roundingAdj)}
                        </span>
                      </div>
                    )}
                  </>
                );
              })()}
              <div className="flex justify-between text-base font-extrabold text-stone-900 pt-1">
                <span>TOTALE</span>
                <span>{formatCurrency(receipt.totalGross)}</span>
              </div>
              <div className="flex justify-between text-[11px] text-stone-600 pt-1">
                <span>Pagamento: {receipt.paymentMethod}</span>
                {receipt.paymentMethod === 'Contanti' &&
                  typeof receipt.cashReceived === 'number' && (
                    <span>Ricevuto: {formatCurrency(receipt.cashReceived)}</span>
                  )}
              </div>
              {receipt.paymentMethod === 'Contanti' &&
                typeof receipt.changeGiven === 'number' && (
                  <div className="flex justify-between text-[11px] text-stone-600">
                    <span>Resto</span>
                    <span>{formatCurrency(receipt.changeGiven)}</span>
                  </div>
                )}
            </div>

            {/* VAT breakdown */}
            {(receipt.vatMode ?? 'ventilata') === 'ventilata' ? (
              <div className="mb-3 rounded-lg bg-stone-50 border border-stone-200 px-3 py-2 text-[11px] text-stone-700">
                <div className="flex items-center justify-between font-bold text-stone-900">
                  <span>Aliquota: VI (Ventilazione IVA)</span>
                  <span>{formatCurrency(receipt.totalGross)}</span>
                </div>
                <p className="font-sans text-[10px] text-stone-500 mt-0.5">
                  Corrispettivi in ventilazione IVA (D.M. 24/02/1973) — IVA non esposta analiticamente sullo scontrino.
                </p>
              </div>
            ) : (
              <div className="mb-3">
                <div className="grid grid-cols-4 text-[10px] font-bold text-stone-500 pb-1 border-b border-stone-200">
                  <span>Aliq.</span>
                  <span className="text-right">Impon.</span>
                  <span className="text-right">IVA</span>
                  <span className="text-right">Totale</span>
                </div>
                {receipt.vatBreakdown.map((row) => (
                  <div
                    key={row.rate}
                    className="grid grid-cols-4 text-[11px] text-stone-700 pt-1"
                  >
                    <span>{row.rate}%</span>
                    <span className="text-right">{formatCurrency(row.net)}</span>
                    <span className="text-right">{formatCurrency(row.vat)}</span>
                    <span className="text-right font-semibold">
                      {formatCurrency(row.gross)}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <p className="text-center font-sans text-[11px] text-stone-500 border-t border-dashed border-stone-300 pt-3">
              {storeSettings.receiptFooter}
            </p>
          </div>
        </div>

        {rtFeedback && (
          <div
            className={`px-4 py-2 text-xs font-semibold border-t ${
              rtFeedback.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            {rtFeedback.text}
          </div>
        )}

        <div className="p-4 border-t border-stone-200 bg-white flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handlePrint}
            className="h-12 px-4 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-stone-800 text-sm font-semibold flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
          >
            <Printer className="w-4 h-4" />
            <span>Stampa</span>
          </button>
          {receipt.status === 'completed' && storeSettings.connections?.rt.enabled && (
            <button
              type="button"
              disabled={sendingRt}
              onClick={handleSendToRt}
              className="h-12 px-4 rounded-xl border border-stone-300 bg-stone-900 hover:bg-stone-800 disabled:bg-stone-300 text-white text-sm font-semibold flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
            >
              <Send className="w-4 h-4" />
              <span>{sendingRt ? 'Invio...' : 'Invia a Cassa RT'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="flex-1 h-12 px-4 rounded-xl bg-orange-700 hover:bg-orange-800 text-white font-bold active:scale-[0.98] transition-all"
          >
            {justCompleted ? 'Nuovo Scontrino' : 'Chiudi'}
          </button>
        </div>
      </div>
    </div>
  );
};
