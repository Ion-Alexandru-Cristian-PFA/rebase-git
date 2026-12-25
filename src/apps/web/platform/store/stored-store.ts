import { useMemo } from "react";
import { createStore, type Store } from "#web/platform/store/store.ts";

interface StoredStoreOptions {
  readonly followOtherWindows?: boolean;
  readonly session?: boolean;
}

export interface StoredStore<T> extends Store<T> {
  readonly catchUp: () => void;
}

export function createStoredStore<T>(
  key: string,
  decode: (saved: unknown) => T,
  options: StoredStoreOptions = {},
): StoredStore<T> {
  const load = () => {
    try {
      return storage(options).getItem(key);
    } catch {
      return null;
    }
  };
  const parse = (text: string | null) => {
    try {
      return decode(JSON.parse(text ?? "null"));
    } catch {
      return decode(null);
    }
  };
  let saved = load();
  const store = createStore(parse(saved));
  const catchUp = () => {
    const latest = load();
    if (latest === saved) return;
    saved = latest;
    store.set(parse(latest));
  };
  const reload = (event: StorageEvent) => {
    if (event.key === key || event.key === null) catchUp();
  };
  let subscribers = 0;
  return {
    catchUp,
    getSnapshot: () => {
      if (subscribers === 0 && options.followOtherWindows) catchUp();
      return store.getSnapshot();
    },
    subscribe: (listener) => {
      if (subscribers++ === 0 && options.followOtherWindows) {
        catchUp();
        window.addEventListener("storage", reload);
      }
      const unsubscribe = store.subscribe(listener);
      return () => {
        unsubscribe();
        if (--subscribers === 0 && options.followOtherWindows)
          window.removeEventListener("storage", reload);
      };
    },
    set: (next) => {
      if (Object.is(next, store.getSnapshot())) return;
      store.set(next);
      try {
        if (next === null) storage(options).removeItem(key);
        else storage(options).setItem(key, JSON.stringify(next));
      } catch {}
      saved = load();
    },
  };
}

export function useStoredStore<T>(
  key: string,
  decode: (saved: unknown) => T,
  { followOtherWindows = false }: StoredStoreOptions = {},
): Store<T> {
  return useMemo(
    () => createStoredStore(key, decode, { followOtherWindows }),
    [key, decode, followOtherWindows],
  );
}

function storage({ session }: StoredStoreOptions) {
  return session === true ? sessionStorage : localStorage;
}
