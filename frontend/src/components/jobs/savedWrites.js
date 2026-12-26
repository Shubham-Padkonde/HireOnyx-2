// One coordinator per signed-in session. Navigation can unmount the initiating
// card before a write finishes. A fresh shortlist must not race that write.
export function createSavedWrites() {
  const pending = new Map();
  return {
    track(id, operation) {
      const write = operation.finally(() => pending.delete(id));
      pending.set(id, write);
      return write;
    },
    async beforeRead(signal, id) {
      const blocking = () => id ? pending.has(id) : pending.size > 0;
      while (blocking()) {
        await Promise.allSettled(id ? [pending.get(id)] : pending.values());
        signal.throwIfAborted();
      }
    },
  };
}
