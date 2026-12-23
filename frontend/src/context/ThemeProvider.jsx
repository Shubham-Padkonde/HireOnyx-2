import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { ThemeContext } from './ThemeContext';

export default function ThemeProvider({ children }) {
  const [dark, setDark] = useState(() => {
    try { return localStorage.getItem('hn-theme') !== 'light'; }
    catch { return true; }
  });
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#131415' : '#f8f8f6');
    document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', dark ? 'dark light' : 'light dark');
  }, [dark]);
  useEffect(() => {
    function sync(event) {
      if (event.key !== 'hn-theme' && event.key !== null) return;
      try {
        if (event.storageArea === localStorage) setDark(localStorage.getItem('hn-theme') !== 'light');
      } catch { /* Keep the current tab's preference. */ }
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  const value = useMemo(() => ({
    dark,
    toggle(next = !dark) {
      setDark(next);
      try { localStorage.setItem('hn-theme', next ? 'dark' : 'light'); }
      catch { /* Browsing without storage still supports theme changes. */ }
    },
  }), [dark]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}
