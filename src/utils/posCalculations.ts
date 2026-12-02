import {
  CartItem,
  DiscountConfig,
  SaleUnit,
  VatBreakdownRow,
  VatMode,
  VatRate,
  VentilationPurchases,
} from '../types/pos';

export function roundCurrency(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function roundTo5Cents(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return roundCurrency(Math.round((value + Number.EPSILON) * 20) / 20);
}

export function calculateLineTotal(
  unit: SaleUnit,
  unitPrice: number,
  quantityOrGrams: number
): number {
  if (unit === 'kg') {
    return roundCurrency((unitPrice * quantityOrGrams) / 1000);
  }
  return roundCurrency(unitPrice * quantityOrGrams);
}

export function calculateVentilationShares(
  purchases: VentilationPurchases
): Record<VatRate, number> {
  const p4 = Math.max(0, purchases[4] || 0);
  const p10 = Math.max(0, purchases[10] || 0);
  const p22 = Math.max(0, purchases[22] || 0);
  const total = p4 + p10 + p22;

  if (total <= 0) {
    return { 4: 35, 10: 55, 22: 10 };
  }

  const s4 = roundCurrency((p4 / total) * 100);
  const s10 = roundCurrency((p10 / total) * 100);
  const s22 = roundCurrency(100 - s4 - s10);

  return { 4: s4, 10: s10, 22: Math.max(0, s22) };
}

export function calculateVentilatedVatBreakdown(
  totalGross: number,
  purchases: VentilationPurchases
): VatBreakdownRow[] {
  const rates: VatRate[] = [4, 10, 22];
  const p4 = Math.max(0, purchases[4] || 0);
  const p10 = Math.max(0, purchases[10] || 0);
  const p22 = Math.max(0, purchases[22] || 0);
  const totalPurchases = p4 + p10 + p22;

  const effectivePurchases: VentilationPurchases =
    totalPurchases > 0 ? { 4: p4, 10: p10, 22: p22 } : { 4: 35, 10: 55, 22: 10 };
  const effectiveSum =
    effectivePurchases[4] + effectivePurchases[10] + effectivePurchases[22];

  const activeRates = rates.filter((r) => effectivePurchases[r] > 0);
  if (totalGross <= 0) {
    return activeRates.map((rate) => ({
      rate,
      sharePercent: roundCurrency((effectivePurchases[rate] / effectiveSum) * 100),
      gross: 0,
      net: 0,
      vat: 0,
    }));
  }

  let remainingGross = totalGross;
  const rows: VatBreakdownRow[] = [];

  activeRates.forEach((rate, index) => {
    const isLast = index === activeRates.length - 1;
    const shareRatio = effectivePurchases[rate] / effectiveSum;
    const sharePercent = roundCurrency(shareRatio * 100);
    const gross = isLast
      ? roundCurrency(remainingGross)
      : roundCurrency(totalGross * shareRatio);

    remainingGross = roundCurrency(remainingGross - gross);

    const net = roundCurrency(gross / (1 + rate / 100));
    const vat = roundCurrency(gross - net);

    rows.push({
      rate,
      sharePercent,
      gross,
      net,
      vat,
    });
  });

  return rows;
}

export function calculateReceiptTotals(
  items: CartItem[],
  discount: DiscountConfig | null,
  vatMode: VatMode = 'ventilata',
  ventilationPurchases: VentilationPurchases = { 4: 3500, 10: 5500, 22: 1000 }
): {
  subtotalGross: number;
  discountAmount: number;
  discountLabel: string | null;
  roundingAdjustment: number;
  totalGross: number;
  vatBreakdown: VatBreakdownRow[];
} {
  const grossByRate: Record<VatRate, number> = { 4: 0, 10: 0, 22: 0 };
  let subtotalGross = 0;

  for (const item of items) {
    const lineTotal = calculateLineTotal(item.unit, item.unitPrice, item.quantityOrGrams);
    subtotalGross = roundCurrency(subtotalGross + lineTotal);
    grossByRate[item.vatRate] = roundCurrency(grossByRate[item.vatRate] + lineTotal);
  }

  let discountAmount = 0;
  let discountLabel: string | null = null;

  if (discount && discount.value > 0 && subtotalGross > 0) {
    if (discount.type === 'percent') {
      const clampedPct = Math.min(100, discount.value);
      discountAmount = roundCurrency((subtotalGross * clampedPct) / 100);
      discountLabel = `Sconto ${clampedPct}%`;
    } else {
      discountAmount = roundCurrency(Math.min(subtotalGross, discount.value));
      discountLabel = `Sconto ${formatCurrency(discountAmount)}`;
    }
  }

  const rawTotalGross = roundCurrency(Math.max(0, subtotalGross - discountAmount));
  const totalGross = roundTo5Cents(rawTotalGross);
  const roundingAdjustment = roundCurrency(totalGross - rawTotalGross);

  if (vatMode === 'ventilata') {
    const vatBreakdown =
      totalGross > 0
        ? calculateVentilatedVatBreakdown(totalGross, ventilationPurchases)
        : [];
    return {
      subtotalGross,
      discountAmount,
      discountLabel,
      roundingAdjustment,
      totalGross,
      vatBreakdown,
    };
  }

  // Analytical mode: distribute discount + 5-cent rounding proportionally across active VAT rates
  const activeRates: VatRate[] = ([4, 10, 22] as VatRate[]).filter(
    (rate) => grossByRate[rate] > 0
  );

  const vatBreakdown: VatBreakdownRow[] = [];
  if (subtotalGross > 0 && activeRates.length > 0) {
    let remainingTotal = totalGross;
    const ratio = totalGross / subtotalGross;

    activeRates.forEach((rate, index) => {
      const isLast = index === activeRates.length - 1;
      const adjustedGross = isLast
        ? roundCurrency(remainingTotal)
        : roundCurrency(grossByRate[rate] * ratio);

      remainingTotal = roundCurrency(remainingTotal - adjustedGross);

      const net = roundCurrency(adjustedGross / (1 + rate / 100));
      const vat = roundCurrency(adjustedGross - net);

      vatBreakdown.push({
        rate,
        gross: adjustedGross,
        net,
        vat,
      });
    });
  }

  return {
    subtotalGross,
    discountAmount,
    discountLabel,
    roundingAdjustment,
    totalGross,
    vatBreakdown,
  };
}

export function formatCurrency(value: number): string {
  return new Intl.NumberFormat('it-IT', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatWeightOrQty(unit: SaleUnit, quantityOrGrams: number): string {
  if (unit === 'kg') {
    if (quantityOrGrams >= 1000) {
      const kg = quantityOrGrams / 1000;
      return `${kg.toLocaleString('it-IT', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 3,
      })} kg`;
    }
    return `${quantityOrGrams} g`;
  }
  return `${quantityOrGrams} pz`;
}

export function formatTime(isoString: string): string {
  return new Date(isoString).toLocaleTimeString('it-IT', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDateTime(isoString: string): string {
  return new Date(isoString).toLocaleString('it-IT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function getLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isSameLocalDate(isoString: string, targetDateKey: string): boolean {
  return getLocalDateKey(new Date(isoString)) === targetDateKey;
}
