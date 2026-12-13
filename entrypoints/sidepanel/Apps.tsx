import { useHealth } from "./AppHealth";
import { useEffect, useRef } from "react";
import { mountLibrary, surfaceText } from "../../extension/library.js";
import { useLibrary } from "./library";
import { command } from "./tool-store";
import { I } from "../../extension/kit.js";
import { type SiteApp } from "../../shared/catalog";
import type { Chat } from "./state";
import { BackButton, Head, Icon, ScriptsBanner } from "./Chat";

const sites = (app: SiteApp) =>
  app.matches
    .map((m) => m.replace(/^[^:]+:\/\//, "").replace(/\/\*$/, ""))
    .join(", ");

export function AppsView(props: {
  chats: Chat[];
  scripts: boolean;
  back: () => void;
  newChat: () => void;
  open: (key: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const library = useLibrary();
  const latest = useRef({ library, props });
  latest.current = { library, props };
  const update = useRef<ReturnType<typeof mountLibrary> | null>(null);
  useEffect(() => {
    const ui = mountLibrary(
      ref.current!,
      async (action: string, key: string, html?: string) => {
        const { library, props } = latest.current;
        const { run, stop, running, apps, edit, remove, report } = library;
        try {
          if (action === "new") return props.newChat();
          if (action === "template") {
            const { id } = await command<{ id: string }>("save", {
              id: "template:" + key,
              html,
              source: "template",
            });
            await run(id);
            return;
          }
          const app = apps[key];
          if (!app) return;
          switch (action) {
            case "detail":
              return props.open(key);
            case "edit":
              return edit(key);
            case "delete":
              return await remove(app);
            case "end":
              await stop(key);
              break;
            case "run":
              if (running[key] && app.surface !== "panel") await stop(key);
              else await run(key);
          }
        } catch (e) {
          report(e);
        }
      },
      library.report,
    );
    update.current = ui;
    return () => ui.destroy();
  }, []);
  const { chats } = props;
  const health = useHealth().items;
  const { apps, running } = library;
  useEffect(() => {
    const counts = new Map<string, number>();
    for (const chat of chats) {
      for (const key of chat.appKeys)
        counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const rows = Object.entries(apps).map(([key, app]) => [
      key,
      {
        ...app,
        id: key,
        chats: counts.get(key),
        needsRepair:
          app.kind === "site" &&
          health.some(
            (i) => i.app.id === app.id && (i.report?.failures ?? 0) >= 3,
          ),
      },
    ]);
    update.current?.render(Object.fromEntries(rows), running);
  }, [apps, chats, running, health]);
  return (
    <>
      <Head
        title="Apps"
        left={<BackButton onClick={props.back} title="Back to chat" />}
      >
        <button className="ib" title="New chat" onClick={props.newChat}>
          <Icon html={I.edit} />
        </button>
      </Head>
      <main id="view">
        {!props.scripts && <ScriptsBanner />}
        <div ref={ref} style={{ display: "contents" }} />
      </main>
    </>
  );
}
