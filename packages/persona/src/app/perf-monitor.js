const DEFAULT_WINDOW_MS = 2000;
const MAX_SAMPLES_PER_NAME = 512;

/**
 * Create a small, rolling performance sampler.
 *
 * Each measure name retains at most MAX_SAMPLES_PER_NAME samples. The native
 * performance timeline is used for marks and measures; this module only keeps
 * the numeric durations needed for its rolling summary.
 */
export function createPerfMonitor({ windowMs = DEFAULT_WINDOW_MS } = {}) {
  if (!Number.isFinite(windowMs) || windowMs <= 0) {
    throw new RangeError('windowMs must be a positive finite number');
  }

  const series = new Map();

  function getSeries(name) {
    let entry = series.get(name);
    if (!entry) {
      entry = {
        times: new Float64Array(MAX_SAMPLES_PER_NAME),
        durations: new Float64Array(MAX_SAMPLES_PER_NAME),
        head: 0,
        length: 0,
        lastMs: 0,
      };
      series.set(name, entry);
    }
    return entry;
  }

  function prune(entry, now) {
    const cutoff = now - windowMs;
    while (entry.length > 0 && entry.times[entry.head] < cutoff) {
      entry.head = (entry.head + 1) % MAX_SAMPLES_PER_NAME;
      entry.length -= 1;
    }
  }

  function record(name, duration, now) {
    const entry = getSeries(name);
    prune(entry, now);

    let index;
    if (entry.length < MAX_SAMPLES_PER_NAME) {
      index = (entry.head + entry.length) % MAX_SAMPLES_PER_NAME;
      entry.length += 1;
    } else {
      // Overwrite the oldest sample when the bounded ring is full.
      index = entry.head;
      entry.head = (entry.head + 1) % MAX_SAMPLES_PER_NAME;
    }

    entry.times[index] = now;
    entry.durations[index] = duration;
    entry.lastMs = duration;
  }

  function mark(name) {
    return performance.mark(name);
  }

  function measure(name, startMark) {
    const result = performance.measure(name, startMark);
    record(name, result.duration, performance.now());
    return result.duration;
  }

  function stats() {
    const now = performance.now();
    const summary = {};

    for (const [name, entry] of series) {
      prune(entry, now);
      if (entry.length === 0) {
        series.delete(name);
        continue;
      }

      const values = new Array(entry.length);
      let total = 0;
      let max = 0;
      for (let i = 0; i < entry.length; i += 1) {
        const index = (entry.head + i) % MAX_SAMPLES_PER_NAME;
        const duration = entry.durations[index];
        values[i] = duration;
        total += duration;
        if (duration > max) max = duration;
      }

      values.sort((a, b) => a - b);
      const p95Index = Math.max(0, Math.ceil(values.length * 0.95) - 1);
      summary[name] = {
        count: entry.length,
        meanMs: total / entry.length,
        maxMs: max,
        p95Ms: values[p95Index],
        lastMs: entry.lastMs,
      };
    }

    return summary;
  }

  function reset() {
    series.clear();
  }

  function report() {
    return stats();
  }

  const api = {
    mark,
    measure,
    stats,
    reset,
    report,
    installGlobal(ctx) {
      if (ctx === null || (typeof ctx !== 'object' && typeof ctx !== 'function')) {
        throw new TypeError('ctx must be an object');
      }
      ctx.perf = api;
      return api;
    },
  };

  return api;
}
