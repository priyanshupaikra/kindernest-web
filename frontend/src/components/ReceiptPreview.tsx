'use client';

import React, { useRef } from 'react';
import { buildReceiptHtml, ReceiptData } from '../lib/receipt';
import { Icon } from './Icon';

/** Preview of the receipt; "Download PDF" opens the browser's print dialog (choose Save as PDF). */
export function ReceiptPreview({ data, onClose }: { data: ReceiptData; onClose: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="flex h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl bg-gemini-elevated shadow-2xl">
        <div className="flex items-center justify-between border-b border-gemini-border px-5 py-3">
          <h3 className="text-sm font-bold">Receipt preview</h3>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                frame.current?.contentWindow?.focus();
                frame.current?.contentWindow?.print();
              }}
              className="inline-flex items-center gap-1.5 rounded-full bg-gemini-pill px-4 py-2 text-xs font-semibold text-white"
            >
              <Icon name="download" size={16} />
              <span>Download PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-gemini-surface hover:bg-gemini-hover"
            >
              <Icon name="close" size={18} />
            </button>
          </div>
        </div>
        <iframe ref={frame} title="Receipt" srcDoc={buildReceiptHtml(data)} className="h-full w-full flex-1 bg-white" />
      </div>
    </div>
  );
}
