import React, { useState, useEffect, useRef, useCallback } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import confetti from 'canvas-confetti';
import {
  Volume2,
  VolumeX,
  Maximize2,
  Minimize2,
  QrCode,
  CheckCircle2,
  Printer,
  Copy,
  Check,
  RefreshCw,
  Clock,
  Sparkles,
  Store,
  AlertCircle,
} from 'lucide-react';
import { api } from '../../lib/api';
import {
  playPaymentChime,
  speakPaymentCredit,
  unlockSoundboxAudio,
  SoundboxLanguage,
} from '../../lib/soundbox';
import { openPrintableReceipt } from '../../lib/receiptPrint';

interface KioskOrder {
  orderId: string;
  baseAmount: number;
  exactAmount: number;
  upiIntentUrl: string;
  hostedCheckoutUrl?: string;
  status: string;
  utrNumber?: string;
  senderName?: string;
  bankAppName?: string;
  paidAt?: string;
  expiresAt?: string;
  isTest?: boolean;
  merchantName?: string;
  websiteName?: string;
  merchantGstin?: string;
  customerUserId?: string;
  customerPhone?: string;
}

export const KioskPage: React.FC = () => {
  const [merchantInfo, setMerchantInfo] = useState<any>(null);
  const [amountInput, setAmountInput] = useState<string>('499');
  const [customerRef, setCustomerRef] = useState<string>('');
  const [customerPhone, setCustomerPhone] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [activeOrder, setActiveOrder] = useState<KioskOrder | null>(null);
  const [recentCollections, setRecentCollections] = useState<KioskOrder[]>([]);

  // Digital Soundbox state persisted per device
  const [soundEnabled, setSoundEnabled] = useState<boolean>(
    () => localStorage.getItem('sumiopay_soundbox_enabled') !== 'false'
  );
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(
    () => localStorage.getItem('sumiopay_soundbox_voice') !== 'false'
  );
  const [soundLang, setSoundLang] = useState<SoundboxLanguage>(
    () => (localStorage.getItem('sumiopay_soundbox_lang') as SoundboxLanguage) || 'en-IN'
  );
  const [audioUnlocked, setAudioUnlocked] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [copyStatus, setCopyStatus] = useState<string>('');
  const [liveStatusAnnouncement, setLiveStatusAnnouncement] = useState<string>('');
  const [secondsLeft, setSecondsLeft] = useState<number>(0);

  const announcedOrderIds = useRef<Set<string>>(new Set());

  useEffect(() => {
    api
      .get('/merchant/profile')
      .then((res) => {
        if (res.data?.success) setMerchantInfo(res.data.data);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const handleToggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Fullscreen restricted by browser embed
    }
  };

  const handleArmSoundbox = async () => {
    const ok = await unlockSoundboxAudio();
    setAudioUnlocked(ok);
    setSoundEnabled(true);
    localStorage.setItem('sumiopay_soundbox_enabled', 'true');
    if (voiceEnabled) {
      await speakPaymentCredit({
        amountInr: 500,
        senderName: 'Test Customer',
        lang: soundLang,
        voiceEnabled: true,
      });
    } else {
      await playPaymentChime();
    }
    setLiveStatusAnnouncement('Digital Soundbox armed and tested successfully.');
  };

  const handleCreateCounterQr = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    const numRupees = Number(amountInput);
    if (!Number.isFinite(numRupees) || numRupees < 1 || numRupees > 100000) {
      setErrorMsg('Enter a valid amount between ₹1 and ₹1,00,000.');
      return;
    }

    try {
      setLoading(true);
      if (soundEnabled && !audioUnlocked) {
        unlockSoundboxAudio().then((ok) => setAudioUnlocked(ok));
      }

      const res = await api.post('/v1/payments/orders', {
        amountInPaise: Math.round(numRupees * 100),
        appName: 'COUNTER_KIOSK',
        customerUserId: customerRef.trim() || 'WALKIN_COUNTER',
        customerPhone: customerPhone.trim(),
        metadata: {
          channel: 'COUNTER_KIOSK',
          note: customerRef.trim() || 'Counter Sale',
        },
      });

      if (res.data?.success && res.data?.data) {
        const order: KioskOrder = res.data.data;
        setActiveOrder(order);
        setLiveStatusAnnouncement(
          `Dynamic QR generated for ₹${order.exactAmount.toFixed(2)}. Ready for customer scan.`
        );
      } else {
        setErrorMsg(res.data?.message || 'Could not generate counter QR.');
      }
    } catch (err: any) {
      setErrorMsg(
        err.response?.data?.message ||
          err.response?.data?.error?.message ||
          'Failed to create counter payment QR.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handlePaidTransition = useCallback(
    (paidOrder: KioskOrder) => {
      if (announcedOrderIds.current.has(paidOrder.orderId)) return;
      announcedOrderIds.current.add(paidOrder.orderId);

      setRecentCollections((prev) => [paidOrder, ...prev.slice(0, 7)]);
      setLiveStatusAnnouncement(
        `Payment received: ₹${Number(paidOrder.exactAmount).toFixed(2)}. UTR ${
          paidOrder.utrNumber || 'confirmed'
        }.`
      );

      if (soundEnabled) {
        speakPaymentCredit({
          amountInr: paidOrder.exactAmount,
          senderName: paidOrder.senderName,
          lang: soundLang,
          voiceEnabled,
          isTest: paidOrder.isTest,
        });
      }

      try {
        confetti({ particleCount: 70, spread: 60, origin: { y: 0.65 } });
      } catch {
        // Ignore confetti failures
      }
    },
    [soundEnabled, soundLang, voiceEnabled]
  );

  // Poll active pending kiosk QR every 2 seconds until PAID or EXPIRED
  useEffect(() => {
    if (!activeOrder || activeOrder.status !== 'PENDING') return;

    const timer = setInterval(async () => {
      try {
        const res = await api.get(`/v1/payments/orders/${activeOrder.orderId}`);
        if (res.data?.success && res.data?.data) {
          const updated: KioskOrder = res.data.data;
          setActiveOrder((prev) => (prev ? { ...prev, ...updated } : updated));
          if (updated.status === 'PAID') {
            handlePaidTransition(updated);
          }
        }
      } catch {
        // Transient network hiccup; keep polling
      }
    }, 2000);

    return () => clearInterval(timer);
  }, [activeOrder?.orderId, activeOrder?.status, handlePaidTransition]);

  // Countdown tick
  useEffect(() => {
    if (!activeOrder?.expiresAt || activeOrder.status !== 'PENDING') {
      setSecondsLeft(0);
      return;
    }
    const updateTick = () => {
      const rem = Math.max(0, Math.floor((new Date(activeOrder.expiresAt!).getTime() - Date.now()) / 1000));
      setSecondsLeft(rem);
    };
    updateTick();
    const t = setInterval(updateTick, 1000);
    return () => clearInterval(t);
  }, [activeOrder?.expiresAt, activeOrder?.status]);

  const handleCopyPayLink = async () => {
    if (!activeOrder) return;
    const payUrl = `${window.location.origin}/pay/${activeOrder.orderId}`;
    try {
      await navigator.clipboard.writeText(payUrl);
      setCopyStatus('Copied payment link');
      setTimeout(() => setCopyStatus(''), 2500);
    } catch {
      setCopyStatus('Copy failed');
      setTimeout(() => setCopyStatus(''), 2500);
    }
  };

  const quickPresets = [100, 250, 499, 999, 1999, 4999];
  const mins = Math.floor(secondsLeft / 60);
  const secs = String(secondsLeft % 60).padStart(2, '0');

  return (
    <div className="p-4 sm:p-8 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight flex items-center gap-2.5">
            <Store className="w-6 h-6 text-indigo-600" aria-hidden="true" />
            Counter POS Kiosk &amp; Digital Soundbox
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Customer-facing billing QR screen with built-in voice payment announcements (English &amp; Hindi) — no hardware soundbox rental needed.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleArmSoundbox}
            className={`px-3.5 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 border transition min-h-[44px] ${
              audioUnlocked
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                : 'bg-indigo-600 text-white border-indigo-600 hover:bg-indigo-700 shadow-sm'
            }`}
          >
            <Volume2 className="w-4 h-4" aria-hidden="true" />
            {audioUnlocked ? 'Test Soundbox Voice' : 'Activate & Test Soundbox'}
          </button>

          <button
            type="button"
            onClick={handleToggleFullscreen}
            className="px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 font-bold text-xs flex items-center gap-2 min-h-[44px]"
          >
            {isFullscreen ? (
              <>
                <Minimize2 className="w-4 h-4" aria-hidden="true" /> Exit Fullscreen
              </>
            ) : (
              <>
                <Maximize2 className="w-4 h-4" aria-hidden="true" /> Counter Fullscreen
              </>
            )}
          </button>
        </div>
      </div>

      {/* Screen-reader + visible live announcement */}
      <div role="status" aria-live="polite" className="sr-only">
        {liveStatusAnnouncement}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Cashier Billing Form & Soundbox Controls */}
        <section className="lg:col-span-5 bg-white rounded-3xl border border-slate-200/80 shadow-subtle p-6 space-y-6">
          <form onSubmit={handleCreateCounterQr} aria-labelledby="kiosk-form-heading" className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 id="kiosk-form-heading" className="text-base font-extrabold text-slate-900">
                Create Counter Bill
              </h2>
              {merchantInfo?.websiteName && (
                <span className="text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2.5 py-1 rounded-full">
                  {merchantInfo.websiteName}
                </span>
              )}
            </div>

            <div>
              <label htmlFor="kiosk-amount" className="block text-xs font-bold text-slate-700 mb-1.5">
                Bill Amount (₹ INR) *
              </label>
              <input
                id="kiosk-amount"
                name="amount"
                type="number"
                min="1"
                max="100000"
                step="1"
                required
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                className="w-full px-4 py-3 text-xl font-extrabold text-slate-900 bg-slate-50 border border-slate-300 rounded-2xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <div className="flex flex-wrap gap-1.5 mt-2">
                {quickPresets.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setAmountInput(String(preset))}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition ${
                      amountInput === String(preset)
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    ₹{preset}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="kiosk-customer-ref" className="block text-xs font-bold text-slate-700 mb-1.5">
                Patient / Customer / Bill Ref (Optional)
              </label>
              <input
                id="kiosk-customer-ref"
                name="customerRef"
                type="text"
                maxLength={80}
                placeholder="e.g. Lab Report #1042 or Rahul"
                value={customerRef}
                onChange={(e) => setCustomerRef(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label htmlFor="kiosk-customer-phone" className="block text-xs font-bold text-slate-700 mb-1.5">
                Customer Mobile (Optional)
              </label>
              <input
                id="kiosk-customer-phone"
                name="customerPhone"
                type="tel"
                autoComplete="tel"
                maxLength={15}
                placeholder="10-digit WhatsApp / SMS number"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            {errorMsg && (
              <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{errorMsg}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3.5 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white font-extrabold text-sm flex items-center justify-center gap-2 transition shadow-md disabled:opacity-60"
            >
              {loading ? <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" /> : <QrCode className="w-4 h-4" aria-hidden="true" />}
              {loading ? 'Allocating Exact UPI QR...' : `Generate ₹${Number(amountInput || 0).toLocaleString('en-IN')} Counter QR`}
            </button>
          </form>

          {/* Digital Soundbox Settings */}
          <div className="pt-4 border-t border-slate-100 space-y-3">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
              Digital Soundbox Preferences
            </h3>

            <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200/80">
              <div className="flex items-center gap-2.5">
                {soundEnabled ? (
                  <Volume2 className="w-4 h-4 text-emerald-600" aria-hidden="true" />
                ) : (
                  <VolumeX className="w-4 h-4 text-slate-400" aria-hidden="true" />
                )}
                <div>
                  <label htmlFor="sound-toggle" className="text-xs font-bold text-slate-900 block cursor-pointer">
                    Payment Audio Chime
                  </label>
                  <span className="text-[11px] text-slate-500">Play instant chime when customer pays</span>
                </div>
              </div>
              <input
                id="sound-toggle"
                type="checkbox"
                checked={soundEnabled}
                onChange={(e) => {
                  const next = e.target.checked;
                  setSoundEnabled(next);
                  localStorage.setItem('sumiopay_soundbox_enabled', String(next));
                  if (next) unlockSoundboxAudio().then((ok) => setAudioUnlocked(ok));
                }}
                className="w-4 h-4 accent-indigo-600 cursor-pointer"
              />
            </div>

            <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200/80">
              <div>
                <label htmlFor="voice-toggle" className="text-xs font-bold text-slate-900 block cursor-pointer">
                  Voice Amount Announcement
                </label>
                <span className="text-[11px] text-slate-500">Speaks exact ₹ amount aloud</span>
              </div>
              <input
                id="voice-toggle"
                type="checkbox"
                checked={voiceEnabled}
                onChange={(e) => {
                  const next = e.target.checked;
                  setVoiceEnabled(next);
                  localStorage.setItem('sumiopay_soundbox_voice', String(next));
                }}
                className="w-4 h-4 accent-indigo-600 cursor-pointer"
              />
            </div>

            <div>
              <label htmlFor="soundbox-lang" className="block text-xs font-bold text-slate-700 mb-1">
                Announcement Language
              </label>
              <select
                id="soundbox-lang"
                value={soundLang}
                onChange={(e) => {
                  const next = e.target.value as SoundboxLanguage;
                  setSoundLang(next);
                  localStorage.setItem('sumiopay_soundbox_lang', next);
                }}
                className="w-full px-3 py-2 text-xs font-semibold bg-white border border-slate-200 rounded-xl"
              >
                <option value="en-IN">English (India) — &ldquo;Received rupees 499 on SumioPay&rdquo;</option>
                <option value="hi-IN">Hindi — &ldquo;SumioPay par 499 rupaye prapt hue&rdquo;</option>
              </select>
            </div>
          </div>
        </section>

        {/* Right: Customer Scan Screen */}
        <section className="lg:col-span-7 bg-white rounded-3xl border border-slate-200/80 shadow-subtle p-6 sm:p-8 flex flex-col items-center justify-center min-h-[480px]">
          {!activeOrder ? (
            <div className="text-center max-w-sm space-y-3 py-10">
              <div className="w-16 h-16 rounded-2xl bg-indigo-50 border border-indigo-100 text-indigo-600 flex items-center justify-center mx-auto">
                <QrCode className="w-8 h-8" aria-hidden="true" />
              </div>
              <h2 className="text-lg font-extrabold text-slate-900">Ready for Next Walk-In Customer</h2>
              <p className="text-xs text-slate-500 leading-relaxed">
                Enter bill amount on the left to show a high-contrast UPI QR. Keep this screen open — SumioPay automatically verifies the bank notification and speaks the amount aloud.
              </p>
            </div>
          ) : activeOrder.status === 'PAID' ? (
            <div className="w-full max-w-md text-center space-y-5 py-6">
              <div className="w-20 h-20 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto shadow-sm">
                <CheckCircle2 className="w-11 h-11" aria-hidden="true" />
              </div>
              <div>
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-extrabold uppercase tracking-wider">
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" /> Payment Verified
                </span>
                <div className="text-4xl font-black text-slate-900 mt-3">
                  ₹{Number(activeOrder.exactAmount).toFixed(2)}
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  Order {activeOrder.orderId} &bull; UTR: <span className="font-mono font-bold text-slate-800">{activeOrder.utrNumber || 'Bank Credit'}</span>
                </p>
                {activeOrder.senderName && (
                  <p className="text-xs font-semibold text-slate-700 mt-1">
                    Paid by: {activeOrder.senderName} ({activeOrder.bankAppName || 'UPI'})
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => openPrintableReceipt(activeOrder)}
                  className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-2 min-h-[44px]"
                >
                  <Printer className="w-4 h-4" aria-hidden="true" /> Print Customer Receipt
                </button>
                <button
                  type="button"
                  onClick={() => setActiveOrder(null)}
                  className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold min-h-[44px]"
                >
                  New Counter Bill &rarr;
                </button>
              </div>
            </div>
          ) : (
            <div className="w-full max-w-md text-center space-y-5">
              <div className="flex items-center justify-between text-xs font-bold">
                <span className="px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                  Scan &amp; Pay Exact Amount
                </span>
                <span className="flex items-center gap-1 text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-full">
                  <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                  {activeOrder.status === 'EXPIRED' ? 'QR Expired' : `${mins}:${secs}`}
                </span>
              </div>

              <div>
                <div className="text-4xl font-black text-slate-900 tracking-tight">
                  ₹{Number(activeOrder.exactAmount).toFixed(2)}
                </div>
                {activeOrder.exactAmount !== activeOrder.baseAmount && (
                  <p className="text-[11px] font-bold text-amber-700 mt-1">
                    Includes ₹{(activeOrder.exactAmount - activeOrder.baseAmount).toFixed(2)} unique counter verification paise
                  </p>
                )}
                {activeOrder.customerUserId && activeOrder.customerUserId !== 'WALKIN_COUNTER' && (
                  <p className="text-xs text-slate-600 mt-1 font-semibold">Ref: {activeOrder.customerUserId}</p>
                )}
              </div>

              <div className="inline-block p-5 bg-white rounded-3xl border-2 border-slate-900 shadow-lg">
                <QRCodeSVG value={activeOrder.upiIntentUrl} size={236} level="M" includeMargin={false} />
              </div>

              <div className="text-xs text-slate-500 font-medium">
                Accepts Google Pay, PhonePe, Paytm, BHIM, Amazon Pay &amp; all bank UPI apps
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleCopyPayLink}
                  className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold flex items-center gap-1.5 min-h-[40px]"
                >
                  {copyStatus ? <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" /> : <Copy className="w-3.5 h-3.5" aria-hidden="true" />}
                  {copyStatus || 'Copy Remote Pay Link'}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveOrder(null)}
                  className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 text-xs font-bold min-h-[40px]"
                >
                  Cancel / Clear
                </button>
              </div>
            </div>
          )}
        </section>
      </div>

      {recentCollections.length > 0 && (
        <section className="bg-white rounded-3xl border border-slate-200/80 shadow-subtle p-6">
          <h2 className="text-sm font-extrabold text-slate-900 mb-3">Verified in This Kiosk Session</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <caption className="sr-only">Recent counter kiosk collections</caption>
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th scope="col" className="pb-2 font-bold">Order ID</th>
                  <th scope="col" className="pb-2 font-bold">Exact Amount</th>
                  <th scope="col" className="pb-2 font-bold">UTR Number</th>
                  <th scope="col" className="pb-2 font-bold">Payer / App</th>
                  <th scope="col" className="pb-2 font-bold text-right">Receipt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {recentCollections.map((item) => (
                  <tr key={item.orderId}>
                    <td className="py-2.5 font-mono font-semibold text-slate-900">{item.orderId}</td>
                    <td className="py-2.5 font-extrabold text-emerald-700">₹{Number(item.exactAmount).toFixed(2)}</td>
                    <td className="py-2.5 font-mono text-slate-700">{item.utrNumber || 'Confirmed'}</td>
                    <td className="py-2.5 text-slate-600">{item.senderName || item.bankAppName || 'UPI'}</td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => openPrintableReceipt(item)}
                        className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold"
                      >
                        Print
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};
