import { controls, inspect, observe } from "../page/inspect";
import {
  cancelPick,
  highlight,
  pick,
  pickConfirm,
  pickStep,
} from "../page/picker";

// The side panel injects this file into the "tansy" user script world before
// each inspector call. It installs one API object per document.
const version = 1;
export default defineUnlistedScript(() => {
  const scope = globalThis as typeof globalThis & {
    __tansy?: { version: number };
  };
  if (scope.__tansy?.version === version) return;
  scope.__tansy = {
    version,
    inspect,
    controls,
    observe,
    pick,
    pickStep,
    pickConfirm,
    cancelPick,
    highlight,
  } as { version: number };
});
