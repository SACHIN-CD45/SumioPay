import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { adminApi } from '../../lib/api';
import { Loader2, KeyRound } from 'lucide-react';
import { SeoHead } from '../../components/SeoHead';

export const SuperAdminLoginPage: React.FC = () => {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpRequired, setTotpRequired] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const res = await adminApi.post('/login', {
        email,
        password,
        ...(totpRequired && totpCode.trim() ? { totpCode: totpCode.trim() } : {}),
      });
      if (res.data.success) {
        localStorage.setItem('sumiopay_superadmin_token', res.data.token);
        navigate('/superadmin/dashboard');
      } else if (res.data.twoFactorRequired || res.data.code === 'TWO_FACTOR_REQUIRED') {
        setTotpRequired(true);
        setError(res.data.message || 'Enter your 6-digit SuperAdmin Authenticator code.');
      } else {
        setError(res.data.message || 'Login failed');
      }
    } catch (err: any) {
      setError(err.response?.data?.message || err.message || 'Invalid superadmin credentials');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center items-center px-4 py-12 relative">
      <SeoHead
        title="Restricted Admin Access — SumioPay"
        description="Restricted administrative portal."
        noIndex
      />
      <div className="w-full max-w-sm bg-white border border-amber-200 rounded-3xl p-8 shadow-card relative z-10">
        <div className="text-center mb-6">
          <img src="/sumiopay-icon.png" alt="SumioPay" className="w-12 h-12 rounded-2xl mx-auto shadow-md mb-2 object-contain" />
          <h1 className="text-xl font-extrabold text-slate-900 tracking-tight">SuperAdmin Console</h1>
          <p className="text-xs text-slate-500 mt-1">Platform Master Controller</p>
        </div>

        {error && (
          <div role="alert" className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
            {error}
          </div>
        )}

        <form onSubmit={handleLogin} className="space-y-4 text-xs">
          <div>
            <label htmlFor="sa-email" className="block text-slate-700 font-semibold mb-1">SuperAdmin Email</label>
            <input
              id="sa-email"
              name="email"
              type="email"
              autoComplete="username"
              spellCheck={false}
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 focus:outline-none focus:border-amber-500 shadow-subtle"
            />
          </div>

          <div>
            <label htmlFor="sa-password" className="block text-slate-700 font-semibold mb-1">Password</label>
            <input
              id="sa-password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 focus:outline-none focus:border-amber-500 shadow-subtle"
            />
          </div>

          {totpRequired && (
            <div>
              <label htmlFor="sa-totp" className="block text-amber-800 font-bold mb-1 flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                Authenticator 2FA or Backup Code *
              </label>
              <input
                id="sa-totp"
                name="totpCode"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                autoFocus
                placeholder="123456 or ABCD-1234"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                className="w-full bg-amber-50 border border-amber-300 rounded-xl px-3.5 py-2.5 font-mono text-slate-900 focus:outline-none focus:border-amber-600 shadow-subtle"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-xl shadow-sm transition flex items-center justify-center gap-2 min-h-[42px]"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : totpRequired ? 'Verify 2FA & Sign In' : 'Sign In to SuperAdmin'}
          </button>
        </form>
      </div>
    </div>
  );
};

export default SuperAdminLoginPage;
