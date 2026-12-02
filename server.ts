import 'dotenv/config';
import express, { type Response } from 'express';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CashSessionError,
  closeCashSession,
  getCashSessionState,
  openCashSession,
  recordCashMovement,
  voidReceiptMovement,
} from './src/db/cashSessions.ts';
import { type AuthRequest, requireAuth } from './src/middleware/auth.ts';
import type { CashMovementType, PaymentMethod } from './src/types/pos.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const VALID_MOVEMENT_TYPES = new Set<CashMovementType>([
  'vendita',
  'entrata',
  'uscita',
]);

const VALID_PAYMENT_METHODS = new Set<PaymentMethod>([
  'Contanti',
  'Carta / POS',
  'Carta di Credito',
]);

function handleRouteError(res: Response, error: unknown, fallbackMessage: string) {
  if (error instanceof CashSessionError) {
    return res.status(error.statusCode).json({ error: error.message });
  }
  console.error(fallbackMessage, error);
  const message =
    error instanceof Error && error.message ? error.message : fallbackMessage;
  return res.status(500).json({ error: message });
}

function isAllowedLanPrinterHost(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase();
  if (!host) return false;
  if (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.local')) {
    return true;
  }
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4Match) return false;
  const octets = ipv4Match.slice(1).map((n) => Number(n));
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = octets;
  if (a === 192 && b === 168) return true;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

function validateLanPrinterTarget(
  rawIp: unknown,
  rawPort: unknown
): { host: string; port: number } {
  const host = typeof rawIp === 'string' ? rawIp.trim() : '';
  if (!isAllowedLanPrinterHost(host)) {
    throw new CashSessionError(
      'Indirizzo IP stampante non valido. Inserisci un IP locale della rete LAN (es. 192.168.16.95).',
      400
    );
  }
  const parsedPort =
    rawPort === undefined || rawPort === null || rawPort === ''
      ? 9100
      : Number(rawPort);
  if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
    throw new CashSessionError('Porta TCP stampante non valida (es. 9100).', 400);
  }
  return { host, port: parsedPort };
}

function testLanTcpPrinter(
  host: string,
  port: number,
  timeoutMs: number = 3500
): Promise<{ latencyMs: number }> {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const socket = net.createConnection({ host, port });
    let settled = false;

    const cleanup = (destroySocket: boolean) => {
      socket.removeAllListeners();
      if (destroySocket && !socket.destroyed) {
        socket.destroy();
      }
    };

    socket.setTimeout(timeoutMs);

    socket.once('connect', () => {
      if (settled) return;
      settled = true;
      const latencyMs = Date.now() - startedAt;
      cleanup(false);
      socket.end();
      resolve({ latencyMs });
    });

    socket.once('timeout', () => {
      if (settled) return;
      settled = true;
      cleanup(true);
      reject(
        new Error(
          `Timeout connessione TCP a ${host}:${port} (${timeoutMs}ms). Verifica che la Custom P3L sia accesa sulla stessa rete LAN.`
        )
      );
    });

    socket.once('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup(true);
      reject(err);
    });
  });
}

function sendRawTcpToPrinter(
  host: string,
  port: number,
  payload: Buffer,
  timeoutMs: number = 5000
): Promise<{ bytesSent: number }> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    let settled = false;

    const cleanup = (destroySocket: boolean) => {
      socket.removeAllListeners();
      if (destroySocket && !socket.destroyed) {
        socket.destroy();
      }
    };

    socket.setTimeout(timeoutMs);

    socket.once('connect', () => {
      socket.write(payload, (writeErr) => {
        if (settled) return;
        if (writeErr) {
          settled = true;
          cleanup(true);
          reject(writeErr);
          return;
        }
        socket.end(() => {
          if (settled) return;
          settled = true;
          cleanup(false);
          resolve({ bytesSent: payload.length });
        });
      });
    });

    socket.once('timeout', () => {
      if (settled) return;
      settled = true;
      cleanup(true);
      reject(
        new Error(
          `Timeout invio stampa a ${host}:${port} (${timeoutMs}ms). Stampante Custom P3L non raggiungibile dal server.`
        )
      );
    });

    socket.once('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup(true);
      reject(err);
    });
  });
}

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '1mb' }));

  app.get('/api/cassa/stato', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const state = await getCashSessionState(uid);
      return res.json(state);
    } catch (error) {
      return handleRouteError(
        res,
        error,
        'Errore nel recupero dello stato di cassa.'
      );
    }
  });

  app.post('/api/cassa/apri', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const rawFondo = req.body?.fondoIniziale;
      const fondoIniziale =
        typeof rawFondo === 'number' ? rawFondo : Number(rawFondo);

      if (!Number.isFinite(fondoIniziale) || fondoIniziale < 0) {
        return res.status(400).json({
          error:
            'Inserisci un fondo iniziale valido (maggiore o uguale a 0).',
        });
      }

      const state = await openCashSession(uid, fondoIniziale);
      return res.status(201).json(state);
    } catch (error) {
      return handleRouteError(
        res,
        error,
        "Errore durante l'apertura della cassa."
      );
    }
  });

  app.post(
    '/api/cassa/movimenti',
    requireAuth,
    async (req: AuthRequest, res) => {
      try {
        const uid = req.user!.uid;
        const body = req.body ?? {};
        const tipo = body.tipo as CashMovementType;
        const metodoPagamento = body.metodoPagamento as PaymentMethod;
        const importo =
          typeof body.importo === 'number'
            ? body.importo
            : Number(body.importo);
        const descrizione =
          typeof body.descrizione === 'string' ? body.descrizione.trim() : '';
        const sessioneId =
          body.sessioneId !== undefined && body.sessioneId !== null
            ? Number(body.sessioneId)
            : undefined;
        const riferimentoScontrino =
          typeof body.riferimentoScontrino === 'string'
            ? body.riferimentoScontrino.trim()
            : null;

        if (!VALID_MOVEMENT_TYPES.has(tipo)) {
          return res.status(400).json({ error: 'Tipo di movimento non valido.' });
        }
        if (!VALID_PAYMENT_METHODS.has(metodoPagamento)) {
          return res
            .status(400)
            .json({ error: 'Metodo di pagamento non valido.' });
        }
        if (!Number.isFinite(importo) || importo <= 0) {
          return res.status(400).json({
            error: "L'importo del movimento deve essere maggiore di zero.",
          });
        }
        if (!descrizione) {
          return res.status(400).json({
            error: 'La descrizione del movimento è obbligatoria.',
          });
        }
        if (
          sessioneId !== undefined &&
          (!Number.isInteger(sessioneId) || sessioneId <= 0)
        ) {
          return res.status(400).json({ error: 'ID sessione non valido.' });
        }

        const state = await recordCashMovement(uid, {
          sessioneId: sessioneId !== undefined ? String(sessioneId) : undefined,
          tipo,
          metodoPagamento,
          importo,
          descrizione,
          riferimentoScontrino,
        });

        return res.status(201).json(state);
      } catch (error) {
        return handleRouteError(
          res,
          error,
          'Errore durante il salvataggio del movimento di cassa.'
        );
      }
    }
  );

  app.post(
    '/api/cassa/annulla-scontrino',
    requireAuth,
    async (req: AuthRequest, res) => {
      try {
        const uid = req.user!.uid;
        const receiptId =
          typeof req.body?.receiptId === 'string'
            ? req.body.receiptId.trim()
            : '';

        if (!receiptId) {
          return res
            .status(400)
            .json({ error: 'Identificativo scontrino mancante.' });
        }

        const state = await voidReceiptMovement(uid, receiptId);
        return res.json(state);
      } catch (error) {
        return handleRouteError(
          res,
          error,
          "Errore durante la registrazione dell'annullo."
        );
      }
    }
  );

  app.post('/api/cassa/chiudi', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const body = req.body ?? {};
      const sessioneId = Number(body.sessioneId);
      const totaleContantiContati =
        typeof body.totaleContantiContati === 'number'
          ? body.totaleContantiContati
          : Number(body.totaleContantiContati);
      const noteChiusura =
        typeof body.noteChiusura === 'string' ? body.noteChiusura : null;

      if (!Number.isInteger(sessioneId) || sessioneId <= 0) {
        return res.status(400).json({ error: 'ID sessione non valido.' });
      }
      if (
        !Number.isFinite(totaleContantiContati) ||
        totaleContantiContati < 0
      ) {
        return res.status(400).json({
          error:
            'Inserisci un importo valido per i contanti contati fisicamente.',
        });
      }

      const result = await closeCashSession(
        uid,
        sessioneId,
        totaleContantiContati,
        noteChiusura
      );
      return res.json(result);
    } catch (error) {
      return handleRouteError(
        res,
        error,
        'Errore durante la chiusura della cassa.'
      );
    }
  });

  app.post('/api/stampanti/test-lan', async (req, res) => {
    try {
      const { host, port } = validateLanPrinterTarget(
        req.body?.ipAddress,
        req.body?.port
      );
      const result = await testLanTcpPrinter(host, port, 3500);
      return res.json({
        ok: true,
        host,
        port,
        latencyMs: result.latencyMs,
      });
    } catch (error) {
      if (error instanceof CashSessionError) {
        return res.status(error.statusCode).json({ ok: false, error: error.message });
      }
      const message =
        error instanceof Error && error.message
          ? error.message
          : 'Stampante Custom P3L non raggiungibile su rete LAN.';
      return res.status(502).json({ ok: false, error: message });
    }
  });

  app.post('/api/stampanti/comanda-lan', async (req, res) => {
    try {
      const { host, port } = validateLanPrinterTarget(
        req.body?.ipAddress,
        req.body?.port
      );
      const escPosBase64 =
        typeof req.body?.escPosBase64 === 'string'
          ? req.body.escPosBase64.trim()
          : '';
      if (!escPosBase64) {
        return res.status(400).json({
          ok: false,
          error: 'Dati ESC/POS della comanda mancanti.',
        });
      }
      const buffer = Buffer.from(escPosBase64, 'base64');
      if (buffer.length === 0 || buffer.length > 262144) {
        return res.status(400).json({
          ok: false,
          error: 'Dimensione pacchetto comanda non valida.',
        });
      }

      const result = await sendRawTcpToPrinter(host, port, buffer, 5000);
      return res.json({
        ok: true,
        host,
        port,
        bytesSent: result.bytesSent,
      });
    } catch (error) {
      if (error instanceof CashSessionError) {
        return res.status(error.statusCode).json({ ok: false, error: error.message });
      }
      const message =
        error instanceof Error && error.message
          ? error.message
          : 'Errore invio comanda alla stampante Custom P3L.';
      return res.status(502).json({ ok: false, error: message });
    }
  });

  // Unmatched API routes always return JSON 404
  app.use('/api', (_req, res) => {
    return res.status(404).json({ error: 'Endpoint API non trovato.' });
  });

  const injectRuntimeConfig = (html: string) => {
    const config = {
      VITE_SUPABASE_URL: (process.env.VITE_SUPABASE_URL || '').trim(),
      VITE_SUPABASE_ANON_KEY: (process.env.VITE_SUPABASE_ANON_KEY || '').trim(),
    };
    if (!config.VITE_SUPABASE_URL && !config.VITE_SUPABASE_ANON_KEY) {
      return html;
    }
    const serialized = JSON.stringify(config).replace(/</g, '\\u003c');
    const scriptTag = `<script>window.__APP_CONFIG__=${serialized};</script>`;
    return html.includes('</head>')
      ? html.replace('</head>', `${scriptTag}</head>`)
      : `${scriptTag}${html}`;
  };

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    const distIndexPath = path.join(distDir, 'index.html');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req, res) => {
      const html = fs.readFileSync(distIndexPath, 'utf-8');
      res.status(200).set({ 'Content-Type': 'text/html' }).end(injectRuntimeConfig(html));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'custom',
    });
    app.use(vite.middlewares);

    app.get('*', async (req, res, next) => {
      try {
        const url = req.originalUrl;
        const indexHtmlPath = path.resolve(__dirname, 'index.html');
        const template = fs.readFileSync(indexHtmlPath, 'utf-8');
        const html = await vite.transformIndexHtml(url, template);
        res
          .status(200)
          .set({ 'Content-Type': 'text/html' })
          .end(injectRuntimeConfig(html));
      } catch (err) {
        vite.ssrFixStacktrace(err as Error);
        next(err);
      }
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
