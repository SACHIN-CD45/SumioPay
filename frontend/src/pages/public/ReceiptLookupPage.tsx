import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Search,
  Receipt,
  CheckCircle2,
  Printer,
  ShieldCheck,
  AlertCircle,
  ArrowLeft,
  Clock,
} from 'lucide-react';
import { SeoHead } from '../../components/SeoHead';
import { api } from '../../lib/api';
import { openDisputeEvidenceBundle, openPrintableReceipt } from '../../lib/receiptPrint';

interface ReceiptLookupResult {
  paid: boolean;
  orderId: string;
  status: string;
  appName?: string;
  baseAmount: number;
  exactAmount: number;
  utrNumber?: string;
  utr?: string;
  bankAppName?: string;
  senderName?: string;
  customerEmail?: string;
  customerUserId?: string;
  paidAt?: string;
  createdAt?: string;
  isTest?: boolean;
  merchantName?: string;
  websiteName?: string;
  merchantGstin?: string;
  kycVerified?: boolean;
  billDetails?: any;
}

export const ReceiptLookupPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const [orderId, setOrderId] = useState<string>(() => searchParams.get('orderId') || '');
  const [email, setEmail] = useState<string>(() => searchParams.get('email') || '');
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [receipt, setReceipt] = useState<ReceiptLookupResult | null>(null);

  const performLookup = async (targetOrderId: string, targetEmail: string) => {
    setErrorMsg('');
    setReceipt(null);
    try {
      setLoading(true);
      const res = await api.post('/public/receipt-lookup', {
        orderId: targetOrderId.trim(),
        email: targetEmail.trim().toLowerCase(),
      });
      if (res.data?.success && res.data?.data) {
        setReceipt(res.data.data);
      } else {
        setErrorMsg(res.data?.message || 'Receipt not found.');
      }
    } catch (err: any) {
      setErrorMsg(
        err.response?.data?.message ||
          'No payment record found matching that Order ID and email address.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const qOrder = searchParams.get('orderId');
    const qEmail = searchParams.get('email');
    if (qOrder && qEmail) {
      performLookup(qOrder, qEmail);
    }
  }, [searchParams]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await performLookup(orderId, email);
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <SeoHead
        title="Self-Serve UPI Receipt & Tax Invoice Finder — SumioPay"
        description="Look up your UPI payment status, verify UTR number, and download official GST receipt or bank proof PDF."
        noIndex
      />

      <header className="bg-white border-b border-slate-200 px-6 py-4">
        <div className="max-w-3xl mx-auto flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2.5 text-slate-900 font-extrabold text-lg">
            <img src="/sumiopay-icon.png" alt="SumioPay" className="w-8 h-8 rounded-lg object-contain" />
            <span>SumioPay Receipt Portal</span>
          </Link>
          <Link
            to="/"
            className="text-xs font-bold text-slate-600 hover:text-slate-900 flex items-center gap-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" /> Home
          </Link>
        </div>
      </header>

      <main className="flex-1 max-w-3xl w-full mx-auto px-4 py-10 space-y-6">
        <div className="bg-white rounded-3xl border border-slate-200/80 shadow-subtle p-6 sm:p-8 space-y-6">
          <div>
            <h1 className="text-2xl font-extrabold text-slate-900 flex items-center gap-2.5">
              <Receipt className="w-6 h-6 text-indigo-600" aria-hidden="true" />
              Find Your Payment Receipt
            </h1>
            <p className="text-sm text-slate-600 mt-1">
              Enter your SumioPay Order ID and the purchase email address to verify UTR settlement or download your Tax Receipt PDF.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-4" aria-labelledby="receipt-lookup-heading">
            <div>
              <label htmlFor="receipt-order-id" className="block text-xs font-bold text-slate-700 mb-1.5">
                Order Reference ID *
              </label>
              <input
                id="receipt-order-id"
                name="orderId"
                type="text"
                required
                spellCheck={false}
                autoCapitalize="none"
                autoCorrect="off"
                placeholder="e.g. ORD-20261129-A1B2C3"
                value={orderId}
                onChange={(e) => setOrderId(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm font-mono bg-slate-50 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label htmlFor="receipt-email" className="block text-xs font-bold text-slate-700 mb-1.5">
                Buyer Email Address *
              </label>
              <input
                id="receipt-email"
                name="email"
                type="email"
                autoComplete="email"
                spellCheck={false}
                required
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={loading}
                className="w-full sm:w-auto px-6 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold flex items-center justify-center gap-2 transition min-h-[44px] disabled:opacity-60"
              >
                <Search className="w-4 h-4" aria-hidden="true" />
                {loading ? 'Searching Verified Ledger...' : 'Find Verified Receipt'}
              </button>
            </div>
          </form>

          {errorMsg && (
            <div role="alert" className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          {receipt && (
            <div role="status" aria-live="polite" className="pt-4 border-t border-slate-200 space-y-5">
              {!receipt.paid ? (
                <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 flex items-start gap-3">
                  <Clock className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="text-xs space-y-1">
                    <div className="font-extrabold">Order Found — Status: {receipt.status}</div>
                    <p>
                      Order <strong>{receipt.orderId}</strong> (₹{Number(receipt.exactAmount || receipt.baseAmount).toFixed(2)}) has not completed bank confirmation yet. If money was debited, allow up to 30 seconds or check with merchant support.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <CheckCircle2 className="w-6 h-6 text-emerald-600" aria-hidden="true" />
                      <div>
                        <div className="text-sm font-extrabold text-slate-900">
                          {receipt.websiteName || receipt.merchantName || 'Verified Merchant'}
                        </div>
                        <div className="text-xs text-slate-500">
                          {receipt.merchantGstin ? `GSTIN: ${receipt.merchantGstin}` : 'Direct Bank UPI Settlement'}
                        </div>
                      </div>
                    </div>

                    <div className="text-right">
                      <div className="text-2xl font-black text-emerald-700">
                        ₹{Number(receipt.exactAmount || receipt.baseAmount).toFixed(2)}
                      </div>
                      {receipt.kycVerified && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-full">
                          <ShieldCheck className="w-3 h-3" aria-hidden="true" /> KYC Verified Merchant
                        </span>
                      )}
                    </div>
                  </div>

                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-white p-4 rounded-xl border border-emerald-100">
                    <div>
                      <dt className="text-slate-500 font-semibold">Order ID</dt>
                      <dd className="font-mono font-bold text-slate-900 mt-0.5">{receipt.orderId}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500 font-semibold">Bank UTR Number</dt>
                      <dd className="font-mono font-bold text-slate-900 mt-0.5">{receipt.utrNumber || 'Bank Credit Matched'}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500 font-semibold">Payment App / Bank</dt>
                      <dd className="font-semibold text-slate-900 mt-0.5">{receipt.bankAppName || 'UPI Direct'}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500 font-semibold">Confirmed On (IST)</dt>
                      <dd className="font-semibold text-slate-900 mt-0.5">
                        {receipt.paidAt ? new Date(receipt.paidAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'Settled'}
                      </dd>
                    </div>
                  </dl>

                  <div className="flex flex-wrap gap-3">
                    <button
                      type="button"
                      onClick={() => openPrintableReceipt(receipt)}
                      className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-2 min-h-[44px]"
                    >
                      <Printer className="w-4 h-4" aria-hidden="true" /> Print / Save Tax Receipt PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => openDisputeEvidenceBundle(receipt)}
                      className="px-4 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-xs font-bold flex items-center gap-2 min-h-[44px]"
                    >
                      <ShieldCheck className="w-4 h-4 text-indigo-600" aria-hidden="true" /> Download Payment Proof PDF
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
