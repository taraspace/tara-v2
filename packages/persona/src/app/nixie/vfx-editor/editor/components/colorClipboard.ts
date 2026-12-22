export type ClipboardColor = [number, number, number, number];

let color: ClipboardColor | null = null;
const listeners = new Set<() => void>();

export const colorClipboard = {
  getSnapshot: (): Readonly<ClipboardColor> | null => color,
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  copy: (value: readonly number[]): void => {
    color = [value[0], value[1], value[2], value[3] ?? 1];
    listeners.forEach((listener) => listener());
  },
};
