import { hostName, type Request, type Event } from "../../shared/protocol";
import {
  buildPrompt,
  parsePlan,
  type Plan,
  type Target,
} from "../../shared/tools";

// Use a fresh session so page tools never inherit the chat transcript.
export function generate(
  target: Target,
  request: string,
  current: Plan | undefined,
  signal: AbortSignal,
) {
  return new Promise<Plan>((resolve, reject) => {
    const port = browser.runtime.connectNative(hostName);
    let text = "";
    function fail(message: string) {
      port.disconnect();
      reject(new Error(message));
    }
    signal.addEventListener("abort", () => fail("Generation stopped."), {
      once: true,
    });
    port.onDisconnect.addListener(() => {
      void browser.runtime.lastError;
      reject(
        new Error("Bridge disconnected. Reconnect from chat and try again."),
      );
    });
    port.onMessage.addListener((event: Event) => {
      switch (event.type) {
        case "status":
          if (!event.signedIn)
            return fail("Sign in to Claude Code in Terminal first.");
          port.postMessage({
            type: "send",
            prompt: buildPrompt(target, request, current),
          } satisfies Request);
          break;
        case "delta":
          text += event.text;
          if (text.length > 4096)
            fail("The response was too long. Try a simpler change.");
          break;
        case "done":
          port.disconnect();
          try {
            resolve(parsePlan(text));
          } catch (e) {
            reject(e);
          }
          break;
        case "error":
          fail(event.message);
          break;
        case "cancelled":
          fail("Generation stopped.");
      }
    });
    port.postMessage({ type: "status" } satisfies Request);
  });
}
