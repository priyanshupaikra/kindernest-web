'use client';

import React, { useState } from 'react';
import { Icon } from './Icon';
import { useTheme } from './Providers';
import { apiFetch, PortalRole, setSession } from '../lib/api';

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

interface RoleLoginCardProps {
  title: string;
  placeholderEmail: string;
  allowedRoles: PortalRole[];
  onAuthenticated: () => void;
}

export function RoleLoginCard({
  title,
  placeholderEmail,
  allowedRoles,
  onAuthenticated,
}: RoleLoginCardProps) {
  const { dark, toggleDark } = useTheme();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ access_token: string; refresh_token?: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const claims = decodeJwtPayload(res.access_token);
      const role = claims.role ?? 'PARENT';

      if (!allowedRoles.includes(role)) {
        setError(`Please sign in with an ${title} account.`);
        setLoading(false);
        return;
      }

      setSession({
        token: res.access_token,
        ...(res.refresh_token ? { refreshToken: res.refresh_token } : {}),
        userId: claims.sub,
        orgId: claims.org_id,
        branchId: claims.branch_id,
        role,
      });

      try {
        const me = await apiFetch<{ user?: { fullName?: string } }>('/me');
        if (me?.user?.fullName) {
          setSession({ fullName: me.user.fullName });
        }
      } catch {
        // Ignore if /me fails
      }

      onAuthenticated();
    } catch {
      setError('Invalid email or password. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center bg-gemini-bg p-4 text-gemini-text">
      <button
        type="button"
        onClick={toggleDark}
        className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-gemini-surface text-gemini-muted transition hover:bg-gemini-hover"
        aria-label="Toggle theme"
      >
        <Icon name={dark ? 'light_mode' : 'dark_mode'} size={20} />
      </button>

      <div className="w-full max-w-md rounded-4xl border border-gemini-border bg-gemini-surfaceAlt p-6 sm:p-8">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <img
              src="/icons/app_icon.png"
              alt="Kindernest"
              className="h-10 w-10 rounded-xl object-contain"
            />
            <div>
              <h1 className="google-sans-flex text-xl font-medium">Kindernest</h1>
              <p className="text-xs text-gemini-muted">Sign in to continue</p>
            </div>
          </div>
          <span className="rounded-full bg-gemini-pill px-3.5 py-1 text-xs font-medium text-gemini-pillText">
            {title}
          </span>
        </div>

        {error && (
          <div className="mt-4 rounded-2xl bg-red-50 px-4 py-2.5 text-xs text-allergy dark:bg-red-950/40">
            {error}
          </div>
        )}

        <form onSubmit={handleLogin} className="mt-5 space-y-3">
          <input
            type="email"
            required
            placeholder={placeholderEmail}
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
            className="min-h-[48px] w-full rounded-full bg-gemini-pill text-sm font-medium text-gemini-pillText transition hover:opacity-90 disabled:opacity-60"
          >
            {loading ? 'Signing in...' : `Sign in as ${title}`}
          </button>
        </form>
      </div>
    </div>
  );
}
