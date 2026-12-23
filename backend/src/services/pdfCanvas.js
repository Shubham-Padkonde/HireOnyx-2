const MAX_PIXELS = 10_000_000;
const MAX_LIVE_PIXELS = 16_000_000;

// PDF.js may keep multiple scratch layers alive at once. Limit their combined
// area, as native pixel buffers do not count towards the V8 heap limit.
function boundedCanvasFactory(createCanvas) {
  return class LimitedCanvases {
    #pixels = 0;

    create(width, height) {
      width = Math.ceil(width);
      height = Math.ceil(height);
      const pixels = width * height;
      if (!(width > 0 && height > 0 && width <= 10000 && height <= 10000 &&
          pixels <= MAX_PIXELS && this.#pixels + pixels <= MAX_LIVE_PIXELS)) throw new RangeError();
      const canvas = createCanvas(width, height);
      this.#pixels += pixels;
      return { canvas, context: canvas.getContext('2d'), pixels };
    }

    reset(target, width, height) {
      this.destroy(target);
      Object.assign(target, this.create(width, height));
    }

    destroy(target) {
      if (!target.canvas) return;
      target.canvas.width = target.canvas.height = 1;
      target.canvas = target.context = null;
      this.#pixels -= target.pixels;
    }
  };
}

module.exports = { boundedCanvasFactory, MAX_PIXELS };
