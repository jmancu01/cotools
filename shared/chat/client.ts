import { channel, readUpdates, type Command, type Update } from "./protocol";

// Reconnect observers, never replay commands. A lost acknowledgement can
// mean the worker already executed the request.
export function subscribe(
  receive: (message: Exclude<Update, { type: "ack" }>) => void,
) {
  let port: ReturnType<typeof browser.runtime.connect> | undefined;
  let closed = false;
  let timer: ReturnType<typeof setTimeout>;
  const waiting = new Map<string, (error?: string) => void>();
  const lost = "Connection lost. Check the chat before sending again.";
  function reset() {
    port = undefined;
    for (const settle of waiting.values()) settle(lost);
    waiting.clear();
  }
  function connect() {
    if (closed) return;
    const p = browser.runtime.connect({ name: channel });
    port = p;
    p.onMessage.addListener(
      readUpdates((message) => {
        if (port !== p) return;
        if (message.type !== "ack") return receive(message);
        waiting.get(message.token)?.(message.error);
        waiting.delete(message.token);
      }),
    );
    p.onDisconnect.addListener(() => {
      void browser.runtime.lastError;
      if (port !== p) return;
      reset();
      if (!closed && browser.runtime.id) timer = setTimeout(connect, 250);
    });
  }
  connect();
  return {
    send(command: Command) {
      return new Promise<void>((resolve, reject) => {
        if (!port) return reject(new Error(lost));
        const token = crypto.randomUUID();
        waiting.set(token, (error) =>
          error ? reject(new Error(error)) : resolve(),
        );
        try {
          port.postMessage({ token, command });
        } catch (error) {
          waiting.delete(token);
          reject(error);
        }
      });
    },
    close() {
      closed = true;
      clearTimeout(timer);
      port?.disconnect();
      reset();
    },
  };
}
