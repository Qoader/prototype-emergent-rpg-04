/**
 * Fans snapshots out to listeners. The world ticks every frame, but most
 * frames change nothing the UI shows: publishing only changed snapshots keeps
 * Svelte from re-rendering per frame.
 */
export function createSnapshotPublisher<T>(read: () => T) {
  const listeners = new Set<(snapshot: T) => void>();
  let lastPublished = '';
  const publish = () => {
    if (!listeners.size) return;
    const value = read();
    const serialized = JSON.stringify(value);
    if (serialized === lastPublished) return;
    lastPublished = serialized;
    listeners.forEach((listener) => listener(value));
  };
  const subscribe = (listener: (snapshot: T) => void) => {
    listeners.add(listener);
    const value = read();
    lastPublished = JSON.stringify(value);
    listener(value);
    return () => listeners.delete(listener);
  };
  return { publish, subscribe };
}
