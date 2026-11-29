import React, { useState, useEffect } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { ShieldCheck, KeyRound, Copy, Check, AlertCircle, Lock, ShieldOff } from 'lucide-react';
import type { AxiosInstance } from 'axios';

interface TwoFactorSecurityCardProps {
  apiClient: AxiosInstance;
  statusEndpoint?: string;
  setupEndpoint: string;
  enableEndpoint: string;
  disableEndpoint: string;
  initialEnabled?: boolean;
  darkTheme?: boolean;
  title?: string;
  subtitle?: string;
  onStatusChanged?: (enabled: boolean) => void;
}

export const TwoFactorSecurityCard: React.FC<TwoFactorSecurityCardProps> = ({
  apiClient,
  statusEndpoint,
  setupEndpoint,
  enableEndpoint,
  disableEndpoint,
  initialEnabled = false,
  darkTheme = false,
  title = 'Authenticator 2FA Security (TOTP)',
  subtitle = 'Protect logins with Google Authenticator, 1Password, or Authy + 8 single-use recovery backup codes.',
  onStatusChanged,
}) => {
  const [enabled, setEnabled] = useState<boolean>(initialEnabled);
  const [backupRemaining, setBackupRemaining] = useState<number>(0);
  const [setupData, setSetupData] = useState<{
    secret: string;
    otpauthUri: string;
    setupToken: string;
  } | null>(null);
  const [verifyCode, setVerifyCode] = useState<string>('');
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [disablePassword, setDisablePassword] = useState<string>('');
  const [disableCode, setDisableCode] = useState<string>('');
  const [disableOpen, setDisableOpen] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [copiedSecret, setCopiedSecret] = useState<string>('');

  useEffect(() => {
    setEnabled(initialEnabled);
  }, [initialEnabled]);

  useEffect(() => {
    if (!statusEndpoint) return;
    apiClient
      .get(statusEndpoint)
      .then((res) => {
        if (res.data?.success && res.data?.data) {
          setEnabled(Boolean(res.data.data.twoFactorEnabled));
          setBackupRemaining(Number(res.data.data.backupCodesRemaining || 0));
        }
      })
      .catch(() => {});
  }, [apiClient, statusEndpoint]);

  const handleStartSetup = async () => {
    setStatusMsg(null);
    try {
      setBusy(true);
      const res = await apiClient.post(setupEndpoint, {});
      if (res.data?.success && res.data?.data) {
        setSetupData(res.data.data);
        setVerifyCode('');
        setBackupCodes(null);
      } else {
        setStatusMsg({ ok: false, text: res.data?.message || 'Could not initialize 2FA setup.' });
      }
    } catch (err: any) {
      setStatusMsg({ ok: false, text: err.response?.data?.message || 'Failed to start 2FA setup.' });
    } finally {
      setBusy(false);
    }
  };

  const handleEnable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!setupData) return;
    setStatusMsg(null);
    try {
      setBusy(true);
      const res = await apiClient.post(enableEndpoint, {
        setupToken: setupData.setupToken,
        code: verifyCode.trim(),
      });
      if (res.data?.success) {
        setEnabled(true);
        setSetupData(null);
        setVerifyCode('');
        setBackupCodes(res.data.data?.backupCodes || []);
        setBackupRemaining((res.data.data?.backupCodes || []).length);
        setStatusMsg({ ok: true, text: res.data.message || '2FA Authenticator enabled!' });
        onStatusChanged?.(true);
      } else {
        setStatusMsg({ ok: false, text: res.data?.message || 'Verification failed.' });
      }
    } catch (err: any) {
      setStatusMsg({ ok: false, text: err.response?.data?.message || 'Invalid 6-digit code.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDisable = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
    try {
      setBusy(true);
      const res = await apiClient.post(disableEndpoint, {
        password: disablePassword,
        code: disableCode.trim(),
      });
      if (res.data?.success) {
        setEnabled(false);
        setDisableOpen(false);
        setDisablePassword('');
        setDisableCode('');
        setBackupCodes(null);
        setBackupRemaining(0);
        setStatusMsg({ ok: true, text: res.data.message || '2FA disabled.' });
        onStatusChanged?.(false);
      } else {
        setStatusMsg({ ok: false, text: res.data?.message || 'Could not disable 2FA.' });
      }
    } catch (err: any) {
      setStatusMsg({ ok: false, text: err.response?.data?.message || 'Failed to disable 2FA.' });
    } finally {
      setBusy(false);
    }
  };

  const copyValue = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSecret(label);
      setTimeout(() => setCopiedSecret(''), 2000);
    } catch {
      setCopiedSecret('Copy failed');
      setTimeout(() => setCopiedSecret(''), 2000);
    }
  };

  const cardBg = darkTheme
    ? 'bg-slate-900 border border-slate-800 text-white'
    : 'bg-white border border-slate-200/80 text-slate-900 shadow-subtle';
  const subText = darkTheme ? 'text-slate-400' : 'text-slate-500';
  const innerBg = darkTheme ? 'bg-slate-950 border-slate-800' : 'bg-slate-50 border-slate-200';
  const inputCls = darkTheme
    ? 'w-full p-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs font-mono focus:outline-none focus:border-amber-500'
    : 'w-full p-2.5 rounded-xl bg-white border border-slate-300 text-slate-900 text-xs font-mono focus:outline-none focus:border-indigo-500';

  return (
    <section className={`p-6 rounded-3xl space-y-4 ${cardBg}`}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-extrabold flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-emerald-500" aria-hidden="true" />
            <span>{title}</span>
            <span
              className={`text-[10px] font-extrabold uppercase px-2.5 py-0.5 rounded-full border ${
                enabled
                  ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
                  : 'bg-amber-500/15 text-amber-500 border-amber-500/30'
              }`}
            >
              {enabled ? 'Enabled' : 'Not Configured'}
            </span>
          </h2>
          <p className={`text-xs mt-1 ${subText}`}>{subtitle}</p>
        </div>

        {!enabled && !setupData && (
          <button
            type="button"
            disabled={busy}
            onClick={handleStartSetup}
            className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs flex items-center gap-2 shrink-0 min-h-[40px]"
          >
            <KeyRound className="w-4 h-4" aria-hidden="true" />
            <span>Enable 2FA Authenticator</span>
          </button>
        )}

        {enabled && !disableOpen && (
          <button
            type="button"
            onClick={() => setDisableOpen(true)}
            className="px-4 py-2.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-500 font-bold text-xs flex items-center gap-2 shrink-0 min-h-[40px]"
          >
            <ShieldOff className="w-4 h-4" aria-hidden="true" />
            <span>Disable 2FA</span>
          </button>
        )}
      </div>

      {statusMsg && (
        <div
          role={statusMsg.ok ? 'status' : 'alert'}
          className={`p-3 rounded-xl text-xs font-semibold flex items-start gap-2 border ${
            statusMsg.ok
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-400'
          }`}
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{statusMsg.text}</span>
        </div>
      )}

      {setupData && (
        <form onSubmit={handleEnable} className={`p-5 rounded-2xl border space-y-4 ${innerBg}`}>
          <div className="flex flex-col sm:flex-row items-center gap-5">
            <div className="p-3 bg-white rounded-2xl border border-slate-200 shrink-0">
              <QRCodeSVG value={setupData.otpauthUri} size={136} level="M" />
            </div>
            <div className="space-y-2.5 text-xs flex-1">
              <div className="font-bold">Step 1: Scan QR in Google Authenticator, Authy, or 1Password</div>
              <p className={subText}>Or paste this setup secret manually:</p>
              <div className="flex items-center gap-2">
                <code className="px-2.5 py-1.5 rounded-lg bg-slate-900 text-emerald-400 font-mono text-[11px] break-all">
                  {setupData.secret}
                </code>
                <button
                  type="button"
                  onClick={() => copyValue(setupData.secret, 'Copied secret')}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-200 text-slate-900 font-bold text-[11px] flex items-center gap-1 shrink-0"
                >
                  {copiedSecret === 'Copied secret' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedSecret === 'Copied secret' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <div role="status" aria-live="polite" className="sr-only">
                {copiedSecret}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
            <div>
              <label htmlFor="totp-verify-input" className="block text-xs font-bold mb-1">
                Step 2: Enter 6-Digit Code from App *
              </label>
              <input
                id="totp-verify-input"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                required
                placeholder="123456"
                value={verifyCode}
                onChange={(e) => setVerifyCode(e.target.value.replace(/\D/g, ''))}
                className={inputCls}
              />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold min-h-[40px]"
              >
                {busy ? 'Verifying...' : 'Verify & Activate 2FA'}
              </button>
              <button
                type="button"
                onClick={() => setSetupData(null)}
                className="px-3 py-2.5 rounded-xl border border-slate-400/40 text-xs font-semibold min-h-[40px]"
              >
                Cancel
              </button>
            </div>
          </div>
        </form>
      )}

      {backupCodes && backupCodes.length > 0 && (
        <div className={`p-4 rounded-2xl border space-y-3 ${innerBg}`}>
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-xs font-extrabold text-amber-500">
                Save Your 8 Single-Use Recovery Backup Codes Now
              </div>
              <p className={`text-[11px] ${subText}`}>
                Store these offline. If you lose your phone, any unused code unlocks your account once.
              </p>
            </div>
            <button
              type="button"
              onClick={() => copyValue(backupCodes.join('\n'), 'Copied backup codes')}
              className="px-3 py-1.5 rounded-lg bg-slate-800 text-white text-[11px] font-bold flex items-center gap-1.5 shrink-0"
            >
              {copiedSecret === 'Copied backup codes' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedSecret === 'Copied backup codes' ? 'Copied' : 'Copy All'}</span>
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-xs font-bold">
            {backupCodes.map((c) => (
              <div key={c} className="px-2.5 py-1.5 rounded-lg bg-slate-900 text-emerald-300 text-center">
                {c}
              </div>
            ))}
          </div>
        </div>
      )}

      {enabled && !backupCodes && backupRemaining > 0 && (
        <p className={`text-[11px] font-medium ${subText}`}>
          {backupRemaining} single-use recovery backup code{backupRemaining === 1 ? '' : 's'} remaining.
        </p>
      )}

      {disableOpen && (
        <form onSubmit={handleDisable} className={`p-4 rounded-2xl border space-y-3 ${innerBg}`}>
          <div className="text-xs font-extrabold text-rose-500 flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5" aria-hidden="true" />
            Confirm Password &amp; Authenticator Code to Disable 2FA
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="disable-2fa-pass" className="block text-xs font-bold mb-1">
                Account Password *
              </label>
              <input
                id="disable-2fa-pass"
                type="password"
                autoComplete="current-password"
                required
                value={disablePassword}
                onChange={(e) => setDisablePassword(e.target.value)}
                className={inputCls}
              />
            </div>
            <div>
              <label htmlFor="disable-2fa-code" className="block text-xs font-bold mb-1">
                6-Digit 2FA / Backup Code *
              </label>
              <input
                id="disable-2fa-code"
                type="text"
                autoComplete="one-time-code"
                required
                value={disableCode}
                onChange={(e) => setDisableCode(e.target.value)}
                placeholder="123456 or ABCD-1234"
                className={inputCls}
              />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold min-h-[38px]"
            >
              {busy ? 'Disabling...' : 'Confirm Disable 2FA'}
            </button>
            <button
              type="button"
              onClick={() => setDisableOpen(false)}
              className="px-3 py-2 rounded-xl border border-slate-400/40 text-xs font-semibold min-h-[38px]"
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  );
};
