import { createContext, useContext } from 'react';

/** What the pages need to know about the in-page runtime. */
export interface RuntimeInfo {
  reset: () => Promise<void>;
  timings: { engine: number; load: number; seed: number };
  fresh: boolean;
}

export const RuntimeContext = createContext<RuntimeInfo | null>(null);
export const useRuntimeInfo = (): RuntimeInfo | null => useContext(RuntimeContext);
