'use client';

import React, { useEffect, useRef, useState } from 'react';

interface TeddyBearProps {
  /** When true the bear closes its eyes and covers them with its paws (password entry). */
  closeEyes?: boolean;
  className?: string;
}

const MAX_PUPIL_OFFSET = 4.5;

export function TeddyBear({ closeEyes = false, className = '' }: TeddyBearProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [look, setLook] = useState({ x: 0, y: 0 });

  // Pupils follow the cursor anywhere on the page.
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const el = svgRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height * 0.5;
      const dx = e.clientX - cx;
      const dy = e.clientY - cy;
      const dist = Math.hypot(dx, dy) || 1;
      const strength = Math.min(1, dist / 150);
      setLook({
        x: (dx / dist) * MAX_PUPIL_OFFSET * strength,
        y: (dy / dist) * MAX_PUPIL_OFFSET * strength,
      });
    };
    window.addEventListener('mousemove', onMove);
    return () => window.removeEventListener('mousemove', onMove);
  }, []);

  const eyes = [78, 122];

  return (
    <svg
      ref={svgRef}
      viewBox="0 0 200 190"
      className={className}
      role="img"
      aria-label="Teddy bear mascot"
    >
      {/* Body */}
      <ellipse cx="100" cy="168" rx="46" ry="34" fill="#B97A45" />
      <ellipse cx="100" cy="172" rx="26" ry="22" fill="#E8C39A" />

      {/* Ears */}
      <circle cx="52" cy="50" r="22" fill="#B97A45" />
      <circle cx="52" cy="50" r="12" fill="#E8C39A" />
      <circle cx="148" cy="50" r="22" fill="#B97A45" />
      <circle cx="148" cy="50" r="12" fill="#E8C39A" />

      {/* Head */}
      <circle cx="100" cy="98" r="58" fill="#C98A52" />

      {/* Muzzle */}
      <ellipse cx="100" cy="120" rx="26" ry="20" fill="#F0D2AE" />
      <ellipse cx="100" cy="111" rx="8" ry="5.5" fill="#3B2314" />
      <path
        d="M100 116 V124 M100 124 Q92 132 86 127 M100 124 Q108 132 114 127"
        stroke="#3B2314"
        strokeWidth="2.5"
        strokeLinecap="round"
        fill="none"
      />

      {/* Cheeks */}
      <circle cx="62" cy="116" r="8" fill="#F4A6A0" opacity="0.55" />
      <circle cx="138" cy="116" r="8" fill="#F4A6A0" opacity="0.55" />

      {/* Eyes */}
      {eyes.map((ex) => (
        <g key={ex}>
          {/* Open eye */}
          <g
            style={{
              transformOrigin: `${ex}px 92px`,
              transform: closeEyes ? 'scaleY(0.05)' : 'scaleY(1)',
              transition: 'transform 180ms ease',
            }}
          >
            <circle cx={ex} cy="92" r="11" fill="#FFFFFF" />
            <circle
              cx={ex + look.x}
              cy={92 + look.y}
              r="5.5"
              fill="#2A1608"
              style={{ transition: 'cx 60ms linear, cy 60ms linear' }}
            />
            <circle cx={ex + look.x + 1.8} cy={92 + look.y - 1.8} r="1.6" fill="#FFFFFF" />
          </g>
          {/* Closed eye lid */}
          <path
            d={`M${ex - 10} 92 Q${ex} 100 ${ex + 10} 92`}
            stroke="#3B2314"
            strokeWidth="3"
            strokeLinecap="round"
            fill="none"
            style={{ opacity: closeEyes ? 1 : 0, transition: 'opacity 150ms ease' }}
          />
        </g>
      ))}

      {/* Arms + paws rise from below and cover the eyes */}
      {[
        { id: 'l', x1: 84, y1: 94, x2: 56, y2: 205, tx: -6 },
        { id: 'r', x1: 116, y1: 94, x2: 144, y2: 205, tx: 6 },
      ].map((a) => (
        <g
          key={a.id}
          style={{
            transform: closeEyes
              ? 'translate(0, 0) rotate(0deg)'
              : `translate(${a.tx * 3}px, 115px) rotate(${a.tx * 1.5}deg)`,
            transformOrigin: `${a.x2}px ${a.y2}px`,
            opacity: closeEyes ? 1 : 0,
            transition: 'transform 380ms cubic-bezier(.34,1.3,.5,1), opacity 220ms ease',
          }}
        >
          {/* arm outline + fur */}
          <line x1={a.x1} y1={a.y1} x2={a.x2} y2={a.y2} stroke="#8C5A2E" strokeWidth="34" strokeLinecap="round" />
          <line x1={a.x1} y1={a.y1} x2={a.x2} y2={a.y2} stroke="#B97A45" strokeWidth="29" strokeLinecap="round" />
          {/* paw */}
          <circle cx={a.x1} cy={a.y1 - 2} r="19" fill="#C98A52" stroke="#8C5A2E" strokeWidth="2.5" />
          {/* toe lines */}
          <path
            d={`M${a.x1 - 7} ${a.y1 - 18} v6 M${a.x1} ${a.y1 - 20} v7 M${a.x1 + 7} ${a.y1 - 18} v6`}
            stroke="#8C5A2E"
            strokeWidth="2"
            strokeLinecap="round"
          />
          {/* pad highlight */}
          <ellipse cx={a.x1} cy={a.y1 + 3} rx="8" ry="6" fill="#E8C39A" opacity="0.85" />
        </g>
      ))}
    </svg>
  );
}
