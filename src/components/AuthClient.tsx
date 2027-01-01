'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useSyncExternalStore } from 'react';
import { ArrowLeft, Check, Copy, KeyRound, LogIn, ShieldCheck, UserPlus } from 'lucide-react';
import { authClient } from '@/lib/client/authClient';
import { TacticalFrame } from './TacticalFrame';

type AuthTab = 'login' | 'register' | 'recover';

export function AuthClient() {
  const router = useRouter();
  const auth = useSyncExternalStore(
    authClient.subscribe,
    authClient.getSnapshot,
    authClient.getServerSnapshot,
  );

  const [tab, setTab] = useState<AuthTab>('login');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Login form
  const [loginUsername, setLoginUsername] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Register form
  const [regUsername, setRegUsername] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regRepeat, setRegRepeat] = useState('');
  const [issuedRecoveryCode, setIssuedRecoveryCode] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  // Recover form
  const [recCode, setRecCode] = useState('');
  const [recUsername, setRecUsername] = useState('');
  const [recPassword, setRecPassword] = useState('');
  const [recRepeat, setRecRepeat] = useState('');

  const switchTab = (next: AuthTab) => {
    setTab(next);
    setError(null);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const res = await authClient.login({
      username: loginUsername,
      password: loginPassword,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error || 'Login failed.');
      return;
    }
    router.push('/profile');
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const res = await authClient.register({
      username: regUsername,
      email: regEmail,
      password: regPassword,
      repeatPassword: regRepeat,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error || 'Registration failed.');
      return;
    }
    if (res.recoveryCode) {
      setIssuedRecoveryCode(res.recoveryCode);
    } else {
      router.push('/profile');
    }
  };

  const handleRecover = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const res = await authClient.recover({
      recoveryCode: recCode,
      username: recUsername.trim() || undefined,
      newPassword: recPassword,
      repeatPassword: recRepeat,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error || 'Recovery failed.');
      return;
    }
    router.push('/profile');
  };

  const handleCopyRecovery = async () => {
    if (!issuedRecoveryCode) return;
    try {
      await navigator.clipboard.writeText(issuedRecoveryCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <main className="sd-bg-grid min-h-screen w-full px-4 py-8 lg:px-10">
      <div className="mx-auto flex w-full max-w-lg flex-col gap-6">
        <header
          className="flex items-center justify-between gap-4 border-b pb-4"
          style={{ borderColor: 'var(--sd-border)' }}
        >
          <Link
            href="/"
            className="sd-chamfer-sm flex min-h-[42px] items-center gap-1.5 border px-3 py-1.5 text-sm font-medium whitespace-nowrap shrink-0 hover:opacity-85"
            style={{
              backgroundColor: 'var(--sd-surface)',
              borderColor: 'var(--sd-border)',
              color: 'var(--sd-text)',
            }}
          >
            <ArrowLeft className="h-4 w-4" />
            Main Menu
          </Link>
          <h1 className="sd-display text-3xl font-bold leading-none">
            COMMANDER ACCESS
          </h1>
        </header>

        {issuedRecoveryCode ? (
          <TacticalFrame className="flex flex-col gap-4">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="h-6 w-6 shrink-0" style={{ color: 'var(--sd-success)' }} />
              <h2 className="sd-display text-2xl font-bold leading-none">
                SAVE YOUR RECOVERY CODE
              </h2>
            </div>
            <p className="text-sm" style={{ color: 'var(--sd-text-muted)' }}>
              Store this one-time code somewhere safe. It is shown only once and is required to
              recover your account or update sensitive profile settings.
            </p>
            <div
              className="sd-chamfer-sm flex items-center justify-between gap-3 border px-4 py-3"
              style={{
                backgroundColor: 'var(--sd-bg)',
                borderColor: 'var(--sd-accent-border)',
              }}
            >
              <code
                data-testid="issued-recovery-code"
                className="sd-mono text-lg font-bold tracking-wider"
                style={{ color: 'var(--sd-accent)' }}
              >
                {issuedRecoveryCode}
              </code>
              <button
                type="button"
                onClick={() => void handleCopyRecovery()}
                className="sd-chamfer-sm sd-mono flex h-9 items-center gap-1.5 border px-3 text-xs font-bold uppercase whitespace-nowrap shrink-0"
                style={{
                  backgroundColor: 'var(--sd-surface-alt)',
                  borderColor: 'var(--sd-border)',
                  color: 'var(--sd-text)',
                }}
              >
                {copiedCode ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedCode ? 'Copied' : 'Copy'}
              </button>
            </div>
            <button
              type="button"
              data-testid="continue-after-register-btn"
              onClick={() => router.push('/profile')}
              className="sd-chamfer-sm sd-display min-h-[48px] w-full text-xl font-bold uppercase"
              style={{
                backgroundColor: 'var(--sd-accent)',
                color: 'var(--sd-accent-text)',
              }}
            >
              I Saved My Code — Continue
            </button>
          </TacticalFrame>
        ) : (
          <TacticalFrame className="flex flex-col gap-5">
            {auth.user && (
              <div
                className="sd-chamfer-sm flex items-center justify-between gap-3 border px-3.5 py-2.5 text-xs"
                style={{
                  backgroundColor: 'var(--sd-bg)',
                  borderColor: 'var(--sd-border)',
                }}
              >
                <span>
                  Signed in as <strong>{auth.user.username}</strong>
                </span>
                <Link
                  href="/profile"
                  className="sd-mono font-bold uppercase"
                  style={{ color: 'var(--sd-accent)' }}
                >
                  Open Profile
                </Link>
              </div>
            )}

            {/* Tabs */}
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                data-testid="auth-tab-login"
                onClick={() => switchTab('login')}
                className="sd-chamfer-sm sd-mono flex h-10 items-center justify-center gap-1.5 border text-xs font-bold uppercase whitespace-nowrap"
                style={{
                  backgroundColor: tab === 'login' ? 'var(--sd-surface-alt)' : 'var(--sd-bg)',
                  borderColor: tab === 'login' ? 'var(--sd-accent)' : 'var(--sd-border)',
                  color: tab === 'login' ? 'var(--sd-accent)' : 'var(--sd-text)',
                }}
              >
                <LogIn className="h-3.5 w-3.5" />
                Login
              </button>
              <button
                type="button"
                data-testid="auth-tab-register"
                onClick={() => switchTab('register')}
                className="sd-chamfer-sm sd-mono flex h-10 items-center justify-center gap-1.5 border text-xs font-bold uppercase whitespace-nowrap"
                style={{
                  backgroundColor: tab === 'register' ? 'var(--sd-surface-alt)' : 'var(--sd-bg)',
                  borderColor: tab === 'register' ? 'var(--sd-accent)' : 'var(--sd-border)',
                  color: tab === 'register' ? 'var(--sd-accent)' : 'var(--sd-text)',
                }}
              >
                <UserPlus className="h-3.5 w-3.5" />
                Register
              </button>
              <button
                type="button"
                data-testid="auth-tab-recover"
                onClick={() => switchTab('recover')}
                className="sd-chamfer-sm sd-mono flex h-10 items-center justify-center gap-1.5 border text-xs font-bold uppercase whitespace-nowrap"
                style={{
                  backgroundColor: tab === 'recover' ? 'var(--sd-surface-alt)' : 'var(--sd-bg)',
                  borderColor: tab === 'recover' ? 'var(--sd-accent)' : 'var(--sd-border)',
                  color: tab === 'recover' ? 'var(--sd-accent)' : 'var(--sd-text)',
                }}
              >
                <KeyRound className="h-3.5 w-3.5" />
                Recover
              </button>
            </div>

            {error && (
              <div
                role="alert"
                className="sd-chamfer-sm sd-mono border px-3 py-2 text-xs font-semibold"
                style={{
                  backgroundColor: 'rgba(244, 63, 94, 0.14)',
                  borderColor: 'var(--sd-danger)',
                  color: 'var(--sd-danger)',
                }}
              >
                {error}
              </div>
            )}

            {tab === 'login' && (
              <form onSubmit={(e) => void handleLogin(e)} className="flex flex-col gap-3.5">
                <label className="flex flex-col gap-1.5 text-xs font-medium" style={{ color: 'var(--sd-text-muted)' }}>
                  Username
                  <input
                    type="text"
                    required
                    value={loginUsername}
                    onChange={(e) => setLoginUsername(e.target.value)}
                    placeholder="Commander_01"
                    className="sd-mono h-10 border px-3 text-sm"
                    style={{
                      backgroundColor: 'var(--sd-bg)',
                      borderColor: 'var(--sd-border)',
                      color: 'var(--sd-text)',
                    }}
                  />
                </label>
                <label className="flex flex-col gap-1.5 text-xs font-medium" style={{ color: 'var(--sd-text-muted)' }}>
                  Password
                  <input
                    type="password"
                    required
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="••••••••"
                    className="sd-mono h-10 border px-3 text-sm"
                    style={{
                      backgroundColor: 'var(--sd-bg)',
                      borderColor: 'var(--sd-border)',
                      color: 'var(--sd-text)',
                    }}
                  />
                </label>
                <button
                  type="submit"
                  disabled={busy}
                  data-testid="auth-login-submit"
                  className="sd-chamfer-sm sd-display mt-1 min-h-[46px] text-xl font-bold uppercase disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--sd-accent)',
                    color: 'var(--sd-accent-text)',
                  }}
                >
                  {busy ? 'Authenticating...' : 'Sign In'}
                </button>
              </form>
            )}

            {tab === 'register' && (
              <form onSubmit={(e) => void handleRegister(e)} className="flex flex-col gap-3.5">
                <label className="flex flex-col gap-1.5 text-xs font-medium" style={{ color: 'var(--sd-text-muted)' }}>
                  Username (3–24 letters, numbers, underscores)
                  <input
                    type="text"
                    required
                    value={regUsername}
                    onChange={(e) => setRegUsername(e.target.value)}
                    placeholder="Vanguard_Alpha"
                    className="sd-mono h-10 border px-3 text-sm"
                    style={{
                      backgroundColor: 'var(--sd-bg)',
                      borderColor: 'var(--sd-border)',
                      color: 'var(--sd-text)',
                    }}
                  />
                </label>
                <label className="flex flex-col gap-1.5 text-xs font-medium" style={{ color: 'var(--sd-text-muted)' }}>
                  Email (optional)
                  <input
                    type="email"
                    value={regEmail}
                    onChange={(e) => setRegEmail(e.target.value)}
                    placeholder="commander@example.com"
                    className="sd-mono h-10 border px-3 text-sm"
                    style={{
                      backgroundColor: 'var(--sd-bg)',
                      borderColor: 'var(--sd-border)',
                      color: 'var(--sd-text)',
                    }}
                  />
                </label>
                <label className="flex flex-col gap-1.5 text-xs font-medium" style={{ color: 'var(--sd-text-muted)' }}>
                  Password (min 6 characters)
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    className="sd-mono h-10 border px-3 text-sm"
                    style={{
                      backgroundColor: 'var(--sd-bg)',
                      borderColor: 'var(--sd-border)',
                      color: 'var(--sd-text)',
                    }}
                  />
                </label>
                <label className="flex flex-col gap-1.5 text-xs font-medium" style={{ color: 'var(--sd-text-muted)' }}>
                  Confirm Password
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={regRepeat}
                    onChange={(e) => setRegRepeat(e.target.value)}
                    className="sd-mono h-10 border px-3 text-sm"
                    style={{
                      backgroundColor: 'var(--sd-bg)',
                      borderColor: 'var(--sd-border)',
                      color: 'var(--sd-text)',
                    }}
                  />
                </label>
                <button
                  type="submit"
                  disabled={busy}
                  data-testid="auth-register-submit"
                  className="sd-chamfer-sm sd-display mt-1 min-h-[46px] text-xl font-bold uppercase disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--sd-accent)',
                    color: 'var(--sd-accent-text)',
                  }}
                >
                  {busy ? 'Creating Account...' : 'Create Account'}
                </button>
              </form>
            )}

            {tab === 'recover' && (
              <form onSubmit={(e) => void handleRecover(e)} className="flex flex-col gap-3.5">
                <label className="flex flex-col gap-1.5 text-xs font-medium" style={{ color: 'var(--sd-text-muted)' }}>
                  Recovery Code (XXXX-XXXX-XXXX-XXXX)
                  <input
                    type="text"
                    required
                    value={recCode}
                    onChange={(e) => setRecCode(e.target.value.toUpperCase())}
                    placeholder="ABCD-EFGH-JKLM-NPQR"
                    className="sd-mono h-10 border px-3 text-sm uppercase"
                    style={{
                      backgroundColor: 'var(--sd-bg)',
                      borderColor: 'var(--sd-border)',
                      color: 'var(--sd-text)',
                    }}
                  />
                </label>
                <label className="flex flex-col gap-1.5 text-xs font-medium" style={{ color: 'var(--sd-text-muted)' }}>
                  Username (optional)
                  <input
                    type="text"
                    value={recUsername}
                    onChange={(e) => setRecUsername(e.target.value)}
                    placeholder="Optional username"
                    className="sd-mono h-10 border px-3 text-sm"
                    style={{
                      backgroundColor: 'var(--sd-bg)',
                      borderColor: 'var(--sd-border)',
                      color: 'var(--sd-text)',
                    }}
                  />
                </label>
                <label className="flex flex-col gap-1.5 text-xs font-medium" style={{ color: 'var(--sd-text-muted)' }}>
                  New Password
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={recPassword}
                    onChange={(e) => setRecPassword(e.target.value)}
                    className="sd-mono h-10 border px-3 text-sm"
                    style={{
                      backgroundColor: 'var(--sd-bg)',
                      borderColor: 'var(--sd-border)',
                      color: 'var(--sd-text)',
                    }}
                  />
                </label>
                <label className="flex flex-col gap-1.5 text-xs font-medium" style={{ color: 'var(--sd-text-muted)' }}>
                  Confirm New Password
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={recRepeat}
                    onChange={(e) => setRecRepeat(e.target.value)}
                    className="sd-mono h-10 border px-3 text-sm"
                    style={{
                      backgroundColor: 'var(--sd-bg)',
                      borderColor: 'var(--sd-border)',
                      color: 'var(--sd-text)',
                    }}
                  />
                </label>
                <button
                  type="submit"
                  disabled={busy}
                  data-testid="auth-recover-submit"
                  className="sd-chamfer-sm sd-display mt-1 min-h-[46px] text-xl font-bold uppercase disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--sd-accent)',
                    color: 'var(--sd-accent-text)',
                  }}
                >
                  {busy ? 'Recovering...' : 'Reset Password & Sign In'}
                </button>
              </form>
            )}
          </TacticalFrame>
        )}
      </div>
    </main>
  );
}
