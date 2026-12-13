import { offscreen } from "../../extension/background.js";
import type { AssistantEvent } from "../protocol";
import type { Settings } from "../../entrypoints/sidepanel/settings";

// The Prompt API requires a document. Use the existing offscreen page for
// document-based generation and long HTTP streams. Only the port verified
// below receives the selected provider's configuration, never a broadcast.
export function generate(
  settings: Settings,
  system: string,
  messages: unknown[],
  live: { signal: AbortSignal; onEvent: (event: AssistantEvent) => void },
) {
  return new Promise<string>((resolve, reject) => {
    const { signal } = live;
    signal.throwIfAborted();
    const name = crypto.randomUUID();
    let connected: ReturnType<typeof browser.runtime.connect> | undefined;
    let closed = false;
    const timer = setTimeout(
      () => finish(new Error("The model page did not connect.")),
      10000,
    );
    function finish(error?: unknown, text?: string) {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      browser.runtime.onConnect.removeListener(accept);
      signal.removeEventListener("abort", cancel);
      connected?.disconnect();
      if (error) reject(error);
      else resolve(text ?? "");
    }
    const cancel = () => finish(signal.reason);
    function accept(port: ReturnType<typeof browser.runtime.connect>) {
      if (
        port.name !== name ||
        port.sender?.id !== browser.runtime.id ||
        port.sender.url !== new URL("/offscreen.html", location.href).href
      )
        return;
      browser.runtime.onConnect.removeListener(accept);
      connected = port;
      clearTimeout(timer);
      port.onDisconnect.addListener(() => {
        void browser.runtime.lastError;
        finish(new Error("The model page disconnected."));
      });
      port.onMessage.addListener((message) => {
        if (closed) return;
        if (message.type === "done") finish(undefined, message.text);
        else if (message.type === "error") finish(new Error(message.message));
        else if (message.type === "event") live.onEvent(message.event);
      });
      const { provider, apiKey, apiModel, baseUrl, model } = settings;
      try {
        port.postMessage({
          settings: { provider, apiKey, apiModel, baseUrl, model },
          system,
          messages,
        });
      } catch (error) {
        finish(error);
      }
    }
    browser.runtime.onConnect.addListener(accept);
    signal.addEventListener("abort", cancel, { once: true });
    void offscreen({ op: "chat", name }).catch(finish);
  });
}
