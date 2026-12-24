import { useMemo } from "react";
import { createStore, type Store } from "#web/platform/store/store.ts";

interface StoredStoreOptions {
  readonly followOtherWindows?: boolean;
  readonly session?: boolean;
}

export function createStoredStore<T>(
  key: string,
  decode: (saved: unknown) => T,
  options: StoredStoreOptions = {},
): Store<T> {
  const read = () => {
    try {
      return decode(JSON.parse(storage(options).getItem(key) ?? "null"));
    } catch {
      return decode(null);
    }
  };
  const store = createStore(read());
  const reload = (event: StorageEvent) => {
    if (event.key === key || event.key === null) store.set(read());
  };
  let subscribers = 0;
  return {
    getSnapshot: store.getSnapshot,
    subscribe: (listener) => {
      if (subscribers++ === 0 && options.followOtherWindows) {
        store.set(read());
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
    },
  };
}

export function useStoredStore<T>(
  key: string,
  decode: (saved: unknown) => T,
  followOtherWindows = false,
): Store<T> {
  return useMemo(
    () => createStoredStore(key, decode, { followOtherWindows }),
    [key, decode, followOtherWindows],
  );
}

function storage({ session }: StoredStoreOptions) {
  return session === true ? sessionStorage : localStorage;
}
