import React, { useMemo, useState } from 'react';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  Ban,
  Banknote,
  Calendar,
  CheckCircle2,
  CreditCard,
  Eye,
  History,
  Loader2,
  Lock,
  LockOpen,
  Plus,
  Printer,
  Receipt as ReceiptIcon,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import {
  ActiveCashSessionSummary,
  CashSession,
  Receipt,
  StoreSettings,
  VatRate,
} from '../types/pos';
import {
  formatCurrency,
  formatDateTime,
  formatTime,
  getLocalDateKey,
  isSameLocalDate,
  roundCurrency,
} from '../utils/posCalculations';

interface HistoryClosureViewProps {
  receipts: Receipt[];
  storeSettings: StoreSettings;
  activeSession: ActiveCashSessionSummary | null;
  closedSessions: CashSession[];
  isClosingSession: boolean;
  sessionError: string | null;
  onOpenCashModal: () => void;
  onOpenMovementModal: () => void;
  onCloseCashSession: (
    sessionId: string,
    totaleContantiContati: number,
    noteChiusura: string
  ) => Promise<void>;
  onVoidReceipt: (receiptId: string) => void;
  onInspectReceipt: (receipt: Receipt) => void;
  onRefreshData?: () => void;
  isRefreshing?: boolean;
}

export const HistoryClosureView: React.FC<HistoryClosureViewProps> = ({
  receipts,
  storeSettings,
  activeSession,
  closedSessions,
  isClosingSession,
  sessionError,
  onOpenCashModal,
  onOpenMovementModal,
  onCloseCashSession,
  onVoidReceipt,
  onInspectReceipt,
  onRefreshData,
  isRefreshing = false,
}) => {
  const [selectedDate, setSelectedDate] = useState<string>(() => getLocalDateKey());
  const [statusFilter, setStatusFilter] = useState<'all' | 'completed' | 'voided'>('all');
  const [confirmVoidId, setConfirmVoidId] = useState<string | null>(null);
  const [showPrintableClosure, setShowPrintableClosure] = useState<boolean>(false);

  // Z-Closure physical cash count inputs
  const [countedCashInput, setCountedCashInput] = useState<string>('');
  const [closingNotes, setClosingNotes] = useState<string>('');
  const [closingLocalError, setClosingLocalError] = useState<string | null>(null);
  const [lastClosedBanner, setLastClosedBanner] = useState<string | null>(null);

  const dayReceipts = useMemo(() => {
    return receipts
      .filter((r) => isSameLocalDate(r.timestamp, selectedDate))
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }, [receipts, selectedDate]);

  const filteredReceipts = useMemo(() => {
    if (statusFilter === 'all') return dayReceipts;
    return dayReceipts.filter((r) => r.status === statusFilter);
  }, [dayReceipts, statusFilter]);

  const summary = useMemo(() => {
    const valid = dayReceipts.filter((r) => r.status === 'completed');
    const voided = dayReceipts.filter((r) => r.status === 'voided');

    let totalGross = 0;
    let totalDiscounts = 0;
    let cashTotal = 0;
    let cashCount = 0;
    let posTotal = 0;
    let posCount = 0;
    let creditCardTotal = 0;
    let creditCardCount = 0;

    const vatTotals: Record<VatRate, { net: number; vat: number; gross: number }> = {
      4: { net: 0, vat: 0, gross: 0 },
      10: { net: 0, vat: 0, gross: 0 },
      22: { net: 0, vat: 0, gross: 0 },
    };

    for (const r of valid) {
      totalGross = roundCurrency(totalGross + r.totalGross);
      totalDiscounts = roundCurrency(totalDiscounts + r.discountAmount);

      if (r.paymentMethod === 'Contanti') {
        cashTotal = roundCurrency(cashTotal + r.totalGross);
        cashCount += 1;
      } else if (r.paymentMethod === 'Carta di Credito') {
        creditCardTotal = roundCurrency(creditCardTotal + r.totalGross);
        creditCardCount += 1;
      } else {
        posTotal = roundCurrency(posTotal + r.totalGross);
        posCount += 1;
      }

      for (const row of r.vatBreakdown || []) {
        const bucket = vatTotals[row.rate];
        if (!bucket) continue;
        bucket.net = roundCurrency(bucket.net + row.net);
        bucket.vat = roundCurrency(bucket.vat + row.vat);
        bucket.gross = roundCurrency(bucket.gross + row.gross);
      }
    }

    const cardTotal = roundCurrency(posTotal + creditCardTotal);
    const cardCount = posCount + creditCardCount;
    const isVentilated = storeSettings.vatMode === 'ventilata';
    const totalNet = roundCurrency(vatTotals[4].net + vatTotals[10].net + vatTotals[22].net);
    const totalVat = roundCurrency(vatTotals[4].vat + vatTotals[10].vat + vatTotals[22].vat);
    const voidedTotal = roundCurrency(
      voided.reduce((acc, r) => acc + r.totalGross, 0)
    );

    return {
      validCount: valid.length,
      voidedCount: voided.length,
      voidedTotal,
      totalGross,
      totalNet,
      totalVat,
      totalDiscounts,
      cashTotal,
      cashCount,
      posTotal,
      posCount,
      creditCardTotal,
      creditCardCount,
      cardTotal,
      cardCount,
      vatTotals,
      isVentilated,
    };
  }, [dayReceipts, storeSettings.vatMode]);

  const parsedCountedCash = Number(countedCashInput.replace(',', '.'));
  const hasCountedCashInput =
    countedCashInput.trim() !== '' &&
    Number.isFinite(parsedCountedCash) &&
    parsedCountedCash >= 0;

  const liveDifference = useMemo(() => {
    if (!activeSession || !hasCountedCashInput) return null;
    return roundCurrency(
      parsedCountedCash - activeSession.totaleContantiAtteso
    );
  }, [activeSession, hasCountedCashInput, parsedCountedCash]);

  const handleConfirmClosure = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSession) return;
    if (!hasCountedCashInput) {
      setClosingLocalError(
        'Inserisci i contanti contati fisicamente nel cassetto prima di confermare.'
      );
      return;
    }

    setClosingLocalError(null);
    setLastClosedBanner(null);

    try {
      await onCloseCashSession(
        activeSession.session.id,
        roundCurrency(parsedCountedCash),
        closingNotes.trim()
      );
      setCountedCashInput('');
      setClosingNotes('');
      setLastClosedBanner(
        'Chiusura giornaliera registrata con successo e salvata nello storico.'
      );
    } catch {
      // handled by sessionError prop
    }
  };

  const handlePrintClosure = () => {
    setShowPrintableClosure(true);
    setTimeout(() => {
      window.print();
    }, 80);
  };

  const formattedDateLabel = new Date(`${selectedDate}T12:00:00`).toLocaleDateString('it-IT', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });

  return (
    <div className="flex-1 overflow-y-auto pos-scroll p-4 lg:p-6 max-w-[1440px] w-full mx-auto space-y-6">
      {/* Top header & date selector */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-stone-900 tracking-tight">
            Storico Scontrini e Chiusura Giornaliera
          </h1>
          <p className="text-sm text-stone-500 capitalize mt-0.5">{formattedDateLabel}</p>
        </div>

        <div className="flex items-center gap-3">
          {onRefreshData && (
            <button
              type="button"
              onClick={onRefreshData}
              disabled={isRefreshing}
              className="h-11 px-4 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 disabled:opacity-60 text-sm font-bold text-stone-800 flex items-center gap-2 whitespace-nowrap shrink-0 active:scale-[0.98] transition-all"
            >
              <RefreshCw
                className={`w-4 h-4 text-orange-700 ${
                  isRefreshing ? 'animate-spin' : ''
                }`}
              />
              <span>{isRefreshing ? 'Allineamento...' : 'Allinea'}</span>
            </button>
          )}
          <div className="relative flex items-center">
            <Calendar className="w-4 h-4 text-stone-500 absolute left-3.5 pointer-events-none" />
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => {
                if (e.target.value) setSelectedDate(e.target.value);
              }}
              aria-label="Seleziona data"
              className="h-11 pl-10 pr-3 rounded-xl border border-stone-300 bg-white text-sm font-semibold font-mono-num text-stone-800 focus:outline-none focus:ring-2 focus:ring-orange-600"
            />
          </div>
          {selectedDate !== getLocalDateKey() && (
            <button
              type="button"
              onClick={() => setSelectedDate(getLocalDateKey())}
              className="h-11 px-4 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-sm font-semibold text-stone-700 flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Oggi</span>
            </button>
          )}
        </div>
      </div>

      {lastClosedBanner && (
        <div className="p-4 rounded-2xl border border-emerald-200 bg-emerald-50 flex items-center gap-3 text-sm font-bold text-emerald-900">
          <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
          <span>{lastClosedBanner}</span>
        </div>
      )}

      {/* Sessione Cassa Attiva & Chiusura Giornaliera (Report Z) */}
      <section className="bg-white rounded-2xl border border-stone-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-stone-200 bg-stone-50/70 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                activeSession
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-amber-100 text-amber-800'
              }`}
            >
              {activeSession ? (
                <LockOpen className="w-5 h-5" />
              ) : (
                <Lock className="w-5 h-5" />
              )}
            </div>
            <div>
              <h2 className="text-base font-extrabold text-stone-900">
                {activeSession
                  ? `Sessione Cassa #${activeSession.session.id.length > 10 ? activeSession.session.id.slice(0, 8).toUpperCase() : activeSession.session.id} · Aperta`
                  : 'Nessuna Sessione Cassa Aperta'}
              </h2>
              <p className="text-xs text-stone-500 font-mono-num">
                {activeSession
                  ? `Aperta il ${formatDateTime(activeSession.session.aperturaOra)} · Fondo iniziale ${formatCurrency(activeSession.session.fondoIniziale)}`
                  : 'Apri la cassa con il fondo iniziale per iniziare a registrare vendite e movimenti'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {activeSession ? (
              <button
                type="button"
                onClick={onOpenMovementModal}
                className="h-10 px-4 rounded-xl border border-stone-300 bg-white hover:bg-stone-100 text-stone-800 text-xs font-bold flex items-center gap-1.5 active:scale-[0.98] transition-all whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4 text-orange-700" />
                <span>Entrata / Uscita Cassa</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenCashModal}
                className="h-10 px-4 rounded-xl bg-orange-700 hover:bg-orange-800 text-white text-xs font-extrabold flex items-center gap-2 active:scale-[0.98] transition-all whitespace-nowrap shrink-0"
              >
                <LockOpen className="w-4 h-4" />
                <span>Apri Cassa Giornaliera</span>
              </button>
            )}
          </div>
        </div>

        {activeSession && (
          <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Calcolo automatico contanti attesi + carta + movimenti */}
            <div className="lg:col-span-7 space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-xl border border-stone-200 bg-stone-50 p-3.5">
                  <span className="text-[11px] font-bold text-stone-500 uppercase">
                    Fondo Iniziale
                  </span>
                  <p className="mt-1 text-lg font-extrabold font-mono-num text-stone-900">
                    {formatCurrency(activeSession.session.fondoIniziale)}
                  </p>
                </div>

                <div className="rounded-xl border border-stone-200 bg-stone-50 p-3.5">
                  <span className="text-[11px] font-bold text-stone-500 uppercase">
                    Vendite + Entrate Contanti
                  </span>
                  <p className="mt-1 text-lg font-extrabold font-mono-num text-emerald-700">
                    +
                    {formatCurrency(
                      roundCurrency(
                        activeSession.venditeContanti +
                          activeSession.entrateContanti
                      )
                    )}
                  </p>
                </div>

                <div className="rounded-xl border border-stone-200 bg-stone-50 p-3.5">
                  <span className="text-[11px] font-bold text-stone-500 uppercase">
                    Uscite Contanti
                  </span>
                  <p className="mt-1 text-lg font-extrabold font-mono-num text-red-700">
                    -{formatCurrency(activeSession.usciteContanti)}
                  </p>
                </div>

                <div className="rounded-xl border border-orange-200 bg-orange-50/70 p-3.5">
                  <span className="text-[11px] font-bold text-orange-800 uppercase">
                    Contanti Attesi
                  </span>
                  <p className="mt-1 text-lg font-extrabold font-mono-num text-stone-900">
                    {formatCurrency(activeSession.totaleContantiAtteso)}
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-stone-200 p-4 flex flex-wrap items-center justify-between gap-3 bg-white">
                <div>
                  <span className="text-xs font-bold text-stone-500">
                    Totale Incassato con Carta / Elettronico (Sessione Attiva)
                  </span>
                  <p className="text-xs text-stone-500 font-mono-num mt-0.5">
                    Carta / POS: {formatCurrency(activeSession.totalePos)} · Carta di
                    Credito: {formatCurrency(activeSession.totaleCartaCredito)}
                  </p>
                </div>
                <span className="text-xl font-extrabold font-mono-num text-stone-900">
                  {formatCurrency(activeSession.totaleCarta)}
                </span>
              </div>

              {/* Movimenti della sessione attiva */}
              <div className="rounded-xl border border-stone-200 overflow-hidden">
                <div className="px-4 py-2.5 bg-stone-50 border-b border-stone-200 flex items-center justify-between">
                  <span className="text-xs font-bold text-stone-700 uppercase tracking-wider">
                    Movimenti Sessione #{activeSession.session.id.length > 10 ? activeSession.session.id.slice(0, 8).toUpperCase() : activeSession.session.id} (
                    {activeSession.movimenti.length})
                  </span>
                  <span className="text-[11px] text-stone-500 font-mono-num">
                    sessione_id: {activeSession.session.id.length > 10 ? activeSession.session.id.slice(0, 8).toUpperCase() : activeSession.session.id}
                  </span>
                </div>

                {activeSession.movimenti.length === 0 ? (
                  <p className="p-4 text-xs text-stone-500 text-center">
                    Nessun movimento registrato in questa sessione.
                  </p>
                ) : (
                  <div className="max-h-60 overflow-y-auto pos-scroll divide-y divide-stone-100">
                    {activeSession.movimenti.map((mov) => {
                      const isOut = mov.tipo === 'uscita';
                      return (
                        <div
                          key={mov.id}
                          className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            {isOut ? (
                              <ArrowUpCircle className="w-4 h-4 text-red-600 shrink-0" />
                            ) : (
                              <ArrowDownCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                            )}
                            <div className="min-w-0">
                              <p className="font-bold text-stone-900 truncate">
                                {mov.descrizione}
                              </p>
                              <p className="text-[11px] text-stone-500 font-mono-num">
                                {formatTime(mov.createdAt)} · {mov.tipo.toUpperCase()} ·{' '}
                                {mov.metodoPagamento}
                              </p>
                            </div>
                          </div>
                          <span
                            className={`font-mono-num text-sm font-extrabold shrink-0 ${
                              isOut ? 'text-red-700' : 'text-emerald-700'
                            }`}
                          >
                            {isOut ? '-' : '+'}
                            {formatCurrency(mov.importo)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Form Chiusura Cassa / Conteggio Cassetto */}
            <form
              onSubmit={handleConfirmClosure}
              className="lg:col-span-5 rounded-2xl border border-stone-200 bg-stone-50/80 p-5 space-y-4 flex flex-col justify-between"
            >
              <div className="space-y-4">
                <div>
                  <h3 className="text-sm font-extrabold text-stone-900">
                    Chiusura Cassetto (Report Z)
                  </h3>
                  <p className="text-xs text-stone-500 mt-0.5">
                    Conta i contanti fisici nel cassetto e verifica eventuali ammanchi o eccedenze.
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="counted-cash-input"
                    className="block text-xs font-bold text-stone-700 mb-1.5"
                  >
                    Contanti Contati nel Cassetto (€)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="counted-cash-input"
                      type="text"
                      inputMode="decimal"
                      value={countedCashInput}
                      onChange={(e) => {
                        setCountedCashInput(e.target.value);
                        setClosingLocalError(null);
                      }}
                      placeholder={activeSession.totaleContantiAtteso.toFixed(2)}
                      className="flex-1 h-12 px-3.5 rounded-xl border border-stone-300 bg-white text-xl font-extrabold font-mono-num text-stone-900 focus:outline-none focus:ring-2 focus:ring-orange-600"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setCountedCashInput(
                          activeSession.totaleContantiAtteso.toFixed(2)
                        );
                        setClosingLocalError(null);
                      }}
                      className="h-12 px-3 rounded-xl border border-stone-300 bg-white hover:bg-stone-100 text-xs font-bold text-stone-700 whitespace-nowrap shrink-0"
                    >
                      Pari
                    </button>
                  </div>
                </div>

                {/* Differenza in tempo reale */}
                <div
                  className={`rounded-xl border p-3.5 ${
                    liveDifference === null
                      ? 'border-stone-200 bg-white'
                      : liveDifference < 0
                      ? 'border-red-300 bg-red-50'
                      : liveDifference > 0
                      ? 'border-amber-300 bg-amber-50'
                      : 'border-emerald-300 bg-emerald-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-stone-700">
                      Differenza in Tempo Reale
                    </span>
                    <span
                      className={`font-mono-num text-lg font-extrabold ${
                        liveDifference === null
                          ? 'text-stone-400'
                          : liveDifference < 0
                          ? 'text-red-700'
                          : liveDifference > 0
                          ? 'text-amber-800'
                          : 'text-emerald-700'
                      }`}
                    >
                      {liveDifference === null
                        ? '—'
                        : `${liveDifference > 0 ? '+' : ''}${formatCurrency(
                            liveDifference
                          )}`}
                    </span>
                  </div>
                  <p className="text-[11px] font-semibold text-stone-600 mt-1">
                    {liveDifference === null
                      ? 'Inserisci i contanti contati per calcolare ammanco o eccedenza.'
                      : liveDifference < 0
                      ? `Ammanco rilevato di ${formatCurrency(
                          Math.abs(liveDifference)
                        )} rispetto ai contanti attesi.`
                      : liveDifference > 0
                      ? `Eccedenza rilevata di ${formatCurrency(
                          liveDifference
                        )} rispetto ai contanti attesi.`
                      : 'Cassetto in perfetto pareggio.'}
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="closing-notes-input"
                    className="block text-xs font-bold text-stone-700 mb-1.5"
                  >
                    Note di Chiusura (opzionale)
                  </label>
                  <textarea
                    id="closing-notes-input"
                    rows={2}
                    value={closingNotes}
                    onChange={(e) => setClosingNotes(e.target.value)}
                    maxLength={500}
                    placeholder="Eventuali annotazioni su turno o differenze..."
                    className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 bg-white text-sm text-stone-900 focus:outline-none focus:ring-2 focus:ring-orange-600 resize-none"
                  />
                </div>

                {(closingLocalError || sessionError) && (
                  <div className="p-3 rounded-xl border border-red-200 bg-red-50 text-xs font-semibold text-red-700">
                    {closingLocalError || sessionError}
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={isClosingSession || !hasCountedCashInput}
                className="w-full h-13 px-4 rounded-xl bg-stone-900 hover:bg-stone-800 disabled:bg-stone-300 disabled:text-stone-500 text-white text-sm font-extrabold flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
              >
                {isClosingSession ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Lock className="w-4 h-4" />
                )}
                <span>
                  {isClosingSession ? 'Salvataggio...' : 'Conferma Chiusura'}
                </span>
              </button>
            </form>
          </div>
        )}
      </section>

      {/* KPI summary row (daily receipts) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-stone-200 p-5">
          <span className="text-xs font-semibold text-stone-500">Totale Netto Incassato</span>
          <div className="mt-1.5 text-2xl sm:text-3xl font-extrabold font-mono-num text-stone-900">
            {formatCurrency(summary.totalGross)}
          </div>
          <p className="mt-1 text-xs text-stone-500">
            {summary.validCount} scontrini validi · {summary.voidedCount} annullati
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-stone-200 p-5">
          <span className="text-xs font-semibold text-stone-500">Incasso Contanti</span>
          <div className="mt-1.5 text-2xl sm:text-3xl font-extrabold font-mono-num text-emerald-700">
            {formatCurrency(summary.cashTotal)}
          </div>
          <p className="mt-1 text-xs text-stone-500">{summary.cashCount} operazioni</p>
        </div>

        <div className="bg-white rounded-2xl border border-stone-200 p-5">
          <span className="text-xs font-semibold text-stone-500">Incasso POS / Carte</span>
          <div className="mt-1.5 text-2xl sm:text-3xl font-extrabold font-mono-num text-stone-900">
            {formatCurrency(summary.cardTotal)}
          </div>
          <p className="mt-1 text-xs text-stone-500">
            {summary.posCount} POS · {summary.creditCardCount} Carta di Credito
          </p>
        </div>

        {summary.isVentilated ? (
          <div className="bg-white rounded-2xl border border-stone-200 p-5">
            <span className="text-xs font-semibold text-stone-500">Scontrino Medio</span>
            <div className="mt-1.5 text-2xl sm:text-3xl font-extrabold font-mono-num text-orange-700">
              {formatCurrency(
                summary.validCount > 0
                  ? roundCurrency(summary.totalGross / summary.validCount)
                  : 0
              )}
            </div>
            <p className="mt-1 text-xs text-stone-500">
              Regime IVA Ventilata (VI)
            </p>
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-stone-200 p-5">
            <span className="text-xs font-semibold text-stone-500">Totale IVA Scorporata</span>
            <div className="mt-1.5 text-2xl sm:text-3xl font-extrabold font-mono-num text-orange-700">
              {formatCurrency(summary.totalVat)}
            </div>
            <p className="mt-1 text-xs text-stone-500 font-mono-num">
              Imponibile {formatCurrency(summary.totalNet)}
            </p>
          </div>
        )}
      </div>

      {/* Main 2-column split: Receipts table + Z-Closure Report */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Daily Receipts List */}
        <div className="lg:col-span-7 bg-white rounded-2xl border border-stone-200 overflow-hidden">
          <div className="px-5 py-4 border-b border-stone-200 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold text-stone-900">
              Scontrini Emessi ({filteredReceipts.length})
            </h2>

            <div className="flex items-center gap-1 p-1 bg-stone-100 rounded-xl">
              {(
                [
                  { id: 'all', label: 'Tutti' },
                  { id: 'completed', label: 'Validi' },
                  { id: 'voided', label: 'Annullati' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap shrink-0 ${
                    statusFilter === tab.id
                      ? 'bg-white text-stone-900 shadow-xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {filteredReceipts.length === 0 ? (
            <div className="py-16 px-6 text-center">
              <div className="w-12 h-12 rounded-2xl bg-stone-100 text-stone-400 flex items-center justify-center mx-auto mb-3">
                <ReceiptIcon className="w-6 h-6" />
              </div>
              <p className="text-base font-bold text-stone-800">
                Nessuno scontrino trovato
              </p>
              <p className="text-sm text-stone-500 mt-1">
                Gli scontrini emessi nella giornata appariranno qui automaticamente.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-stone-100">
              {filteredReceipts.map((receipt) => {
                const isVoided = receipt.status === 'voided';
                const isConfirming = confirmVoidId === receipt.id;

                return (
                  <div
                    key={receipt.id}
                    className={`px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                      isVoided ? 'bg-red-50/40' : 'hover:bg-stone-50/80'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2.5">
                        <span className="font-mono-num text-sm font-extrabold text-stone-900">
                          #{String(receipt.progressiveNumber).padStart(3, '0')}
                        </span>
                        <span className="text-stone-300">·</span>
                        <span className="font-mono-num text-xs text-stone-500">
                          {formatTime(receipt.timestamp)}
                        </span>
                        <span className="text-stone-300">·</span>
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-stone-700">
                          {receipt.paymentMethod === 'Contanti' ? (
                            <Banknote className="w-3.5 h-3.5 text-emerald-700" />
                          ) : (
                            <CreditCard className="w-3.5 h-3.5 text-stone-600" />
                          )}
                          {receipt.paymentMethod}
                        </span>
                        {isVoided && (
                          <>
                            <span className="text-stone-300">·</span>
                            <span className="text-xs font-bold text-red-700">
                              Annullato
                            </span>
                          </>
                        )}
                      </div>
                      <p className="text-xs text-stone-500 mt-1 truncate">
                        {receipt.items.map((i) => i.name).join(', ')}
                      </p>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
                      <span
                        className={`font-mono-num text-lg font-extrabold mr-1 ${
                          isVoided ? 'line-through text-stone-400' : 'text-stone-900'
                        }`}
                      >
                        {formatCurrency(receipt.totalGross)}
                      </span>

                      <button
                        type="button"
                        onClick={() => onInspectReceipt(receipt)}
                        className="h-10 px-3.5 rounded-xl border border-stone-200 bg-white hover:bg-stone-100 text-stone-700 text-xs font-bold flex items-center gap-1.5 active:scale-[0.97] transition-all"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Dettagli</span>
                      </button>

                      {!isVoided &&
                        (isConfirming ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                onVoidReceipt(receipt.id);
                                setConfirmVoidId(null);
                              }}
                              className="h-10 px-3 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold active:scale-[0.97] transition-all"
                            >
                              Conferma
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmVoidId(null)}
                              className="h-10 px-3 rounded-xl border border-stone-300 bg-white hover:bg-stone-100 text-stone-700 text-xs font-semibold"
                            >
                              No
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmVoidId(receipt.id)}
                            className="h-10 px-3.5 rounded-xl border border-red-200 bg-white hover:bg-red-50 text-red-700 text-xs font-bold flex items-center gap-1.5 active:scale-[0.97] transition-all"
                          >
                            <Ban className="w-3.5 h-3.5" />
                            <span>Annulla</span>
                          </button>
                        ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Chiusura di Cassa (Z-Report) */}
        <div className="lg:col-span-5 bg-white rounded-2xl border border-stone-200 overflow-hidden">
          <div className="px-5 py-4 border-b border-stone-200 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-stone-900">
                Riepilogo Fiscale (Report Z)
              </h2>
              <p className="text-xs text-stone-500">Corrispettivi e metodi di pagamento</p>
            </div>
            <button
              type="button"
              onClick={handlePrintClosure}
              className="h-10 px-4 rounded-xl bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold flex items-center gap-2 active:scale-[0.97] transition-all whitespace-nowrap shrink-0"
            >
              <Printer className="w-4 h-4" />
              <span>Stampa Chiusura</span>
            </button>
          </div>

          <div
            id={showPrintableClosure ? 'printable-area' : undefined}
            className="p-5 space-y-5 bg-white"
          >
            {/* Header only visible in print */}
            <div className="hidden print:block text-center border-b border-dashed border-stone-400 pb-3">
              <p className="font-bold text-base">{storeSettings.storeName}</p>
              <p className="text-xs whitespace-pre-line">{storeSettings.address}</p>
              <p className="text-xs">{storeSettings.vatNumber}</p>
              {storeSettings.phone && <p className="text-xs">{storeSettings.phone}</p>}
              <p className="font-bold text-sm mt-2">CHIUSURA GIORNALIERA</p>
              <p className="text-xs capitalize">{formattedDateLabel}</p>
            </div>

            {/* Payment methods breakdown */}
            <div>
              <h3 className="text-xs font-bold text-stone-500 uppercase tracking-wider mb-2.5">
                Metodi di Pagamento
              </h3>
              <div className="border border-stone-200 rounded-xl divide-y divide-stone-100">
                <div className="px-4 py-3 flex items-center justify-between">
                  <div>
                    <span className="text-sm font-semibold text-stone-900">Contanti</span>
                    <span className="block text-xs text-stone-500">
                      {summary.cashCount} scontrini
                    </span>
                  </div>
                  <span className="font-mono-num text-base font-bold text-stone-900">
                    {formatCurrency(summary.cashTotal)}
                  </span>
                </div>
                <div className="px-4 py-3 flex items-center justify-between">
                  <div>
                    <span className="text-sm font-semibold text-stone-900">Carta / POS</span>
                    <span className="block text-xs text-stone-500">
                      {summary.posCount} scontrini
                    </span>
                  </div>
                  <span className="font-mono-num text-base font-bold text-stone-900">
                    {formatCurrency(summary.posTotal)}
                  </span>
                </div>
                <div className="px-4 py-3 flex items-center justify-between">
                  <div>
                    <span className="text-sm font-semibold text-stone-900">Carta di Credito</span>
                    <span className="block text-xs text-stone-500">
                      {summary.creditCardCount} scontrini
                    </span>
                  </div>
                  <span className="font-mono-num text-base font-bold text-stone-900">
                    {formatCurrency(summary.creditCardTotal)}
                  </span>
                </div>
              </div>
            </div>

            {/* VAT / Corrispettivi summary */}
            {summary.isVentilated ? (
              <div>
                <h3 className="text-xs font-bold text-stone-500 uppercase tracking-wider mb-2.5">
                  Corrispettivi in Ventilazione IVA
                </h3>
                <div className="border border-stone-200 rounded-xl overflow-hidden">
                  <div className="px-4 py-3.5 bg-stone-900 text-white flex items-center justify-between">
                    <div>
                      <span className="block text-xs text-stone-300">
                        Totale Corrispettivi Lordi (VI)
                      </span>
                      <span className="block text-[11px] text-stone-400">
                        D.M. 24/02/1973 · Non ripartiti per aliquota
                      </span>
                    </div>
                    <span className="font-mono-num text-xl font-extrabold text-orange-400">
                      {formatCurrency(summary.totalGross)}
                    </span>
                  </div>
                  <div className="px-4 py-3 bg-stone-50 text-xs text-stone-600">
                    La ripartizione delle aliquote IVA viene eseguita dal commercialista
                    sulla base degli acquisti del periodo.
                  </div>
                </div>
              </div>
            ) : (
              <div>
                <h3 className="text-xs font-bold text-stone-500 uppercase tracking-wider mb-2.5">
                  Riepilogo per Aliquota IVA
                </h3>
                <div className="border border-stone-200 rounded-xl overflow-hidden">
                  <div className="grid grid-cols-4 bg-stone-50 px-4 py-2.5 text-xs font-bold text-stone-600 border-b border-stone-200">
                    <span>Aliquota</span>
                    <span className="text-right">Imponibile</span>
                    <span className="text-right">IVA</span>
                    <span className="text-right">Lordo</span>
                  </div>
                  {([4, 10, 22] as VatRate[]).map((rate) => {
                    const row = summary.vatTotals[rate];
                    return (
                      <div
                        key={rate}
                        className="grid grid-cols-4 px-4 py-3 text-sm border-b border-stone-100 last:border-b-0 font-mono-num"
                      >
                        <span className="font-bold text-stone-900">IVA {rate}%</span>
                        <span className="text-right text-stone-600">
                          {formatCurrency(row.net)}
                        </span>
                        <span className="text-right text-stone-600">
                          {formatCurrency(row.vat)}
                        </span>
                        <span className="text-right font-bold text-stone-900">
                          {formatCurrency(row.gross)}
                        </span>
                      </div>
                    );
                  })}
                  <div className="grid grid-cols-4 px-4 py-3 text-sm bg-stone-900 text-white font-mono-num font-bold">
                    <span>Totale</span>
                    <span className="text-right">{formatCurrency(summary.totalNet)}</span>
                    <span className="text-right">{formatCurrency(summary.totalVat)}</span>
                    <span className="text-right text-orange-400">
                      {formatCurrency(summary.totalGross)}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Adjustments & voids */}
            <div className="border-t border-stone-200 pt-4 space-y-2 text-sm">
              <div className="flex items-center justify-between text-stone-600">
                <span>Sconti concessi</span>
                <span className="font-mono-num font-semibold">
                  {formatCurrency(summary.totalDiscounts)}
                </span>
              </div>
              <div className="flex items-center justify-between text-stone-600">
                <span>Scontrini annullati ({summary.voidedCount})</span>
                <span className="font-mono-num font-semibold text-red-700">
                  {formatCurrency(summary.voidedTotal)}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Storico delle Chiusure Passate */}
      <section className="bg-white rounded-2xl border border-stone-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-stone-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <History className="w-5 h-5 text-orange-700" />
            <div>
              <h2 className="text-base font-extrabold text-stone-900">
                Storico Chiusure Passate ({closedSessions.length})
              </h2>
              <p className="text-xs text-stone-500">
                Sessioni giornaliere archiviate con stato = chiusa
              </p>
            </div>
          </div>
        </div>

        {closedSessions.length === 0 ? (
          <div className="py-12 px-6 text-center">
            <p className="text-sm font-bold text-stone-700">
              Nessuna chiusura giornaliera archiviata
            </p>
            <p className="text-xs text-stone-500 mt-1">
              Quando confermerai una chiusura cassa, i totali e le differenze appariranno qui.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto pos-scroll">
            <table className="w-full text-left border-collapse min-w-[760px]">
              <thead>
                <tr className="border-b border-stone-200 bg-stone-50 text-[11px] font-bold text-stone-500 uppercase tracking-wider">
                  <th className="py-3 px-4">Sessione</th>
                  <th className="py-3 px-4">Apertura → Chiusura</th>
                  <th className="py-3 px-4 text-right">Fondo Iniziale</th>
                  <th className="py-3 px-4 text-right">Contanti Attesi</th>
                  <th className="py-3 px-4 text-right">Contanti Contati</th>
                  <th className="py-3 px-4 text-right">Totale Carta</th>
                  <th className="py-3 px-4 text-right">Differenza</th>
                  <th className="py-3 px-4">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 text-xs">
                {closedSessions.map((s) => {
                  const diff = s.differenza ?? 0;
                  return (
                    <tr key={s.id} className="hover:bg-stone-50/70">
                      <td className="py-3.5 px-4 font-mono-num font-extrabold text-stone-900">
                        #{s.id.length > 10 ? s.id.slice(0, 8).toUpperCase() : s.id}
                      </td>
                      <td className="py-3.5 px-4 font-mono-num text-stone-600">
                        <div>{formatDateTime(s.aperturaOra)}</div>
                        <div className="text-[11px] text-stone-400">
                          → {s.chiusuraOra ? formatDateTime(s.chiusuraOra) : '—'}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-num font-semibold text-stone-700">
                        {formatCurrency(s.fondoIniziale)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-num font-bold text-stone-900">
                        {formatCurrency(s.totaleContantiAtteso)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-num font-bold text-stone-900">
                        {s.totaleContantiContati !== null
                          ? formatCurrency(s.totaleContantiContati)
                          : '—'}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-num font-bold text-stone-900">
                        {formatCurrency(s.totaleCarta)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-num font-extrabold">
                        <span
                          className={
                            diff < 0
                              ? 'text-red-700'
                              : diff > 0
                              ? 'text-amber-800'
                              : 'text-emerald-700'
                          }
                        >
                          {diff > 0 ? '+' : ''}
                          {formatCurrency(diff)}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-stone-600 max-w-[220px] truncate">
                        {s.noteChiusura || '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
