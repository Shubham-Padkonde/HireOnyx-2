import { useEffect, useRef, useState } from 'react';

// Tabs may miss timer ticks while the user reads their email. Recalculate
// from the deadline on return. The API still enforces its own cooldown.
export function useResendTimer() {
  const [remaining, setRemaining] = useState(0);
  const deadline = useRef(0);
  const active = remaining > 0;
  useEffect(() => {
    if (!active) return;
    const update = () => setRemaining(Math.max(0, Math.ceil((deadline.current - Date.now()) / 1000)));
    const timer = setInterval(update, 1000);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [active]);

  function start(seconds) {
    deadline.current = Date.now() + seconds * 1000;
    setRemaining(seconds);
  }
  return [remaining, start];
}
