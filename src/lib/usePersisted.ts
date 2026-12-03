import { useCallback, useEffect, useRef, useState } from "react";
import { loadJson, onExternalWrite, saveJson } from "./storage";

/** State mirrored to localStorage that also reloads when sync brings a newer copy. */
export const usePersisted = <T>(key: string, fallback: T) => {
  const [value, setValue] = useState<T>(() => loadJson(key, fallback));
  const fallbackRef = useRef(fallback);
  fallbackRef.current = fallback;

  useEffect(
    () =>
      onExternalWrite((changed) => {
        if (changed === key) setValue(loadJson(key, fallbackRef.current));
      }),
    [key],
  );

  const update = useCallback(
    (fn: (prev: T) => T) =>
      setValue((prev) => {
        const next = fn(prev);
        saveJson(key, next);
        return next;
      }),
    [key],
  );
  return [value, update] as const;
};
