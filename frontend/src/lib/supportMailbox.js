// One plain public contact. Never accept a list or a mailto query string.
export function supportMailbox(value) {
  if (typeof value !== 'string' || value.length > 254 || value !== value.trim()) return null;
  const [name, domain, ...extra] = value.split('@');
  if (extra.length || !domain || name.length > 64 || !/^[a-z0-9_+-]+(?:\.[a-z0-9_+-]+)*$/i.test(name) ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(domain) ||
      /(?:^|\.)(?:invalid|example|localhost|test|example\.(?:org|com|net))$/i.test(domain)) return null;
  return value;
}
