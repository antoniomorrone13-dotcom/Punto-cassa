import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  Loader2,
  Printer,
  RefreshCw,
  Settings,
  X,
} from 'lucide-react';
import {
  HardwareConnections,
  PaymentMethod,
  Receipt,
  StoreSettings,
} from '../types/pos';
import {
  sendPosPaymentRequest,
  sendReceiptToRt,
} from '../services/hardwareBridge';
import { formatCurrency } from '../utils/posCalculations';

export interface PendingDispatchJob {
  paymentMethod: PaymentMethod;
  receiptDraft: Receipt;
}

interface PaymentDispatchModalProps {
  job: PendingDispatchJob | null;
  storeSettings: StoreSettings;
  connections: HardwareConnections;
  onCompleted: (receipt: Receipt) => void;
  onCancel: (hadConnectionError?: boolean) => void;
  onOpenSettings?: () => void;
}

type StepStatus = 'idle' | 'running' | 'success' | 'error' | 'skipped';

export const PaymentDispatchModal: React.FC<PaymentDispatchModalProps> = ({
  job,
  storeSettings,
  connections,
  onCompleted,
  onCancel,
  onOpenSettings,
}) => {
  const [posStatus, setPosStatus] = useState<StepStatus>('idle');
  const [posMessage, setPosMessage] = useState<string>('');
  const [rtStatus, setRtStatus] = useState<StepStatus>('idle');
  const [rtMessage, setRtMessage] = useState<string>('');
  const cancelledRef = useRef(false);

  const isCardPayment =
    job?.paymentMethod === 'Carta / POS' || job?.paymentMethod === 'Carta di Credito';

  // Only sends receipt to RT cash register when POS succeeded (or payment is cash)
  const runRtStep = async (receipt: Receipt, posApproved: boolean) => {
    if (
      (receipt.paymentMethod === 'Carta / POS' ||
        receipt.paymentMethod === 'Carta di Credito') &&
      !posApproved
    ) {
      return;
    }

    if (!connections.rt.enabled) {
      setRtStatus('error');
      setRtMessage(
        'Mancato collegamento cassa: Registratore di Cassa (RT) non collegato.'
      );
      return;
    }

    setRtStatus('running');
    setRtMessage('Invio scontrino al Registratore di Cassa...');
    const res = await sendReceiptToRt(connections.rt, receipt, storeSettings);
    if (cancelledRef.current) return;

    if (res.ok) {
      setRtStatus('success');
      setRtMessage(res.message);
      window.setTimeout(() => {
        if (!cancelledRef.current) {
          onCompleted(receipt);
        }
      }, 350);
    } else {
      setRtStatus('error');
      setRtMessage(res.message);
    }
  };

  const runPosStep = async (currentJob: PendingDispatchJob) => {
    const isCard =
      currentJob.paymentMethod === 'Carta / POS' ||
      currentJob.paymentMethod === 'Carta di Credito';

    if (!isCard) {
      setPosStatus('skipped');
      await runRtStep(currentJob.receiptDraft, true);
      return;
    }

    const activePos =
      currentJob.paymentMethod === 'Carta di Credito'
        ? connections.posCreditCard
        : connections.posBancomat;

    if (!activePos.enabled) {
      setPosStatus('error');
      setPosMessage(
        `Mancato collegamento cassa: terminale ${currentJob.paymentMethod} non collegato.`
      );
      return;
    }

    setPosStatus('running');
    setPosMessage(
      `Invio ${formatCurrency(currentJob.receiptDraft.totalGross)} al terminale ${
        activePos.terminalId || currentJob.paymentMethod
      }...`
    );

    const res = await sendPosPaymentRequest(
      activePos,
      currentJob.receiptDraft.totalGross,
      currentJob.paymentMethod,
      currentJob.receiptDraft.progressiveNumber
    );
    if (cancelledRef.current) return;

    if (res.ok) {
      setPosStatus('success');
      setPosMessage(res.message);
      await runRtStep(currentJob.receiptDraft, true);
    } else {
      setPosStatus('error');
      setPosMessage(res.message);
    }
  };

  useEffect(() => {
    cancelledRef.current = false;
    if (!job) {
      setPosStatus('idle');
      setPosMessage('');
      setRtStatus('idle');
      setRtMessage('');
      return;
    }

    setPosStatus('idle');
    setRtStatus('idle');
    setPosMessage('');
    setRtMessage('');
    void runPosStep(job);

    return () => {
      cancelledRef.current = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job]);

  if (!job) return null;

  const hasError = posStatus === 'error' || rtStatus === 'error';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dispatch-modal-title"
    >
      <div className="w-full max-w-md bg-white rounded-2xl border border-stone-200 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-stone-200 bg-stone-50">
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                hasError
                  ? 'bg-red-100 text-red-700'
                  : 'bg-orange-100 text-orange-800'
              }`}
            >
              {hasError ? (
                <AlertTriangle className="w-5 h-5" />
              ) : (
                <CreditCard className="w-5 h-5" />
              )}
            </div>
            <div>
              <h2 id="dispatch-modal-title" className="text-lg font-bold text-stone-900">
                Invio Pagamento e Cassa
              </h2>
              <p className="text-xs text-stone-500 font-mono-num">
                {job.paymentMethod} · {formatCurrency(job.receiptDraft.totalGross)}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              cancelledRef.current = true;
              onCancel(hasError);
            }}
            aria-label="Chiudi e lascia scontrino aperto"
            className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-stone-500 hover:bg-stone-200/70 hover:text-stone-900"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {hasError && (
            <div
              role="alert"
              className="rounded-xl border border-red-300 bg-red-50 p-3.5 flex items-start gap-2.5 text-red-900"
            >
              <AlertTriangle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-extrabold">Mancato collegamento cassa.</p>
                <p className="text-xs text-red-800 mt-0.5">
                  Lo scontrino non è stato chiuso. Verifica il collegamento del{' '}
                  {posStatus === 'error' ? 'terminale POS' : 'Registratore di Cassa (RT)'}{' '}
                  e riprova.
                </p>
              </div>
            </div>
          )}

          {isCardPayment && (
            <div
              className={`rounded-xl border p-4 flex items-start gap-3 ${
                posStatus === 'error'
                  ? 'border-red-200 bg-red-50'
                  : posStatus === 'success'
                  ? 'border-emerald-200 bg-emerald-50'
                  : 'border-stone-200 bg-stone-50'
              }`}
            >
              <div className="mt-0.5 shrink-0">
                {posStatus === 'running' && (
                  <Loader2 className="w-5 h-5 text-orange-700 animate-spin" />
                )}
                {posStatus === 'success' && (
                  <CheckCircle2 className="w-5 h-5 text-emerald-700" />
                )}
                {posStatus === 'error' && (
                  <AlertTriangle className="w-5 h-5 text-red-700" />
                )}
                {posStatus === 'idle' && (
                  <CreditCard className="w-5 h-5 text-stone-400" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-stone-900">
                  Terminale {job.paymentMethod}
                </p>
                <p className="text-xs text-stone-600 mt-0.5 break-words">
                  {posMessage || 'In attesa...'}
                </p>
              </div>
            </div>
          )}

          <div
            className={`rounded-xl border p-4 flex items-start gap-3 ${
              rtStatus === 'error'
                ? 'border-red-200 bg-red-50'
                : rtStatus === 'success'
                ? 'border-emerald-200 bg-emerald-50'
                : 'border-stone-200 bg-stone-50'
            }`}
          >
            <div className="mt-0.5 shrink-0">
              {rtStatus === 'running' && (
                <Loader2 className="w-5 h-5 text-orange-700 animate-spin" />
              )}
              {rtStatus === 'success' && (
                <CheckCircle2 className="w-5 h-5 text-emerald-700" />
              )}
              {rtStatus === 'error' && (
                <AlertTriangle className="w-5 h-5 text-red-700" />
              )}
              {rtStatus === 'idle' && <Printer className="w-5 h-5 text-stone-400" />}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-stone-900">
                Registratore di Cassa (RT)
              </p>
              <p className="text-xs text-stone-600 mt-0.5 break-words">
                {rtMessage ||
                  (posStatus === 'error'
                    ? 'Scontrino NON inviato: mancato collegamento cassa POS.'
                    : posStatus === 'running'
                    ? 'Invio solo dopo esito positivo del POS.'
                    : 'Pronto per invio scontrino')}
              </p>
            </div>
          </div>

          {hasError && (
            <div className="pt-2 space-y-2.5">
              {posStatus === 'error' && (
                <button
                  type="button"
                  onClick={() => void runPosStep(job)}
                  className="w-full h-12 px-4 rounded-xl bg-orange-700 hover:bg-orange-800 text-white text-sm font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>Riprova Pagamento POS</span>
                </button>
              )}

              {rtStatus === 'error' && (
                <button
                  type="button"
                  onClick={() => void runRtStep(job.receiptDraft, true)}
                  className="w-full h-12 px-4 rounded-xl bg-orange-700 hover:bg-orange-800 text-white text-sm font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>Riprova Invio a Cassa RT</span>
                </button>
              )}

              {onOpenSettings && (
                <button
                  type="button"
                  onClick={() => {
                    cancelledRef.current = true;
                    onCancel(true);
                    onOpenSettings();
                  }}
                  className="w-full h-11 px-4 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-stone-800 text-xs font-bold flex items-center justify-center gap-2"
                >
                  <Settings className="w-4 h-4 text-orange-700" />
                  <span>Configura Collegamento POS e RT</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  cancelledRef.current = true;
                  onCancel(true);
                }}
                className="w-full h-10 rounded-xl text-xs font-semibold text-stone-600 hover:bg-stone-100"
              >
                Annulla (Lascia Scontrino Aperto)
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
