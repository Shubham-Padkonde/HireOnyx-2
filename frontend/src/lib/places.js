export const cities = ['Bengaluru', 'Pune', 'Mumbai', 'Hyderabad', 'Delhi', 'Chennai', 'Kolkata', 'Remote'];
const aliases = new Map([
  ['bangalore','Bengaluru'], ['new delhi','Delhi'], ['bombay','Mumbai'],
  ['madras','Chennai'], ['calcutta','Kolkata'], ['work from home','Remote'],
]);
export function knownPlace(value) {
  const key = value?.trim().toLowerCase();
  return cities.find(city => city.toLowerCase() === key) || aliases.get(key);
}

export function jobsUrl(term, location) {
  const params = new URLSearchParams();
  if (term.trim()) params.set('q', term.trim());
  if (location.trim()) params.set('location', knownPlace(location) || location.trim());
  return '/jobs' + (params.size ? '?' + params : '');
}
