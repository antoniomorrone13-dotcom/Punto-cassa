import React, { useEffect, useState } from 'react';
import { Banknote, Check, Delete, X } from 'lucide-react';
import { formatCurrency, roundCurrency } from '../utils/posCalculations';

interface CashPaymentModalProps {
  isOpen: boolean;
  totalGross: number;
  onConfirm: (cashReceived: number, changeGiven: number) => void;
  onClose: () => void;
}

const CASH_BILLS = [5, 10, 20, 50];

export const CashPaymentModal: React.FC<CashPaymentModalProps> = ({
  isOpen,
  totalGross,
  onConfirm,
  onClose,
}) => {
  const [inputStr, setInputStr] = useState<string>('');

  useEffect(() => {
    if (isOpen) {
      setInputStr('');
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const normalized = inputStr.replace(',', '.');
  const cashReceived = normalized ? roundCurrency(parseFloat(normalized) || 0) : 0;
  const changeGiven = roundCurrency(Math.max(0, cashReceived - totalGross));
  const isSufficient = cashReceived >= totalGross && totalGross >= 0;
  const missingAmount = roundCurrency(Math.max(0, totalGross - cashReceived));

  const handleDigit = (char: string) => {
    setInputStr((prev) => {
      if (char === ',') {
        if (prev.includes(',')) return prev;
        return prev === '' ? '0,' : prev + ',';
      }
      if (prev.includes(',')) {
        const [, dec] = prev.split(',');
        if (dec && dec.length >= 2) return prev;
      }
      if (prev.length >= 7) return prev;
      if (prev === '0') return char;
      return prev + char;
    });
  };

  const handleBackspace = () => {
    setInputStr((prev) => prev.slice(0, -1));
  };

  const handleClear = () => {
    setInputStr('');
  };

  const handleBillSelect = (amount: number) => {
    setInputStr(amount.toFixed(2).replace('.', ','));
  };

  const handleExact = () => {
    setInputStr(totalGross.toFixed(2).replace('.', ','));
  };

  const handleSubmit = () => {
    if (!isSufficient) return;
    onConfirm(cashReceived, changeGiven);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/55 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cash-modal-title"
    >
      <div className="w-full max-w-lg bg-white rounded-2xl border border-stone-200 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-stone-200 bg-stone-50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-800 flex items-center justify-center">
              <Banknote className="w-5 h-5" />
            </div>
            <div>
              <h2 id="cash-modal-title" className="text-lg font-bold text-stone-900">
                Incasso Contanti
              </h2>
              <p className="text-xs text-stone-500">
                Seleziona un taglio rapido o digita l&apos;importo ricevuto
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi incasso contanti"
            className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-stone-500 hover:bg-stone-200/70 hover:text-stone-900 active:scale-95 transition-all"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Totals & Change banner */}
        <div className="px-6 py-4 bg-stone-900 text-white grid grid-cols-3 gap-3 items-center">
          <div>
            <span className="block text-xs text-stone-400">Da Pagare</span>
            <span className="font-mono-num text-xl font-bold text-white">
              {formatCurrency(totalGross)}
            </span>
          </div>
          <div>
            <span className="block text-xs text-stone-400">Ricevuto</span>
            <span className="font-mono-num text-2xl font-bold text-orange-300">
              {inputStr ? `€ ${inputStr}` : formatCurrency(0)}
            </span>
          </div>
          <div className="text-right">
            <span className="block text-xs text-stone-400">
              {isSufficient ? 'Resto da dare' : 'Mancano'}
            </span>
            <span
              className={`font-mono-num text-2xl font-extrabold ${
                isSufficient ? 'text-emerald-400' : 'text-amber-400'
              }`}
            >
              {isSufficient ? formatCurrency(changeGiven) : formatCurrency(missingAmount)}
            </span>
          </div>
        </div>

        {/* Quick cash denominations */}
        <div className="px-6 pt-4 pb-2">
          <div className="grid grid-cols-5 gap-2">
            <button
              type="button"
              onClick={handleExact}
              className="h-12 rounded-xl border border-emerald-600 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-bold active:scale-[0.97] transition-all"
            >
              Esatto
            </button>
            {CASH_BILLS.map((bill) => (
              <button
                key={bill}
                type="button"
                onClick={() => handleBillSelect(bill)}
                className={`h-12 rounded-xl border text-base font-bold font-mono-num active:scale-[0.97] transition-all ${
                  cashReceived === bill
                    ? 'bg-emerald-700 border-emerald-700 text-white'
                    : 'bg-stone-50 border-stone-200 text-stone-900 hover:bg-stone-100'
                }`}
              >
                € {bill}
              </button>
            ))}
          </div>
        </div>

        {/* Keypad */}
        <div className="p-6 pt-3">
          <div className="grid grid-cols-3 gap-2.5">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
              <button
                key={digit}
                type="button"
                onClick={() => handleDigit(digit)}
                className="h-14 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-900 text-2xl font-bold font-mono-num active:scale-[0.97] transition-all"
              >
                {digit}
              </button>
            ))}
            <button
              type="button"
              onClick={handleClear}
              className="h-14 rounded-xl bg-stone-200/80 hover:bg-stone-300 text-stone-700 text-base font-bold active:scale-[0.97] transition-all"
            >
              Canc
            </button>
            <button
              type="button"
              onClick={() => handleDigit('0')}
              className="h-14 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-900 text-2xl font-bold font-mono-num active:scale-[0.97] transition-all"
            >
              0
            </button>
            <button
              type="button"
              onClick={() => handleDigit(',')}
              className="h-14 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-900 text-2xl font-bold font-mono-num active:scale-[0.97] transition-all"
            >
              ,
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2.5 mt-3">
            <button
              type="button"
              onClick={handleBackspace}
              className="h-14 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-stone-700 font-semibold flex items-center justify-center gap-2 active:scale-[0.97] transition-all"
            >
              <Delete className="w-5 h-5" />
              <span>Indietro</span>
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              disabled={!isSufficient}
              className="col-span-2 h-14 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:bg-stone-300 disabled:text-stone-500 text-white text-lg font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
            >
              <Check className="w-5 h-5" />
              <span>Conferma Incasso</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
