'use client';

import { useEffect, useState } from 'react';

export function ChristmasBanner() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const update = () => {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Sao_Paulo', month: 'numeric', day: 'numeric',
      }).formatToParts(new Date());
      const month = Number(parts.find(part => part.type === 'month')?.value);
      const day = Number(parts.find(part => part.type === 'day')?.value);
      setVisible(month === 12 || (month === 1 && day <= 6));
    };
    update();
    const timer = window.setInterval(update, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  if (!visible) return null;

  return (
    <div className="christmas-banner">
      <span aria-hidden="true" className="christmas-sparkle">✦ · ❄ · ✦</span>
      <span>🎄 Boas festas com o DeliveryHub!</span>
      <span aria-hidden="true" className="christmas-sparkle">✦ · ❄ · ✦</span>
    </div>
  );
}
