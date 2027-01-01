/** Things read once for the whole page and not again at every chat that is opened. */
const read = new Map<string, number>();
const MINUTE = 60_000;

/** Whether `key` was read in the last minute. */
export const isRecent = (key: string, now = Date.now()) => now - (read.get(key) ?? -Infinity) < MINUTE;
export const markRead = (key: string, now = Date.now()) => void read.set(key, now);
