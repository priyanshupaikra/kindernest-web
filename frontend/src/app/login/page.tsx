'use client';

import { useRouter } from 'next/navigation';
import React, { useState } from 'react';
import { Icon } from '../../components/Icon';
import { useTheme } from '../../components/Providers';
import { apiFetch, PortalRole, setSession } from '../../lib/api';

function decodeJwtPayload(token: string): {
  sub?: string;
  org_id?: string;
  branch_id?: string;
  role?: PortalRole;
} {
  try {
    const base64 = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(base64));
  } catch {
    return {};
  }
}

export default function LoginPage() {
  const router = useRouter();
  const { dark, toggleDark } = useTheme();
  const [tab, setTab] = useState<'SIGN_IN' | 'REGISTER'>('SIGN_IN');
  const [signInMethod, setSignInMethod] = useState<'CHOICE' | 'EMAIL' | 'OTP'>('CHOICE');

  // Email login state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // OTP login state
  const [phone, setPhone] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpInfo, setOtpInfo] = useState<string | null>(null);

  const finishAuth = async (accessToken: string, refreshToken?: string) => {
    const claims = decodeJwtPayload(accessToken);
    const role = claims.role ?? 'PARENT';

    setSession({
      token: accessToken,
      ...(refreshToken ? { refreshToken } : {}),
      userId: claims.sub,
      orgId: claims.org_id,
      branchId: claims.branch_id,
      role,
    });

    try {
      const me = await apiFetch<{
        user?: { fullName?: string };
        parent_relation?: 'FATHER' | 'MOTHER' | 'GUARDIAN' | null;
      }>('/me');
      setSession({
        ...(me?.user?.fullName ? { fullName: me.user.fullName } : {}),
        ...(me?.parent_relation ? { parentRelation: me.parent_relation } : {}),
      });
    } catch {
      // Ignore if /me fails
    }

    if (role === 'HQ_SUPER_ADMIN') {
      router.push('/super-admin');
    } else if (role === 'BRANCH_ADMIN' || role === 'ACCOUNTANT') {
      router.push('/admin');
    } else if (role === 'TEACHER' || role === 'STAFF') {
      router.push('/teacher');
    } else {
      router.push('/family');
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ access_token: string; refresh_token?: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim(), password }),
      });
      await finishAuth(res.access_token, res.refresh_token);
    } catch {
      setError('Invalid email or password. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setOtpInfo(null);
    setLoading(true);
    try {
      await apiFetch<{ status: string }>('/auth/otp', {
        method: 'POST',
        body: JSON.stringify({ phone: phone.trim() }),
      });
      setOtpSent(true);
      setOtpInfo(`OTP sent to ${phone.trim()}.`);
    } catch (err) {
      setOtpSent(false);
      setError(err instanceof Error ? err.message : 'This phone number is not registered.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ access_token: string; refresh_token?: string }>('/auth/otp', {
        method: 'POST',
        body: JSON.stringify({ phone: phone.trim(), code: otpCode.trim() }),
      });
      await finishAuth(res.access_token, res.refresh_token);
    } catch {
      setError('Invalid or expired OTP. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const switchTab = (nextTab: 'SIGN_IN' | 'REGISTER') => {
    setTab(nextTab);
    setSignInMethod('CHOICE');
    setError(null);
    setOtpInfo(null);
  };

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center bg-gemini-bg px-4 py-8 text-gemini-text">
      <button
        type="button"
        onClick={toggleDark}
        className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-gemini-surface text-gemini-muted transition hover:bg-gemini-hover"
        aria-label="Toggle theme"
      >
        <Icon name={dark ? 'light_mode' : 'dark_mode'} size={20} />
      </button>

      {/* Clean centered container without card box, height adjusts dynamically */}
      <div className="flex w-full max-w-[380px] flex-col">
        <div>
          {/* Centered Logo + Welcome! */}
          <div className="flex flex-col items-center text-center">
            <div className="flex items-center gap-3">
              <img
                src="/icons/app_icon.png"
                alt="Kindernest"
                className="h-14 w-14 rounded-2xl object-contain"
              />
              <span className="google-sans-flex text-3xl font-bold tracking-tight text-gemini-primary">
                Kindernest
              </span>
            </div>
            <h1 className="google-sans-flex mt-5 text-2xl font-bold tracking-tight text-gemini-text">
              Welcome!
            </h1>
          </div>

          {/* Centered Tabs: Sign In | Register */}
          <div className="mt-5 flex justify-center border-b border-gemini-border" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'SIGN_IN'}
              onClick={() => switchTab('SIGN_IN')}
              className={`relative px-5 py-2.5 text-sm font-medium transition ${
                tab === 'SIGN_IN'
                  ? 'text-gemini-text'
                  : 'text-gemini-muted hover:text-gemini-text'
              }`}
            >
              Sign In
              {tab === 'SIGN_IN' && (
                <span className="absolute bottom-0 left-3 right-3 h-[2px] rounded-full bg-gemini-primary" />
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'REGISTER'}
              onClick={() => switchTab('REGISTER')}
              className={`relative px-5 py-2.5 text-sm font-medium transition ${
                tab === 'REGISTER'
                  ? 'text-gemini-text'
                  : 'text-gemini-muted hover:text-gemini-text'
              }`}
            >
              Register
              {tab === 'REGISTER' && (
                <span className="absolute bottom-0 left-3 right-3 h-[2px] rounded-full bg-gemini-primary" />
              )}
            </button>
          </div>

          {error && (
            <div className="mt-4 rounded-2xl bg-red-50 px-4 py-2.5 text-xs text-allergy dark:bg-red-950/40">
              {error}
            </div>
          )}

          {tab === 'SIGN_IN' ? (
            signInMethod === 'CHOICE' ? (
              <div className="mt-7 space-y-3">
                <button
                  type="button"
                  onClick={() => {
                    setSignInMethod('EMAIL');
                    setError(null);
                  }}
                  className="flex min-h-[44px] w-full items-center rounded-full border border-gemini-border bg-gemini-bg px-4 text-sm font-medium text-gemini-text transition hover:bg-gemini-hover"
                >
                  <Icon name="email" size={18} className="text-gemini-text" />
                  <span className="flex-1 text-center pr-[18px]">Sign in with Email</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSignInMethod('OTP');
                    setError(null);
                    setOtpInfo(null);
                  }}
                  className="flex min-h-[44px] w-full items-center rounded-full border border-gemini-border bg-gemini-bg px-4 text-sm font-medium text-gemini-text transition hover:bg-gemini-hover"
                >
                  <Icon name="sms" size={18} className="text-gemini-text" />
                  <span className="flex-1 text-center pr-[18px]">Sign in with OTP</span>
                </button>
              </div>
            ) : signInMethod === 'EMAIL' ? (
              <div className="mt-5">
                <button
                  type="button"
                  onClick={() => {
                    setSignInMethod('CHOICE');
                    setError(null);
                  }}
                  className="mb-3 inline-flex items-center gap-1 text-xs font-medium text-gemini-muted transition hover:text-gemini-text"
                >
                  <Icon name="arrow_back" size={14} />
                  <span>All sign-in options</span>
                </button>
                <form onSubmit={handleLogin} className="space-y-3">
                  <input
                    type="email"
                    required
                    autoFocus
                    placeholder="Email address"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full rounded-2xl border border-gemini-border bg-gemini-bg px-4 py-3 text-sm focus:border-gemini-primary focus:outline-none"
                  />
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      placeholder="Password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full rounded-2xl border border-gemini-border bg-gemini-bg py-3 pl-4 pr-11 text-sm focus:border-gemini-primary focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-gemini-muted transition hover:text-gemini-text"
                    >
                      <Icon name={showPassword ? 'visibility_off' : 'visibility'} size={18} />
                    </button>
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="min-h-[44px] w-full rounded-full bg-gemini-pill px-4 text-sm font-medium text-gemini-pillText transition hover:opacity-90 disabled:opacity-60"
                  >
                    {loading ? 'Signing in...' : 'Sign in'}
                  </button>
                </form>
              </div>
            ) : (
              <div className="mt-5">
                <button
                  type="button"
                  onClick={() => {
                    setSignInMethod('CHOICE');
                    setError(null);
                    setOtpInfo(null);
                  }}
                  className="mb-3 inline-flex items-center gap-1 text-xs font-medium text-gemini-muted transition hover:text-gemini-text"
                >
                  <Icon name="arrow_back" size={14} />
                  <span>All sign-in options</span>
                </button>

                {otpInfo && (
                  <div className="mb-3 rounded-2xl bg-gemini-pill px-4 py-2.5 text-xs text-gemini-pillText">
                    {otpInfo}
                  </div>
                )}

                {!otpSent ? (
                  <form onSubmit={handleSendOtp} className="space-y-3">
                    <input
                      type="tel"
                      required
                      autoFocus
                      placeholder="+91 89447XXXXX"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="w-full rounded-2xl border border-gemini-border bg-gemini-bg px-4 py-3 font-mono text-sm focus:border-gemini-primary focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={loading}
                      className="min-h-[44px] w-full rounded-full bg-gemini-pill px-4 text-sm font-medium text-gemini-pillText transition hover:opacity-90 disabled:opacity-60"
                    >
                      {loading ? 'Sending...' : 'Send OTP'}
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleVerifyOtp} className="space-y-3">
                    <input
                      type="text"
                      required
                      autoFocus
                      placeholder="Enter 6-digit OTP"
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value)}
                      className="w-full rounded-2xl border border-gemini-border bg-gemini-bg px-4 py-3 text-center font-mono text-base tracking-widest focus:border-gemini-primary focus:outline-none"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setOtpSent(false);
                          setOtpCode('');
                          setOtpInfo(null);
                          setError(null);
                        }}
                        className="min-h-[44px] flex-1 rounded-full border border-gemini-border bg-gemini-bg text-xs font-semibold text-gemini-text hover:bg-gemini-hover"
                      >
                        Change Phone
                      </button>
                      <button
                        type="submit"
                        disabled={loading}
                        className="min-h-[44px] flex-1 rounded-full bg-gemini-pill text-xs font-semibold text-gemini-pillText transition hover:opacity-90 disabled:opacity-60"
                      >
                        {loading ? 'Verifying...' : 'Verify & Sign in'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )
          ) : (
            <div className="mt-7 space-y-3">
              <p className="text-center text-xs leading-relaxed text-gemini-muted">
                Accounts for teachers and parents are created by your school administrator. Want to
                bring Kindernest to your school?
              </p>
              <a
                href="https://xorbay.com/contact/"
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-[44px] w-full items-center rounded-full border border-gemini-border bg-gemini-bg px-4 text-sm font-medium text-gemini-text transition hover:bg-gemini-hover"
              >
                <Icon name="support_agent" size={18} className="text-gemini-text" />
                <span className="flex-1 text-center pr-[18px]">Register with Kindernest</span>
              </a>
            </div>
          )}
        </div>

      </div>

      {/* Footer link outside card */}
      <div className="mt-5 text-center">
        <a
          href="https://xorbay.com/contact/"
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Contact Us / Support (opens in a new tab)"
          className="text-xs font-medium text-gemini-muted transition hover:text-gemini-text hover:underline"
        >
          Contact Us / Support
        </a>
      </div>
    </div>
  );
}
