import React, { useEffect, useState } from 'react';
import { MessageSquarePlus, Trash2, X } from 'lucide-react';
import { QUICK_NOTES } from '../data/initialProducts';
import { CartItem } from '../types/pos';
import { formatWeightOrQty } from '../utils/posCalculations';

interface NoteModalProps {
  item: CartItem | null;
  onSave: (lineId: string, notes: string[]) => void;
  onClose: () => void;
}

export const NoteModal: React.FC<NoteModalProps> = ({ item, onSave, onClose }) => {
  const [selectedNotes, setSelectedNotes] = useState<string[]>([]);
  const [customNote, setCustomNote] = useState<string>('');

  useEffect(() => {
    if (item) {
      const presets = item.notes.filter((n) => QUICK_NOTES.includes(n));
      const custom = item.notes.filter((n) => !QUICK_NOTES.includes(n)).join(', ');
      setSelectedNotes(presets);
      setCustomNote(custom);
    }
  }, [item]);

  if (!item) return null;

  const togglePreset = (note: string) => {
    setSelectedNotes((prev) =>
      prev.includes(note) ? prev.filter((n) => n !== note) : [...prev, note]
    );
  };

  const handleSave = () => {
    const trimmedCustom = customNote.trim();
    const finalNotes = trimmedCustom
      ? [...selectedNotes, trimmedCustom]
      : [...selectedNotes];
    onSave(item.lineId, finalNotes);
  };

  const handleClearAll = () => {
    onSave(item.lineId, []);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/55 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="note-modal-title"
    >
      <div className="w-full max-w-lg bg-white rounded-2xl border border-stone-200 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-stone-200 bg-stone-50">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
              <MessageSquarePlus className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 id="note-modal-title" className="text-lg font-bold text-stone-900 truncate">
                Note Laboratorio
              </h2>
              <p className="text-xs text-stone-500 truncate">
                {item.name} · {formatWeightOrQty(item.unit, item.quantityOrGrams)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi note"
            className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-stone-500 hover:bg-stone-200/70 hover:text-stone-900 active:scale-95 transition-all"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          <div>
            <p className="text-sm font-semibold text-stone-700 mb-2.5">
              Seleziona istruzioni rapide
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              {QUICK_NOTES.map((note) => {
                const isSelected = selectedNotes.includes(note);
                return (
                  <button
                    key={note}
                    type="button"
                    onClick={() => togglePreset(note)}
                    className={`min-h-[48px] px-4 py-2.5 rounded-xl border text-sm font-semibold text-left transition-all active:scale-[0.98] ${
                      isSelected
                        ? 'bg-orange-700 border-orange-700 text-white'
                        : 'bg-stone-50 border-stone-200 text-stone-800 hover:bg-stone-100'
                    }`}
                  >
                    {note}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label
              htmlFor="custom-note-input"
              className="block text-sm font-semibold text-stone-700 mb-2"
            >
              Nota personalizzata
            </label>
            <input
              id="custom-note-input"
              type="text"
              value={customNote}
              onChange={(e) => setCustomNote(e.target.value)}
              placeholder="Es. metà con origano, incartata singola..."
              className="w-full h-12 px-4 rounded-xl border border-stone-300 bg-white text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-orange-600 focus:border-orange-600"
            />
          </div>

          <div className="flex items-center gap-3 pt-1">
            <button
              type="button"
              onClick={handleClearAll}
              className="h-13 px-4 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-stone-700 font-semibold flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
            >
              <Trash2 className="w-4 h-4" />
              <span>Rimuovi</span>
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="flex-1 h-13 rounded-xl bg-orange-700 hover:bg-orange-800 text-white text-base font-bold active:scale-[0.98] transition-all"
            >
              Salva Nota
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
