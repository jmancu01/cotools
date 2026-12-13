import { useEffect, useMemo, useState } from "react";
import { I } from "../../extension/kit.js";
import { parseTool } from "../../extension/parse.js";
import { matchesUrl } from "../../shared/apps";
import { appKey, type CatalogApp } from "../../shared/catalog";
import { chatReference, type Reference } from "../../shared/chat/references";
import { Icon } from "./Chat";
import { useLibrary } from "./library";
import type { Chat } from "./state";
import { pageFromTab } from "./tools";

const icons = { chat: I.clock, app: I.tool, tab: I.page };

function forPage(app: CatalogApp, url: string) {
  if (app.surface !== "page") return false;
  try {
    const patterns: string[] =
      app.kind === "site" ? app.matches : parseTool(app.html).matches;
    return matchesUrl(
      patterns.filter((p) => p !== "<all_urls>" && !p.includes("://*/")),
      url,
    );
  } catch {
    return false;
  }
}

export function SiteLinks({
  page,
  chats,
  open,
  attach,
}: {
  page: { host: string; url: string };
  chats: Chat[];
  open: (id: string) => void;
  attach: (reference: Reference) => void;
}) {
  const { apps, edit } = useLibrary();
  const matching = useMemo(
    () =>
      Object.values(apps)
        .filter((app) => forPage(app, page.url))
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [apps, page.url],
  );
  const recent = chats
    .filter(
      (c) =>
        c.messages.some((m) => m.role === "user" && m.site === page.host) ||
        matching.some((app) => c.appKeys.includes(appKey(app))),
    )
    .slice(0, 2);
  if (!matching.length && !recent.length) return null;
  return (
    <nav className="site-links" aria-label="On this site">
      <h2>On {page.host}</h2>
      {matching.slice(0, 2).map((app) => (
        <button
          key={appKey(app)}
          type="button"
          onClick={() => edit(appKey(app))}
        >
          <Icon html={I.tool} />
          <span>{app.name}</span>
          <small>App</small>
        </button>
      ))}
      {recent.map((c) => (
        <div key={c.id}>
          <button type="button" onClick={() => open(c.id)} title={c.title}>
            <Icon html={I.clock} />
            <span>{c.title}</span>
          </button>
          <button
            type="button"
            className="add-context"
            title={"Add context from " + c.title}
            aria-label={"Add context from " + c.title}
            onClick={() => attach(chatReference(c))}
          >
            <Icon html={I.plus} /> Context
          </button>
        </div>
      ))}
    </nav>
  );
}

export function References({
  items,
  remove,
}: {
  items: Reference[];
  remove?: (index: number) => void;
}) {
  if (!items.length) return null;
  return (
    <div className="references">
      {items.map((item, i) => (
        <span key={i} title={item.label + "\n" + item.text}>
          <Icon html={icons[item.kind]} />
          <span>{item.label}</span>
          {remove && (
            <button
              type="button"
              aria-label={"Remove context from " + item.label}
              onClick={() => remove(i)}
            >
              ×
            </button>
          )}
        </span>
      ))}
    </div>
  );
}

export function ContextPicker({
  chats,
  windowId,
  back,
  attach,
}: {
  chats: Chat[];
  windowId: number;
  back: () => void;
  attach: (reference: Reference) => void;
}) {
  const { apps } = useLibrary();
  const [query, setQuery] = useState("");
  const [tabs, setTabs] = useState<Reference[]>([]);
  useEffect(() => {
    void browser.tabs.query({ windowId, active: false }).then((list) =>
      setTabs(
        list.flatMap((tab) => {
          const page = pageFromTab(tab);
          return page
            ? [{ kind: "tab", label: page.title, text: page.url }]
            : [];
        }),
      ),
    );
  }, [windowId]);
  const matches = (name: string) =>
    name.toLowerCase().includes(query.trim().toLowerCase());
  const groups = [
    {
      name: "Chats · Brief excerpts",
      items: chats
        .filter((c) => matches(c.title))
        .slice(0, 8)
        .map(chatReference),
    },
    {
      name: "Apps · Description",
      items: Object.values(apps)
        .filter((a) => matches(a.name))
        .slice(0, 8)
        .map((a): Reference => ({
          kind: "app",
          label: a.name,
          text: (
            "v" +
            a.version +
            " · " +
            (a.kind === "html"
              ? a.description || a.surface
              : a.features.map((f) => f.name).join(", "))
          ).slice(0, 1000),
        })),
    },
    {
      name: "Tabs · Title and address",
      items: tabs.filter((t) => matches(t.label + " " + t.text)).slice(0, 8),
    },
  ].filter((group) => group.items.length);
  return (
    <>
      <div className="context-search">
        <button
          type="button"
          className="ib"
          onClick={back}
          aria-label="Back to Add"
        >
          ←
        </button>
        <input
          type="search"
          autoFocus
          placeholder="Search chats, apps and tabs"
          aria-label="Search chats, apps and tabs"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {!groups.length && <h2>No matches</h2>}
      {groups.map((group) => (
        <section key={group.name}>
          <h2>{group.name}</h2>
          <ul>
            {group.items.map((r, i) => (
              <li key={i}>
                <button type="button" onClick={() => attach(r)} title={r.text}>
                  <Icon html={icons[r.kind]} />
                  <span>{r.label}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
