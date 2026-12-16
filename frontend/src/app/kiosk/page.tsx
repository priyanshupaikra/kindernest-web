'use client';

import Link from 'next/link';
import React, { useState } from 'react';
import { Icon } from '../../components/Icon';

export default function KioskPage() {
  const [mode, setMode] = useState<'GUARDIAN' | 'STAFF'>('GUARDIAN');
  const [pin, setPin] = useState('');
  const [status, setStatus] = useState<string | null>(null);

  const pressDigit = (d: string) => {
    if (pin.length < 6) setPin((p) => p + d);
  };

  const handleSubmit = () => {
    if (pin.length < 4) {
      setStatus('Please enter a 4 to 6 digit PIN.');
      return;
    }
    if (mode === 'GUARDIAN') {
      setStatus('Verified! Samarth Yadav checked in.');
    } else {
      setStatus('Staff PIN verified.');
    }
    setPin('');
  };

  return (
    <div className="flex min-h-screen flex-col bg-gemini-bg p-6 text-gemini-text">
      <header className="mx-auto flex w-full max-w-3xl flex-col items-center justify-between gap-3 sm:flex-row">
        <Link href="/" className="flex items-center gap-2.5">
          <img
            src="/icons/app_icon.png"
            alt="Kindernest"
            className="h-10 w-10 rounded-xl object-contain"
          />
          <span className="google-sans-flex text-lg font-medium">Kindernest Front-Desk Kiosk</span>
        </Link>

        <div className="flex gap-1.5 rounded-full bg-gemini-surface p-1">
          <button
            type="button"
            onClick={() => setMode('GUARDIAN')}
            className={`min-h-[40px] rounded-full px-4 text-xs font-medium transition ${
              mode === 'GUARDIAN' ? 'bg-gemini-pill text-gemini-pillText' : 'text-gemini-muted'
            }`}
          >
            Guardian QR / PIN
          </button>
          <button
            type="button"
            onClick={() => setMode('STAFF')}
            className={`min-h-[40px] rounded-full px-4 text-xs font-medium transition ${
              mode === 'STAFF' ? 'bg-gemini-pill text-gemini-pillText' : 'text-gemini-muted'
            }`}
          >
            Staff Clock / Switch
          </button>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center py-8">
        <div className="w-full rounded-4xl border border-gemini-border bg-gemini-surfaceAlt p-6 text-center">
          <Icon name={mode === 'GUARDIAN' ? 'qr_code_scanner' : 'badge'} size={36} className="text-gemini-primary" />
          <h1 className="google-sans-flex mt-3 text-xl font-medium">
            {mode === 'GUARDIAN' ? 'Enter Guardian Check-In PIN' : 'Enter Staff PIN'}
          </h1>
          <p className="mt-1 text-xs text-gemini-muted">
            Quick front-desk check-in.
          </p>

          <div className="mt-5 rounded-2xl border border-gemini-border bg-gemini-bg py-4 font-mono text-3xl tracking-[0.4em]">
            {pin ? '•'.repeat(pin.length) : '------'}
          </div>

          {status && (
            <div className="mt-4 rounded-2xl bg-gemini-pill px-4 py-2.5 text-xs font-medium text-gemini-pillText">
              {status}
            </div>
          )}

          <div className="mt-5 grid grid-cols-3 gap-2.5">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => pressDigit(d)}
                className="min-h-[56px] rounded-2xl bg-gemini-surface font-mono text-xl font-medium transition hover:bg-gemini-hover"
              >
                {d}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setPin('')}
              className="min-h-[56px] rounded-2xl bg-gemini-surface text-sm font-medium text-gemini-muted hover:bg-gemini-hover"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => pressDigit('0')}
              className="min-h-[56px] rounded-2xl bg-gemini-surface font-mono text-xl font-medium hover:bg-gemini-hover"
            >
              0
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              className="flex min-h-[56px] items-center justify-center rounded-2xl bg-gemini-primary text-white dark:text-black"
              aria-label="Verify PIN"
            >
              <Icon name="arrow_forward" size={24} />
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}
