// Run before the first paint. Keep this script on the same origin under CSP.
try {
  if (localStorage.getItem('hn-theme') === 'light') {
    document.documentElement.classList.remove('dark');
    document.querySelector('meta[name="color-scheme"]').content = 'light dark';
    document.querySelector('meta[name="theme-color"]').content = '#f8f8f6';
  }
} catch { /* Dark is also the default when browser storage is disabled. */ }
