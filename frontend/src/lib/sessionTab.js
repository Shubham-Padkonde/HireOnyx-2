// This random selector identifies the correct HttpOnly cookie when several
// accounts share a browser. It cannot authorize a request on its own.
const key = 'hx-tab';

export function newTabHandle() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

export function tabHandle() {
  try {
    const value = sessionStorage.getItem(key);
    return /^[a-f0-9]{64}$/.test(value) ? value : null;
  } catch {
    return null;
  }
}

export function rememberTab(value) {
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
    return true;
  } catch {
    // Private browsing policies may block tab storage. Keep in-memory access.
    return false;
  }
}
