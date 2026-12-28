'use client';

import { useEffect, useState } from 'react';

function Firework() {
  return (
    <svg viewBox="0 0 40 40" className="new-year-firework" aria-hidden="true" fill="none">
      {Array.from({ length: 12 }, (_, i) => {
        const angle = i * Math.PI / 6;
        const inner = i % 2 ? 8 : 6;
        const outer = i % 2 ? 15 : 19;
        return <line key={i} x1={20 + Math.cos(angle) * inner} y1={20 + Math.sin(angle) * inner}
          x2={20 + Math.cos(angle) * outer} y2={20 + Math.sin(angle) * outer}
          stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />;
      })}
      <circle cx="20" cy="20" r="2" fill="currentColor" />
    </svg>
  );
}

function useNewYearSeason() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const update = () => {
      const date = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Sao_Paulo', year: 'numeric', month: 'numeric',
      }).formatToParts(new Date());
      const year = Number(date.find(part => part.type === 'year')?.value);
      const month = Number(date.find(part => part.type === 'month')?.value);
      setVisible((year === 2026 && month === 12) || (year === 2027 && month === 1));
    };
    update();
    const timer = window.setInterval(update, 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return visible;
}

export function NewYearDecorations() {
  const visible = useNewYearSeason();
  if (!visible) return null;
  return (
    <div className="new-year-decorations" aria-hidden="true">
      <span className="new-year-decoration-left"><Firework /></span>
      <span className="new-year-decoration-right"><Firework /></span>
      <span className="new-year-confetti">✦ · ✧ · ✦</span>
    </div>
  );
}

export function NewYearBanner() {
  const visible = useNewYearSeason();
  if (!visible) return null;
  return (
    <div className="new-year-banner">
      <Firework />
      <span>Feliz Ano Novo 2027 com o DeliveryHub!</span>
      <Firework />
    </div>
  );
}
