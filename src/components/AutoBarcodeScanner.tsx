import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader, IScannerControls } from '@zxing/browser';
import { BarcodeFormat, DecodeHintType } from '@zxing/library';
import {
  Camera,
  CameraOff,
  CheckCircle2,
  Loader2,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  ScanBarcode,
  Search,
} from 'lucide-react';
import { Product } from '../types/pos';
import { formatCurrency } from '../utils/posCalculations';

export interface BarcodeResolveOutcome {
  handled: boolean;
  feedbackType?: 'found' | 'unknown';
  title?: string;
  subtitle?: string;
  openRegisterModal?: boolean;
}

interface AutoBarcodeScannerProps {
  active: boolean;
  products: Product[];
  onProductFound: (product: Product) => void;
  onResolveUnknownBarcode?: (code: string) => Promise<BarcodeResolveOutcome>;
  onUnknownBarcode: (code: string) => void;
}

interface ScanFeedback {
  type: 'found' | 'unknown' | 'loading';
  title: string;
  subtitle: string;
}

interface NativeDetectedBarcode {
  rawValue?: string;
}

interface NativeBarcodeDetector {
  detect(source: HTMLVideoElement): Promise<NativeDetectedBarcode[]>;
}

interface NativeBarcodeDetectorConstructor {
  new (options?: { formats?: string[] }): NativeBarcodeDetector;
  getSupportedFormats?: () => Promise<string[]>;
}

const TARGET_NATIVE_FORMATS = [
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_128',
  'code_39',
  'itf',
  'qr_code',
];

const ZXING_HINTS = new Map<DecodeHintType, unknown>([
  [
    DecodeHintType.POSSIBLE_FORMATS,
    [
      BarcodeFormat.EAN_13,
      BarcodeFormat.EAN_8,
      BarcodeFormat.UPC_A,
      BarcodeFormat.UPC_E,
      BarcodeFormat.CODE_128,
      BarcodeFormat.CODE_39,
      BarcodeFormat.ITF,
      BarcodeFormat.QR_CODE,
    ],
  ],
  [DecodeHintType.TRY_HARDER, true],
]);

function playScanBeep(isKnown: boolean) {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = isKnown ? 1320 : 880;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.09);
    window.setTimeout(() => {
      ctx.close().catch(() => {});
    }, 200);
  } catch {
    // ignore Web Audio errors
  }
}

async function applyContinuousFocus(stream: MediaStream) {
  try {
    const track = stream.getVideoTracks()[0];
    if (!track || typeof track.getCapabilities !== 'function') return;
    const caps = track.getCapabilities() as MediaTrackCapabilities & {
      focusMode?: string[];
    };
    if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
      await track.applyConstraints({
        advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
      });
    }
  } catch {
    // ignore unsupported focus constraints
  }
}

export const AutoBarcodeScanner: React.FC<AutoBarcodeScannerProps> = ({
  active,
  products,
  onProductFound,
  onResolveUnknownBarcode,
  onUnknownBarcode,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafTimerRef = useRef<number | null>(null);
  const lastScanRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const inFlightLookupRef = useRef<string | null>(null);
  const feedbackTimeoutRef = useRef<number | null>(null);

  const productsRef = useRef<Product[]>(products);
  const onProductFoundRef = useRef(onProductFound);
  const onResolveUnknownBarcodeRef = useRef(onResolveUnknownBarcode);
  const onUnknownBarcodeRef = useRef(onUnknownBarcode);

  useEffect(() => {
    productsRef.current = products;
  }, [products]);

  useEffect(() => {
    onProductFoundRef.current = onProductFound;
  }, [onProductFound]);

  useEffect(() => {
    onResolveUnknownBarcodeRef.current = onResolveUnknownBarcode;
  }, [onResolveUnknownBarcode]);

  useEffect(() => {
    onUnknownBarcodeRef.current = onUnknownBarcode;
  }, [onUnknownBarcode]);

  const [autoEnabled, setAutoEnabled] = useState<boolean>(true);
  const [retryTick, setRetryTick] = useState<number>(0);
  const [expandedPreview, setExpandedPreview] = useState<boolean>(false);
  const [cameraReady, setCameraReady] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | undefined>(undefined);
  const [feedback, setFeedback] = useState<ScanFeedback | null>(null);
  const [showManualInput, setShowManualInput] = useState<boolean>(false);
  const [manualCode, setManualCode] = useState<string>('');

  const stopScanner = useCallback(() => {
    if (rafTimerRef.current !== null) {
      window.clearTimeout(rafTimerRef.current);
      rafTimerRef.current = null;
    }

    const controls = controlsRef.current;
    controlsRef.current = null;
    if (controls) {
      try {
        Promise.resolve(controls.stop()).catch(() => {});
      } catch {
        // ignore stop errors
      }
    }

    if (streamRef.current) {
      try {
        streamRef.current.getTracks().forEach((t) => t.stop());
      } catch {
        // ignore
      }
      streamRef.current = null;
    }

    if (videoRef.current) {
      try {
        videoRef.current.srcObject = null;
      } catch {
        // ignore
      }
    }

    try {
      BrowserMultiFormatReader.releaseAllStreams();
    } catch {
      // ignore stream cleanup errors
    }
    setCameraReady(false);
  }, []);

  const showTemporaryFeedback = useCallback((nextFeedback: ScanFeedback) => {
    setFeedback(nextFeedback);
    if (feedbackTimeoutRef.current !== null) {
      window.clearTimeout(feedbackTimeoutRef.current);
    }
    feedbackTimeoutRef.current = window.setTimeout(() => {
      setFeedback(null);
      feedbackTimeoutRef.current = null;
    }, 2400);
  }, []);

  useEffect(() => {
    return () => {
      if (feedbackTimeoutRef.current !== null) {
        window.clearTimeout(feedbackTimeoutRef.current);
      }
    };
  }, []);

  const processBarcode = useCallback(
    async (rawCode: string, bypassCooldown: boolean = false) => {
      const code = rawCode.trim();
      if (!code) return;

      const normalizedCode = code.toLowerCase();
      if (inFlightLookupRef.current === normalizedCode) {
        return;
      }

      const now = Date.now();
      if (!bypassCooldown) {
        const isSameCode =
          lastScanRef.current.code.toLowerCase() === normalizedCode;
        const elapsed = now - lastScanRef.current.at;
        if ((isSameCode && elapsed < 2000) || (!isSameCode && elapsed < 750)) {
          return;
        }
      }
      lastScanRef.current = { code, at: now };

      const existing = productsRef.current.find(
        (p) => p.barcode && p.barcode.trim().toLowerCase() === normalizedCode
      );

      if (existing) {
        playScanBeep(true);
        onProductFoundRef.current(existing);
        showTemporaryFeedback({
          type: 'found',
          title: existing.name,
          subtitle:
            existing.unit === 'pz'
              ? `Aggiunto (+1 pz) · ${formatCurrency(existing.price)}`
              : `Inserisci peso · ${formatCurrency(existing.price)}/kg`,
        });
        return;
      }

      if (onResolveUnknownBarcodeRef.current) {
        inFlightLookupRef.current = normalizedCode;
        setFeedback({
          type: 'loading',
          title: `Codice ${code}`,
          subtitle: 'Verifica comanda su Supabase...',
        });

        try {
          const outcome = await onResolveUnknownBarcodeRef.current(code);
          lastScanRef.current = { code, at: Date.now() };
          if (outcome.handled) {
            const isFound = outcome.feedbackType === 'found';
            playScanBeep(isFound);
            showTemporaryFeedback({
              type: isFound ? 'found' : 'unknown',
              title: outcome.title || `Codice ${code}`,
              subtitle: outcome.subtitle || '',
            });
            if (outcome.openRegisterModal) {
              onUnknownBarcodeRef.current(code);
            }
            return;
          }
        } catch {
          // Fall through to unknown product registration if lookup failed unexpectedly
        } finally {
          if (inFlightLookupRef.current === normalizedCode) {
            inFlightLookupRef.current = null;
          }
        }
      }

      playScanBeep(false);
      showTemporaryFeedback({
        type: 'unknown',
        title: `Codice ${code}`,
        subtitle: 'Nuovo articolo — assegna nome e cartella',
      });
      onUnknownBarcodeRef.current(code);
    },
    [showTemporaryFeedback]
  );

  // Automatic high-speed camera lifecycle (Native BarcodeDetector + fast ZXing fallback)
  useEffect(() => {
    if (!active || !autoEnabled) {
      stopScanner();
      return;
    }

    let cancelled = false;

    async function startCamera() {
      setCameraError(null);

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        if (!cancelled) {
          setCameraReady(false);
          setCameraError('Fotocamera non supportata');
        }
        return;
      }

      const videoElem = videoRef.current;
      if (!videoElem) return;

      const videoConstraints: MediaTrackConstraints = {
        ...(selectedDeviceId
          ? { deviceId: { exact: selectedDeviceId } }
          : { facingMode: { ideal: 'environment' } }),
        width: { ideal: 1280 },
        height: { ideal: 720 },
      };

      try {
        // Check if hardware-accelerated native BarcodeDetector is available
        const DetectorCtor = (
          window as unknown as {
            BarcodeDetector?: NativeBarcodeDetectorConstructor;
          }
        ).BarcodeDetector;

        let nativeDetector: NativeBarcodeDetector | null = null;
        if (DetectorCtor) {
          try {
            if (typeof DetectorCtor.getSupportedFormats === 'function') {
              const supported = await DetectorCtor.getSupportedFormats();
              const valid = TARGET_NATIVE_FORMATS.filter((f) =>
                supported.includes(f)
              );
              if (valid.length > 0) {
                nativeDetector = new DetectorCtor({ formats: valid });
              }
            } else {
              nativeDetector = new DetectorCtor({ formats: TARGET_NATIVE_FORMATS });
            }
          } catch {
            nativeDetector = null;
          }
        }

        if (cancelled) return;

        if (nativeDetector) {
          // Fast native hardware scanning loop
          const stream = await navigator.mediaDevices.getUserMedia({
            video: videoConstraints,
            audio: false,
          });

          if (cancelled) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }

          streamRef.current = stream;
          await applyContinuousFocus(stream);
          videoElem.srcObject = stream;
          await videoElem.play().catch(() => {});

          if (cancelled) return;
          setCameraReady(true);

          const detector = nativeDetector;
          const scanLoop = async () => {
            if (cancelled) return;
            if (videoElem.readyState >= 2 && videoElem.videoWidth > 0) {
              try {
                const barcodes = await detector.detect(videoElem);
                if (!cancelled && barcodes.length > 0) {
                  const first = barcodes.find((b) => Boolean(b.rawValue));
                  if (first?.rawValue) {
                    processBarcode(first.rawValue, false);
                  }
                }
              } catch {
                // ignore transient frame decode errors
              }
            }
            if (!cancelled) {
              rafTimerRef.current = window.setTimeout(scanLoop, 70);
            }
          };

          rafTimerRef.current = window.setTimeout(scanLoop, 70);
        } else {
          // Fast ZXing fallback with TRY_HARDER, targeted 1D/QR formats, and 75ms scan interval
          const reader = new BrowserMultiFormatReader(ZXING_HINTS, {
            delayBetweenScanAttempts: 75,
            delayBetweenScanSuccess: 300,
          });

          const controls = await reader.decodeFromConstraints(
            { video: videoConstraints },
            videoElem,
            (result) => {
              if (result && !cancelled) {
                processBarcode(result.getText(), false);
              }
            }
          );

          if (cancelled) {
            try {
              Promise.resolve(controls.stop()).catch(() => {});
            } catch {
              // ignore
            }
            return;
          }

          controlsRef.current = controls;
          const activeStream = videoElem.srcObject as MediaStream | null;
          if (activeStream) {
            await applyContinuousFocus(activeStream);
          }
          setCameraReady(true);
        }

        if (typeof navigator.mediaDevices.enumerateDevices === 'function') {
          try {
            const videoDevices = await BrowserMultiFormatReader.listVideoInputDevices();
            if (!cancelled) {
              setDevices(videoDevices.filter((d) => Boolean(d.deviceId)));
            }
          } catch {
            // optional device listing
          }
        }
      } catch (err) {
        if (cancelled) return;
        setCameraReady(false);
        const message =
          err instanceof Error ? err.message : typeof err === 'string' ? err : '';
        const errName = err instanceof Error ? err.name : '';
        if (
          errName === 'NotAllowedError' ||
          errName === 'PermissionDeniedError' ||
          message.toLowerCase().includes('permission') ||
          message.toLowerCase().includes('notallowed')
        ) {
          setCameraError('Permesso fotocamera negato');
        } else {
          setCameraError('Fotocamera non rilevata');
        }
      }
    }

    startCamera();

    return () => {
      cancelled = true;
      stopScanner();
    };
  }, [active, autoEnabled, retryTick, selectedDeviceId, processBarcode, stopScanner]);

  // Automatic USB / Bluetooth keyboard-wedge barcode scanner listener
  useEffect(() => {
    if (!active) return;

    let buffer = '';
    let lastKeyTime = 0;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') {
        return;
      }

      const now = Date.now();
      if (now - lastKeyTime > 120) {
        buffer = '';
      }
      lastKeyTime = now;

      if (e.key === 'Enter') {
        if (buffer.length >= 4) {
          e.preventDefault();
          const scanned = buffer;
          buffer = '';
          processBarcode(scanned, false);
        } else {
          buffer = '';
        }
        return;
      }

      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        buffer += e.key;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [active, processBarcode]);

  const handleSwitchCamera = () => {
    if (devices.length < 2) return;
    const idx = devices.findIndex((d) => d.deviceId === selectedDeviceId);
    const next = devices[(idx + 1) % devices.length];
    setSelectedDeviceId(next.deviceId);
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualCode.trim()) return;
    const code = manualCode.trim();
    setManualCode('');
    processBarcode(code, true);
  };

  return (
    <div className="bg-white border border-stone-200 rounded-2xl p-2.5 flex flex-col gap-2">
      <div className="flex items-center gap-3">
        {/* Live camera viewfinder */}
        <div
          className={`relative rounded-xl overflow-hidden bg-stone-950 border border-stone-800 shrink-0 flex items-center justify-center transition-all ${
            expandedPreview
              ? 'w-52 h-36 sm:w-64 sm:h-40'
              : 'w-32 h-20 sm:w-40 sm:h-24'
          }`}
        >
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            className={`w-full h-full object-cover ${
              autoEnabled && !cameraError ? 'block' : 'hidden'
            }`}
          />

          {autoEnabled && !cameraError ? (
            <>
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-2.5">
                <div className="w-full h-full relative">
                  <span className="absolute top-0 left-0 w-3.5 h-3.5 border-t-2 border-l-2 border-orange-400 rounded-tl-sm" />
                  <span className="absolute top-0 right-0 w-3.5 h-3.5 border-t-2 border-r-2 border-orange-400 rounded-tr-sm" />
                  <span className="absolute bottom-0 left-0 w-3.5 h-3.5 border-b-2 border-l-2 border-orange-400 rounded-bl-sm" />
                  <span className="absolute bottom-0 right-0 w-3.5 h-3.5 border-b-2 border-r-2 border-orange-400 rounded-br-sm" />
                  <div className="absolute left-2 right-2 top-1/2 -translate-y-1/2 h-[1.5px] bg-orange-400/80" />
                </div>
              </div>
              <button
                type="button"
                onClick={() => setExpandedPreview((v) => !v)}
                aria-label={expandedPreview ? 'Riduci anteprima camera' : 'Ingrandisci anteprima camera'}
                className="absolute bottom-1.5 right-1.5 w-6 h-6 rounded-md bg-stone-900/75 hover:bg-stone-900 text-white flex items-center justify-center"
              >
                {expandedPreview ? (
                  <Minimize2 className="w-3.5 h-3.5" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" />
                )}
              </button>
            </>
          ) : (
            <div className="text-center px-1.5">
              {autoEnabled ? (
                <CameraOff className="w-5 h-5 text-stone-500 mx-auto" />
              ) : (
                <Camera className="w-5 h-5 text-stone-500 mx-auto" />
              )}
              <span className="block text-[10px] text-stone-400 font-semibold mt-0.5 leading-tight">
                {autoEnabled ? 'No cam' : 'In pausa'}
              </span>
            </div>
          )}
        </div>

        {/* Status / Feedback */}
        <div className="min-w-0 flex-1">
          {feedback ? (
            <div className="flex items-start gap-2">
              {feedback.type === 'loading' ? (
                <Loader2 className="w-4 h-4 shrink-0 mt-0.5 text-orange-700 animate-spin" />
              ) : (
                <CheckCircle2
                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                    feedback.type === 'found' ? 'text-emerald-700' : 'text-orange-700'
                  }`}
                />
              )}
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-stone-900 truncate">
                  {feedback.title}
                </p>
                <p
                  className={`text-[11px] font-semibold truncate ${
                    feedback.type === 'found'
                      ? 'text-emerald-700'
                      : 'text-orange-700'
                  }`}
                >
                  {feedback.subtitle}
                </p>
              </div>
            </div>
          ) : (
            <div>
              <div className="flex items-center gap-1.5">
                <ScanBarcode className="w-4 h-4 text-orange-700 shrink-0" />
                <span className="text-xs font-extrabold text-stone-900 truncate">
                  {autoEnabled && !cameraError
                    ? cameraReady
                      ? 'Scansione Automatica Attiva'
                      : 'Avvio fotocamera...'
                    : cameraError
                    ? `${cameraError} · Lettore USB attivo`
                    : 'Fotocamera in pausa · Lettore USB attivo'}
                </span>
              </div>
              <p className="text-[11px] text-stone-500 mt-0.5 truncate">
                {autoEnabled && !cameraError
                  ? 'Avvicina il codice a barre al centro del riquadro'
                  : 'Usa lettore USB o inserisci il codice manualmente'}
              </p>
            </div>
          )}
        </div>

        {/* Compact Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          {devices.length > 1 && autoEnabled && !cameraError && (
            <button
              type="button"
              onClick={handleSwitchCamera}
              title="Cambia fotocamera"
              aria-label="Cambia fotocamera"
              className="w-9 h-9 rounded-xl border border-stone-200 bg-stone-50 hover:bg-stone-100 text-stone-700 flex items-center justify-center active:scale-95 transition-all"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          )}

          {cameraError && autoEnabled ? (
            <button
              type="button"
              onClick={() => setRetryTick((t) => t + 1)}
              title="Riprova fotocamera"
              className="h-9 px-2.5 rounded-xl border border-orange-700 bg-orange-700 hover:bg-orange-800 text-white text-xs font-bold flex items-center gap-1.5 active:scale-95 transition-all"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Riprova</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setAutoEnabled((v) => !v)}
              title={autoEnabled ? 'Metti in pausa fotocamera' : 'Attiva scansione automatica'}
              aria-label={autoEnabled ? 'Pausa scansione' : 'Avvia scansione'}
              className={`h-9 px-2.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 active:scale-95 transition-all ${
                autoEnabled
                  ? 'border-stone-200 bg-stone-50 hover:bg-stone-100 text-stone-700'
                  : 'border-orange-700 bg-orange-700 hover:bg-orange-800 text-white'
              }`}
            >
              {autoEnabled ? (
                <>
                  <Pause className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Pausa</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" />
                  <span>Attiva</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowManualInput((v) => !v)}
            title="Inserisci codice manualmente"
            aria-label="Inserisci codice manualmente"
            className={`h-9 px-2.5 rounded-xl border text-xs font-bold flex items-center gap-1 active:scale-95 transition-all ${
              showManualInput
                ? 'border-stone-900 bg-stone-900 text-white'
                : 'border-stone-200 bg-white hover:bg-stone-100 text-stone-700'
            }`}
          >
            <Search className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">EAN</span>
          </button>
        </div>
      </div>

      {/* Optional compact manual barcode entry */}
      {showManualInput && (
        <form onSubmit={handleManualSubmit} className="flex items-center gap-2 pt-1">
          <input
            type="text"
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value)}
            placeholder="Digita codice a barre o N° comanda (es. 7750)..."
            className="flex-1 h-10 px-3 rounded-xl border border-stone-300 font-mono-num text-xs text-stone-900 focus:outline-none focus:ring-2 focus:ring-orange-600"
          />
          <button
            type="submit"
            disabled={!manualCode.trim()}
            className="h-10 px-4 rounded-xl bg-stone-900 hover:bg-stone-800 disabled:bg-stone-300 text-white text-xs font-bold shrink-0"
          >
            Verifica
          </button>
        </form>
      )}
    </div>
  );
};
