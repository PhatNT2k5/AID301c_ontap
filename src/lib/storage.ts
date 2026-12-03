// localStorage wrapper: storage may be unavailable (private mode, blocked site data),
// in which case the app still works but progress is not kept.
const PREFIX = "aid301c:";

type KeyListener = (key: string) => void;

// Local writes are what the learner did on this device; external writes come from sync.
const localWriteListeners = new Set<KeyListener>();
const externalWriteListeners = new Set<KeyListener>();

const subscribe = (set: Set<KeyListener>, listener: KeyListener) => {
  set.add(listener);
  return () => {
    set.delete(listener);
  };
};

export const onLocalWrite = (listener: KeyListener) => subscribe(localWriteListeners, listener);
export const onExternalWrite = (listener: KeyListener) => subscribe(externalWriteListeners, listener);

export const loadJson = <T>(key: string, fallback: T): T => {
  try {
    const raw = window.localStorage.getItem(PREFIX + key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
};

const writeRaw = (key: string, value: unknown): void => {
  try {
    if (value === undefined) window.localStorage.removeItem(PREFIX + key);
    else window.localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // Storage unavailable: progress only lives for this page visit.
  }
};

export const saveJson = (key: string, value: unknown): void => {
  writeRaw(key, value);
  localWriteListeners.forEach((listener) => listener(key));
};

export const removeKey = (key: string): void => {
  writeRaw(key, undefined);
  localWriteListeners.forEach((listener) => listener(key));
};

/** Writes a value that came from elsewhere (sync) and tells mounted state to reload it. */
export const applyExternal = (key: string, value: unknown): void => {
  writeRaw(key, value ?? undefined);
  externalWriteListeners.forEach((listener) => listener(key));
};
