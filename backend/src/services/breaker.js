// One probe may pass after the cool-down. In-flight calls from a previous
// generation cannot close a newly opened breaker. A breaker never retries.
class CircuitOpen extends Error {
  constructor() { super('Dependency temporarily unavailable.'); }
}
function breaker({ threshold = 3, cooldown = 15000, now = Date.now } = {}) {
  let failures = 0, until = 0, probing = false, generation = 0;
  return async function execute(fn) {
    if (probing || until > now()) throw new CircuitOpen();
    const probe = until !== 0;
    if (probe) probing = true;
    const start = generation;
    try {
      const value = await fn();
      if (generation === start) {
        failures = until = 0;
        if (probe) generation++;
      }
      return value;
    } catch (error) {
      if (start === generation && (probe || ++failures >= threshold)) {
        until = now() + cooldown;
        generation++;
      }
      throw error;
    } finally {
      if (probe) probing = false;
    }
  };
}
module.exports = { breaker, CircuitOpen };
