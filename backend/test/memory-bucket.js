// The disposable local demo and automated tests never use a live bucket.
module.exports = function memoryBucket() {
  if (process.env.NODE_ENV !== 'test') throw new Error('Expected isolated tests.');
  const files = new Map();
  return {
    async put(id, bytes) {
      if (files.has(id)) throw new Error('Already exists.');
      files.set(id, Buffer.from(bytes));
    },
    async get(id) {
      if (!files.has(id)) throw new Error('File unavailable.');
      return Buffer.from(files.get(id));
    },
    async remove(id) {
      files.delete(id);
    },
  };
};
