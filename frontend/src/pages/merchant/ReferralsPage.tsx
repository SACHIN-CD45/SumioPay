import React, { useEffect, useState } from 'react';
import {
  Gift,
  Copy,
  Check,
  Users,
  CheckCircle2,
  Clock,
  CalendarPlus,
  Share2,
} from 'lucide-react';
import { api } from '../../lib/api';

interface ReferralEntry {
  id: string;
  businessName: string;
  planTier: string;
  status: 'CREDITED' | 'TRIAL_PENDING';
  bonusDays: number;
  joinedAt: string;
}

interface ReferralStats {
  referralCode: string;
  referralPath: string;
  bonusDaysPerReferral: number;
  totalReferred: number;
  qualifiedReferrals: number;
  pendingReferrals: number;
  totalBonusDaysEarned: number;
  referrals: ReferralEntry[];
}

export const ReferralsPage: React.FC = () => {
  const [data, setData] = useState<ReferralStats | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [copiedCode, setCopiedCode] = useState<string>('');
  const [copiedLink, setCopiedLink] = useState<string>('');

  useEffect(() => {
    api
      .get('/merchant/referrals')
      .then((res) => {
        if (res.data?.success) setData(res.data.data);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const referralUrl = data
    ? `${window.location.origin}${data.referralPath}`
    : `${window.location.origin}/login?register=true`;

  const copyText = async (text: string, which: 'code' | 'link') => {
    try {
      await navigator.clipboard.writeText(text);
      if (which === 'code') {
        setCopiedCode('Copied code');
        setTimeout(() => setCopiedCode(''), 2200);
      } else {
        setCopiedLink('Copied invite link');
        setTimeout(() => setCopiedLink(''), 2200);
      }
    } catch {
      if (which === 'code') {
        setCopiedCode('Copy failed');
        setTimeout(() => setCopiedCode(''), 2200);
      } else {
        setCopiedLink('Copy failed');
        setTimeout(() => setCopiedLink(''), 2200);
      }
    }
  };

  const whatsappShareUrl = data
    ? `https://wa.me/?text=${encodeURIComponent(
        `Accept zero-fee direct bank UPI payments cleanly on SumioPay! Register using my invite link & code ${data.referralCode}: ${referralUrl}`
      )}`
    : '#';

  return (
    <div className="p-4 sm:p-8 max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight flex items-center gap-2.5">
          <Gift className="w-6 h-6 text-indigo-600" aria-hidden="true" />
          Refer &amp; Earn Free Subscription Days
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Invite software founders, diagnostic labs, or SaaS teams. You automatically receive{' '}
          <strong className="text-slate-900">+{data?.bonusDaysPerReferral || 15} Days Free</strong> on your subscription as soon as each referred business activates any paid plan.
        </p>
      </div>

      {/* Invite Banner */}
      <section className="rounded-3xl bg-gradient-to-br from-indigo-950 via-slate-900 to-indigo-900 text-white p-6 sm:p-8 shadow-lg space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs font-extrabold uppercase tracking-wider text-indigo-300">
              Your Unique Partner Code
            </div>
            <div className="text-3xl font-black font-mono tracking-wider text-white">
              {loading ? '...' : data?.referralCode || 'SUMIO-PARTNER'}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => data && copyText(data.referralCode, 'code')}
              className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-bold flex items-center gap-2 min-h-[44px]"
            >
              {copiedCode ? <Check className="w-4 h-4 text-emerald-400" aria-hidden="true" /> : <Copy className="w-4 h-4" aria-hidden="true" />}
              <span>{copiedCode || 'Copy Code'}</span>
            </button>

            <button
              type="button"
              onClick={() => copyText(referralUrl, 'link')}
              className="px-4 py-2.5 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-bold flex items-center gap-2 min-h-[44px] shadow-sm"
            >
              {copiedLink ? <Check className="w-4 h-4" aria-hidden="true" /> : <Share2 className="w-4 h-4" aria-hidden="true" />}
              <span>{copiedLink || 'Copy Invite Link'}</span>
            </button>

            <a
              href={whatsappShareUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-2 min-h-[44px]"
            >
              Share on WhatsApp
            </a>
          </div>
        </div>

        <div className="p-3.5 rounded-2xl bg-black/30 border border-white/10 font-mono text-xs text-indigo-100 break-all">
          {referralUrl}
        </div>

        <div role="status" aria-live="polite" className="sr-only">
          {copiedCode || copiedLink}
        </div>
      </section>

      {/* Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-subtle">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500">
            <span>Total Invited</span>
            <Users className="w-4 h-4 text-slate-400" aria-hidden="true" />
          </div>
          <div className="text-2xl font-black text-slate-900 mt-2">{data?.totalReferred ?? 0}</div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-subtle">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500">
            <span>Paid &amp; Credited</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" aria-hidden="true" />
          </div>
          <div className="text-2xl font-black text-emerald-700 mt-2">{data?.qualifiedReferrals ?? 0}</div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-subtle">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500">
            <span>Pending First Payment</span>
            <Clock className="w-4 h-4 text-amber-500" aria-hidden="true" />
          </div>
          <div className="text-2xl font-black text-amber-700 mt-2">{data?.pendingReferrals ?? 0}</div>
        </div>

        <div className="bg-white rounded-2xl border border-indigo-200 bg-indigo-50/40 p-5 shadow-subtle">
          <div className="flex items-center justify-between text-xs font-bold text-indigo-700">
            <span>Bonus Days Earned</span>
            <CalendarPlus className="w-4 h-4 text-indigo-600" aria-hidden="true" />
          </div>
          <div className="text-2xl font-black text-indigo-900 mt-2">+{data?.totalBonusDaysEarned ?? 0} Days</div>
        </div>
      </div>

      {/* Table */}
      <section className="bg-white rounded-3xl border border-slate-200/80 shadow-subtle p-6">
        <h2 className="text-base font-extrabold text-slate-900 mb-4">Referral Activity Ledger</h2>
        {loading ? (
          <p className="text-xs text-slate-500 py-6 text-center">Loading referrals...</p>
        ) : !data?.referrals?.length ? (
          <p className="text-xs text-slate-500 py-8 text-center">
            No businesses have joined with your invite link yet. Share your code above to start earning free subscription days!
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <caption className="sr-only">Referred merchants and credited subscription bonus days</caption>
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th scope="col" className="pb-2.5 font-bold">Business Name</th>
                  <th scope="col" className="pb-2.5 font-bold">Current Tier</th>
                  <th scope="col" className="pb-2.5 font-bold">Joined Date</th>
                  <th scope="col" className="pb-2.5 font-bold">Reward Status</th>
                  <th scope="col" className="pb-2.5 font-bold text-right">Bonus</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.referrals.map((r) => (
                  <tr key={r.id}>
                    <td className="py-3 font-bold text-slate-900">{r.businessName}</td>
                    <td className="py-3 font-mono text-slate-600">{r.planTier}</td>
                    <td className="py-3 text-slate-500">
                      {new Date(r.joinedAt).toLocaleDateString('en-IN')}
                    </td>
                    <td className="py-3">
                      {r.status === 'CREDITED' ? (
                        <span className="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold">
                          Bonus Credited
                        </span>
                      ) : (
                        <span className="px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 font-bold">
                          Awaiting Paid Plan
                        </span>
                      )}
                    </td>
                    <td className="py-3 text-right font-extrabold text-indigo-700">
                      {r.bonusDays > 0 ? `+${r.bonusDays} Days` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
