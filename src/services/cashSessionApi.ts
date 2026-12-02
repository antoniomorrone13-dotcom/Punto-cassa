import {
  CashMovementType,
  CashSession,
  CashSessionStateResponse,
  PaymentMethod,
} from '../types/pos';

async function apiRequest<T>(
  url: string,
  token: string,
  options: RequestInit = {}
): Promise<T> {
  const response = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(options.headers || {}),
    },
  });

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      (data && typeof data.error === 'string' && data.error) ||
      `Errore richiesta server (${response.status}).`;
    throw new Error(message);
  }

  return data as T;
}

export function fetchCashSessionState(
  token: string
): Promise<CashSessionStateResponse> {
  return apiRequest<CashSessionStateResponse>('/api/cassa/stato', token, {
    method: 'GET',
  });
}

export function openCashSessionApi(
  token: string,
  fondoIniziale: number
): Promise<CashSessionStateResponse> {
  return apiRequest<CashSessionStateResponse>('/api/cassa/apri', token, {
    method: 'POST',
    body: JSON.stringify({ fondoIniziale }),
  });
}

export interface CreateCashMovementPayload {
  sessioneId?: string;
  tipo: CashMovementType;
  metodoPagamento: PaymentMethod;
  importo: number;
  descrizione: string;
  riferimentoScontrino?: string | null;
}

export function recordCashMovementApi(
  token: string,
  payload: CreateCashMovementPayload
): Promise<CashSessionStateResponse> {
  return apiRequest<CashSessionStateResponse>('/api/cassa/movimenti', token, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function voidReceiptMovementApi(
  token: string,
  receiptId: string
): Promise<CashSessionStateResponse> {
  return apiRequest<CashSessionStateResponse>(
    '/api/cassa/annulla-scontrino',
    token,
    {
      method: 'POST',
      body: JSON.stringify({ receiptId }),
    }
  );
}

export function closeCashSessionApi(
  token: string,
  payload: {
    sessioneId: string;
    totaleContantiContati: number;
    noteChiusura?: string;
  }
): Promise<{
  closedSession: CashSession;
  state: CashSessionStateResponse;
}> {
  return apiRequest('/api/cassa/chiudi', token, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
