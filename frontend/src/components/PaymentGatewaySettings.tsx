'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { apiFetch } from '../lib/api';
import { Icon } from './Icon';

interface GatewaySettings {
  active: 'cashfree' | 'razorpay' | 'payu' | null;
  cashfree: {
    configured: boolean;
    app_id: string;
    secret_masked: string;
    env: 'sandbox' | 'production';
    using_platform_default: boolean;
  };
  razorpay: {
    configured: boolean;
    key_id: string;
    secret_masked: string;
    using_platform_default: boolean;
  };
  payu: {
    configured: boolean;
    merchant_key: string;
    secret_masked: string;
    env: 'test' | 'production';
    using_platform_default: boolean;
  };
}

type Provider = 'cashfree' | 'razorpay' | 'payu';

const PROVIDER_LABEL: Record<Provider, string> = {
  cashfree: 'Cashfree',
  razorpay: 'Razorpay',
  payu: 'PayU',
};

const inputCls =
  'w-full rounded-xl border border-gemini-border bg-gemini-elevated px-3 py-2 font-mono text-xs focus:border-gemini-primary focus:outline-none';

/** Admin: enter the school's own Cashfree / Razorpay credentials so parent fees land in the school's account. */
export function PaymentGatewaySettings({ notify }: { notify: (msg: string) => void }) {
  const query = useQuery({
    queryKey: ['gateway-settings'],
    queryFn: () => apiFetch<GatewaySettings>('/billing/gateway-settings', { roleOverride: 'BRANCH_ADMIN' }),
    retry: false,
  });
  const data = query.data;

  const [cf, setCf] = useState({ app_id: '', secret_key: '', env: 'sandbox' as 'sandbox' | 'production' });
  const [rz, setRz] = useState({ key_id: '', key_secret: '' });
  const [pu, setPu] = useState({ merchant_key: '', salt: '', env: 'test' as 'test' | 'production' });
  const [busy, setBusy] = useState<string | null>(null);
  const [seeded, setSeeded] = useState(false);

  if (data && !seeded) {
    setSeeded(true);
    setCf({ app_id: data.cashfree.app_id, secret_key: '', env: data.cashfree.env });
    setRz({ key_id: data.razorpay.key_id, key_secret: '' });
    setPu({ merchant_key: data.payu.merchant_key, salt: '', env: data.payu.env });
  }

  const call = async <T,>(label: string, fn: () => Promise<T>) => {
    setBusy(label);
    try {
      return await fn();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Something went wrong.');
      return null;
    } finally {
      setBusy(null);
    }
  };

  const save = async (provider: Provider) => {
    const body =
      provider === 'cashfree'
        ? { cashfree: { app_id: cf.app_id, env: cf.env, ...(cf.secret_key ? { secret_key: cf.secret_key } : {}) } }
        : provider === 'razorpay'
          ? { razorpay: { key_id: rz.key_id, ...(rz.key_secret ? { key_secret: rz.key_secret } : {}) } }
          : { payu: { merchant_key: pu.merchant_key, env: pu.env, ...(pu.salt ? { salt: pu.salt } : {}) } };
    const res = await call(`save-${provider}`, () =>
      apiFetch<GatewaySettings>('/billing/gateway-settings', {
        method: 'PUT',
        roleOverride: 'BRANCH_ADMIN',
        body: JSON.stringify(body),
      }),
    );
    if (res) {
      setCf((p) => ({ ...p, secret_key: '' }));
      setRz((p) => ({ ...p, key_secret: '' }));
      setPu((p) => ({ ...p, salt: '' }));
      await query.refetch();
      notify(`${PROVIDER_LABEL[provider]} details saved.`);
    }
  };

  const test = async (provider: Provider) => {
    const res = await call(`test-${provider}`, () =>
      apiFetch<{ ok: boolean; message: string }>(`/billing/gateway-settings/${provider}/test`, {
        method: 'POST',
        roleOverride: 'BRANCH_ADMIN',
        body: JSON.stringify({}),
      }),
    );
    if (res) notify(res.message);
  };

  const makeActive = async (provider: Provider) => {
    const res = await call(`active-${provider}`, () =>
      apiFetch<GatewaySettings>('/billing/gateway-settings', {
        method: 'PUT',
        roleOverride: 'BRANCH_ADMIN',
        body: JSON.stringify({ active: provider }),
      }),
    );
    if (res) {
      await query.refetch();
      notify(`${PROVIDER_LABEL[provider]} is now used for fee payments.`);
    }
  };

  const remove = async (provider: Provider) => {
    if (!window.confirm('Remove these payment details? Parents will not be able to pay through this gateway.')) return;
    const res = await call(`remove-${provider}`, () =>
      apiFetch<GatewaySettings>(`/billing/gateway-settings/${provider}`, {
        method: 'DELETE',
        roleOverride: 'BRANCH_ADMIN',
      }),
    );
    if (res) {
      setSeeded(false);
      await query.refetch();
      notify('Payment details removed.');
    }
  };

  const card = (
    provider: Provider,
    title: string,
    info: { configured: boolean; using_platform_default: boolean },
    fields: React.ReactNode,
    canSave: boolean,
  ) => (
    <div className="rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Icon name="account_balance" size={18} className="text-gemini-primary" />
          {title}
          {data?.active === provider && (
            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
              In use
            </span>
          )}
        </div>
        <span className="text-[11px] text-gemini-muted">
          {info.configured
            ? 'Your account'
            : info.using_platform_default
              ? 'Using platform default'
              : 'Not set up'}
        </span>
      </div>
      <div className="mt-3 space-y-2">{fields}</div>
      <div className="mt-4 flex flex-wrap gap-2 text-xs">
        <button
          type="button"
          disabled={!canSave || busy !== null}
          onClick={() => void save(provider)}
          className="rounded-full bg-gemini-pill px-4 py-2 font-medium text-gemini-pillText disabled:opacity-50"
        >
          {busy === `save-${provider}` ? 'Saving...' : 'Save'}
        </button>
        <button
          type="button"
          disabled={(!info.configured && !info.using_platform_default) || busy !== null}
          onClick={() => void test(provider)}
          className="rounded-full border border-gemini-border bg-gemini-surface px-4 py-2 font-medium hover:bg-gemini-hover disabled:opacity-50"
        >
          {busy === `test-${provider}` ? 'Testing...' : 'Test connection'}
        </button>
        {data?.active !== provider && (info.configured || info.using_platform_default) && (
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void makeActive(provider)}
            className="rounded-full border border-gemini-border bg-gemini-surface px-4 py-2 font-medium hover:bg-gemini-hover disabled:opacity-50"
          >
            Use for fees
          </button>
        )}
        {info.configured && (
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void remove(provider)}
            className="rounded-full px-4 py-2 font-medium text-red-600 hover:bg-red-500/10 disabled:opacity-50"
          >
            Remove
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="mt-8 space-y-4">
      <div>
        <h2 className="google-sans-flex text-xl font-normal">Payment gateways</h2>
        <p className="mt-1 text-xs text-gemini-muted">
          Choose any one gateway, enter your school&apos;s own keys, and fee payments from parents go straight to your
          account. Secret keys are encrypted and never shown again. Parents can pay online only once a gateway is set up.
        </p>
      </div>
      {query.isLoading ? (
        <p className="text-xs text-gemini-muted">Loading...</p>
      ) : query.isError || !data ? (
        <p className="text-xs text-gemini-muted">Could not load payment settings.</p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
          {card(
            'cashfree',
            'Cashfree',
            data.cashfree,
            <>
              <input className={inputCls} placeholder="App ID" value={cf.app_id} onChange={(e) => setCf({ ...cf, app_id: e.target.value })} autoComplete="off" />
              <input
                className={inputCls}
                type="password"
                placeholder={data.cashfree.configured ? `Secret key (${data.cashfree.secret_masked}) — leave blank to keep` : 'Secret key'}
                value={cf.secret_key}
                onChange={(e) => setCf({ ...cf, secret_key: e.target.value })}
                autoComplete="new-password"
              />
              <select className={inputCls} value={cf.env} onChange={(e) => setCf({ ...cf, env: e.target.value as 'sandbox' | 'production' })}>
                <option value="sandbox">Sandbox (testing)</option>
                <option value="production">Production (live money)</option>
              </select>
            </>,
            Boolean(cf.app_id.trim()) && (Boolean(cf.secret_key.trim()) || data.cashfree.configured),
          )}
          {card(
            'razorpay',
            'Razorpay',
            data.razorpay,
            <>
              <input className={inputCls} placeholder="Key ID (rzp_...)" value={rz.key_id} onChange={(e) => setRz({ ...rz, key_id: e.target.value })} autoComplete="off" />
              <input
                className={inputCls}
                type="password"
                placeholder={data.razorpay.configured ? `Key secret (${data.razorpay.secret_masked}) — leave blank to keep` : 'Key secret'}
                value={rz.key_secret}
                onChange={(e) => setRz({ ...rz, key_secret: e.target.value })}
                autoComplete="new-password"
              />
            </>,
            Boolean(rz.key_id.trim()) && (Boolean(rz.key_secret.trim()) || data.razorpay.configured),
          )}
          {card(
            'payu',
            'PayU',
            data.payu,
            <>
              <input className={inputCls} placeholder="Merchant key" value={pu.merchant_key} onChange={(e) => setPu({ ...pu, merchant_key: e.target.value })} autoComplete="off" />
              <input
                className={inputCls}
                type="password"
                placeholder={data.payu.configured ? `Salt (${data.payu.secret_masked}) — leave blank to keep` : 'Merchant salt'}
                value={pu.salt}
                onChange={(e) => setPu({ ...pu, salt: e.target.value })}
                autoComplete="new-password"
              />
              <select className={inputCls} value={pu.env} onChange={(e) => setPu({ ...pu, env: e.target.value as 'test' | 'production' })}>
                <option value="test">Test (no real money)</option>
                <option value="production">Production (live money)</option>
              </select>
            </>,
            Boolean(pu.merchant_key.trim()) && (Boolean(pu.salt.trim()) || data.payu.configured),
          )}
        </div>
      )}
      <p className="text-[11px] text-gemini-muted">
        Cashfree, Razorpay and PayU are supported. Fees always go to your own account. Kindernest only receives
        the school&apos;s subscription payment, which is separate and not affected by these settings.
      </p>
    </div>
  );
}
