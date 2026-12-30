// For other programs (docs/interface.md): the models ("provider/id") that refused fast mode, one list for all sessions.
import { kvGet, kvSet } from "../shared/phidb.ts";
import { phiHome } from "../shared/phi-home.ts";

export const fastFallbacks = (home = phiHome()): string[] => { const v = kvGet<unknown>("fast-fallbacks", [], home); return Array.isArray(v) ? v.map(String) : []; };
export const setFastFallbacks = (keys: string[], home = phiHome()): void => { kvSet("fast-fallbacks", keys, home); };
