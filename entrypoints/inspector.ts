import { controls, inspect, observe } from "../page/inspect";
import {
  cancelPick,
  highlight,
  pick,
  pickConfirm,
  pickStep,
} from "../page/picker";

// The side panel injects this file into the "cotools" user script world before
// each inspector call. It installs one API object per document.
const version = 1;
export default defineUnlistedScript(() => {
  const scope = globalThis as typeof globalThis & {
    __cotools?: { version: number };
  };
  if (scope.__cotools?.version === version) return;
  scope.__cotools = {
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
