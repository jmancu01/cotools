import {
  hostName,
  type Request,
  type Event,
  type Provider,
} from "../../shared/protocol";
import {
  buildPrompt,
  parsePlan,
  type Tool,
  type Target,
  type Definition,
} from "../../shared/tools";
import { themePrompt, parseTheme, maxThemeLength } from "../../sdk/theme";

export const providerName = { claude: "Claude Code", codex: "Codex" };

// A separate session prevents the generator from inheriting a chat transcript.
export function generate(
  target: Target | null,
  request: string,
  current: Tool | undefined,
  signal: AbortSignal,
  provider: Provider,
) {
  const prompt = target
    ? buildPrompt(target, request, current?.target ? current.plan : undefined)
    : themePrompt(request, current?.target === null ? current.plan : undefined);
  return new Promise<Definition>((resolve, reject) => {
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
          if ((event.provider ?? "claude") !== provider)
            return fail("Update the bridge with npm run setup.");
          if (!event.signedIn)
            return fail(
              "Sign in to " + providerName[provider] + " in Terminal first.",
            );
          port.postMessage({
            type: "send",
            provider,
            prompt,
          } satisfies Request);
          break;
        case "delta":
          text += event.text;
          if (text.length > (target ? 4096 : maxThemeLength))
            fail("The response was too long. Try a simpler change.");
          break;
        case "done":
          port.disconnect();
          try {
            resolve(
              target
                ? { target, plan: parsePlan(text) }
                : { target: null, plan: parseTheme(text) },
            );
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
    port.postMessage({ type: "status", provider } satisfies Request);
  });
}
