import { useEffect, useRef, useState } from "react";
import {
  listAccounts,
  signIn,
  signOut,
  builtinStatus,
  listConnectors,
} from "../../extension/ai.js";
import {
  getSettings,
  saveSettings,
  mountConnect,
} from "../../extension/connect.js";
import { claudeMark, gptMark, I } from "../../extension/kit.js";
import { BackButton, Head, Icon, providerName } from "./Chat";
import type { Selection } from "./state";
import {
  Logo,
  remember,
  remembered,
  shortName,
  type Connector,
} from "./connectors";
import { useLibrary } from "./library";
import { command } from "./tool-store";
import type { Provider } from "../../shared/protocol";

export type Settings = {
  provider?: "claude-code" | "codex" | Selection["api"];
  lastNative?: Selection;
  native?: boolean;
  account?: string;
  model?: string;
  apiKey?: string;
  apiModel?: string;
  apiProvider?: string;
  baseUrl?: string;
  bridgeToken?: string;
  name?: string;
};
export type Account = {
  id: string;
  agent: Provider;
  extra: boolean;
  installed: boolean;
  signedIn: boolean;
  email?: string;
  plan?: string;
  error?: string;
  models: { id: string; name: string; main?: boolean }[];
};
export function fromSettings(s: Settings): Selection {
  if (
    s.provider === "builtin" ||
    s.provider === "anthropic" ||
    s.provider === "openai"
  )
    return {
      provider: s.provider === "anthropic" ? "claude" : "codex",
      api: s.provider,
    };
  const provider = s.provider === "codex" ? "codex" : "claude";
  return { provider, account: s.account ?? provider, model: s.model };
}
export function applied(s: Settings, choice: Selection): Settings {
  return {
    ...s,
    native: true,
    provider:
      choice.api ?? (choice.provider === "claude" ? "claude-code" : "codex"),
    account: choice.api ? undefined : (choice.account ?? choice.provider),
    model: choice.model,
  };
}
export const apiNames = {
  anthropic: "Anthropic API",
  openai: "OpenAI API",
  builtin: "Gemini Nano",
};
// An OpenAI-compatible key pointed at OpenRouter is called what it is.
export function apiName(api: NonNullable<Selection["api"]>, s?: Settings) {
  return api === "openai" && /\/\/([^/]*\.)?openrouter\.ai(\/|:|$)/.test(s?.baseUrl ?? "")
    ? "OpenRouter"
    : apiNames[api];
}
export function label(s: Selection, settings?: Settings) {
  return s.api ? apiName(s.api, settings) : providerName[s.provider];
}

// Only the newest of each family: Opus 5.5 hides Opus 5 and 4.8. The chosen and default ones stay listed.
function newest(models: Account["models"], chosen?: string) {
  const version = /\d+(\.\d+)*/;
  const family = (name: string) => name.replace(version, "");
  const number = (name: string) => name.match(version)?.[0] ?? "";
  const best = new Map<string, string>();
  for (const { name } of models) {
    const top = best.get(family(name));
    if (
      top === undefined ||
      number(name).localeCompare(top, "en", { numeric: true }) > 0
    )
      best.set(family(name), number(name));
  }
  return models.filter(
    (m) =>
      m.main || m.id === chosen || best.get(family(m.name)) === number(m.name),
  );
}

export function useAccounts() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [nano, setNano] = useState("unavailable");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const current = useRef<Promise<unknown> | null>(null);
  async function refresh() {
    if (current.current) return current.current;
    setLoading(true);
    setError("");
    void builtinStatus().then(setNano);
    current.current = listAccounts({ native: true })
      .then((list: Account[]) => {
        setAccounts(list);
        return list;
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => {
        setLoading(false);
        current.current = null;
      });
    return current.current;
  }
  return {
    accounts,
    builtin: nano !== "unavailable",
    nano,
    error,
    loading,
    refresh,
  };
}
export type Sources = ReturnType<typeof useAccounts>;
type Choose = (choice: Selection, settings?: Settings) => void;
export function ModelMenu({
  sources,
  settings,
  value,
  choose,
  openSettings,
}: {
  sources: Sources;
  settings: Settings;
  value: Selection;
  choose: Choose;
  openSettings: () => void;
}) {
  const selected = (s: Selection) => {
    document.getElementById("models")?.hidePopover();
    choose(s);
  };
  // Only what is connected: signed-in accounts and a saved API key.
  const signedIn = sources.accounts.filter((a) => a.signedIn);
  const apis = (["anthropic", "openai", "builtin"] as const).filter((p) =>
    p === "builtin"
      ? value.api === p
      : !!settings.apiKey && settings.apiProvider === p,
  );
  const tabs = [
    ...(["claude", "codex"] as const)
      .filter((agent) => signedIn.some((a) => a.agent === agent))
      .map((id) => ({ id, name: id === "claude" ? "Claude" : "Codex" })),
    ...apis.map((id) => ({ id, name: apiName(id, settings) })),
  ];
  const own = value.api ?? value.provider;
  const [picked, setPicked] = useState<string>();
  const tab = tabs.find((t) => t.id === (picked ?? own))?.id ?? tabs[0]?.id;
  return (
    <div
      id="models"
      popover="auto"
      onBeforeToggle={(e) => {
        if (e.newState !== "open") return;
        setPicked(undefined);
        void sources.refresh();
      }}
    >
      {tabs.length > 1 && (
        <div className="toggle" role="group" aria-label="Provider">
          {tabs.map((t) => (
            <button
              type="button"
              key={t.id}
              aria-pressed={tab === t.id}
              onClick={() => setPicked(t.id)}
            >
              {t.name}
            </button>
          ))}
        </div>
      )}
      {!tabs.length && (
        <p>{sources.loading ? "Checking accounts…" : "Nothing connected."}</p>
      )}
      {signedIn
        .filter((a) => a.agent === tab)
        .map((a) => {
          const active =
            !value.api && a.id === (value.account ?? value.provider);
          return (
            <section key={a.id}>
              <h2>
                <Icon
                  html={a.agent === "claude" ? claudeMark(14) : gptMark(14)}
                />
                {a.email || "Local account"}
              </h2>
              <ul>
                {(a.models.length
                  ? newest(a.models, active ? value.model : undefined)
                  : [{ id: "", name: providerName[a.agent], main: true }]
                ).map((m) => {
                  // No model chosen means the account's default, the starred one.
                  const pressed =
                    active && (value.model ? value.model === m.id : !!m.main);
                  return (
                    <li key={m.id}>
                      <button
                        type="button"
                        aria-pressed={pressed}
                        onClick={() =>
                          selected({
                            provider: a.agent,
                            account: a.id,
                            model: m.id || undefined,
                          })
                        }
                      >
                        <span>
                          {m.name}
                          {m.main && !!a.models.length && (
                            <i className="star" role="img" aria-label="Default" title="Default">
                              ★
                            </i>
                          )}
                        </span>
                        {pressed && <Icon html={I.check} />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      {apis
        .filter((api) => api === tab)
        .map((api) => (
          <ul key={api}>
            <li>
              <button
                type="button"
                aria-pressed={value.api === api}
                onClick={() =>
                  selected({
                    provider: api === "anthropic" ? "claude" : "codex",
                    api,
                  })
                }
              >
                <span>
                  {(api !== "builtin" && settings.apiModel) ||
                    apiName(api, settings)}
                </span>
                {value.api === api && <Icon html={I.check} />}
              </button>
            </li>
          </ul>
        ))}
      <button className="link" type="button" onClick={openSettings}>
        Accounts and settings
      </button>
    </div>
  );
}
export function Connectors({
  account,
  enabled,
  change,
}: {
  account: string;
  enabled: string[];
  // Left out when the chat has every connector already: then this only lists them.
  change?: (names: string[]) => void;
}) {
  const [list, setList] = useState<Connector[] | undefined>(() =>
    remembered(account),
  );
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    listConnectors({ native: true }, account)
      .then((rows: Connector[]) => {
        remember(account, rows);
        if (live) setList(rows);
      })
      .catch((e: Error) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [account]);
  return (
    <>
      <h2>Claude connectors</h2>
      {!list?.length && (
        <p>
          {error ||
            (list ? "No connectors available." : "Checking your connectors…")}
        </p>
      )}
      {!change && !!list?.length && (
        <p>This chat can use these without asking.</p>
      )}
      <ul>
        {list && [...list]
          .sort((a, b) => Number(b.status === "connected") - Number(a.status === "connected"))
          .map((c) => (
          <li key={c.name}>
            <label>
              <Logo name={shortName(c.name)} src={c.logo} />
              <span>{shortName(c.name)}</span>
              {c.status === "connected" ? (
                change && (
                <input
                  type="checkbox"
                  role="switch"
                  checked={enabled.includes(c.name)}
                  onChange={(e) =>
                    change(
                      e.target.checked
                        ? [...enabled, c.name]
                        : enabled.filter((n) => n !== c.name),
                    )
                  }
                />
                )
              ) : (
                <small>
                  {c.status === "needs-auth" ? "Needs sign-in" : "Unavailable"}
                </small>
              )}
            </label>
          </li>
        ))}
      </ul>
      <button
        className="link"
        onClick={() =>
          void browser.tabs.create({
            url: "https://claude.ai/settings/connectors",
          })
        }
      >
        Manage connectors
      </button>
    </>
  );
}

function mark(kind: Provider | NonNullable<Selection["api"]>) {
  const html =
    kind === "claude" || kind === "anthropic"
      ? claudeMark(18)
      : kind === "builtin"
        ? I.chip
        : gptMark(18);
  return (
    <span className="ico">
      <Icon html={html} />
    </span>
  );
}

function Pair() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => mountConnect(ref.current), []);
  return <div ref={ref} className="connect" />;
}
export function SettingsView({
  settings,
  sources,
  choose,
  back,
}: {
  settings: Settings;
  sources: Sources;
  choose: Choose;
  back: () => void;
}) {
  const { report } = useLibrary();
  const [api, setApi] = useState<Selection["api"]>();
  const [adding, setAdding] = useState(false);
  const [pair, setPair] = useState(false);
  const [working, setWorking] = useState<AbortController>();
  const login = useRef<AbortController | null>(null);
  useEffect(() => {
    void sources.refresh();
    return () => login.current?.abort();
  }, []);
  const selected = fromSettings(settings);
  const extra = sources.accounts.find(
    (a) => a.extra && a.id === selected.account,
  );
  // The tools folder is for people working on Tansy, so it stays out of sight until one is connected
  // or localStorage.folder is set.
  const folder = !!settings.bridgeToken || !!localStorage.getItem("folder");
  const keyed =
    settings.apiKey &&
    (settings.apiProvider === "anthropic" || settings.apiProvider === "openai")
      ? settings.apiProvider
      : undefined;
  async function add(provider: Provider, account?: string) {
    const controller = new AbortController();
    login.current = controller;
    setWorking(controller);
    try {
      const id = await signIn(settings, provider, account, controller.signal);
      controller.signal.throwIfAborted();
      choose({ provider, account: id });
      setAdding(false);
      void sources.refresh();
    } catch (e) {
      if (!controller.signal.aborted) report(e);
    } finally {
      setWorking(undefined);
      login.current = null;
    }
  }
  async function remove(a: Account) {
    if (!confirm("Remove " + (a.email || a.id) + " from Tansy?")) return;
    try {
      await signOut(settings, a.id);
      choose({ provider: a.agent });
      void sources.refresh();
    } catch (e) {
      report(e);
    }
  }
  const activeApi = api === settings.apiProvider;
  return (
    <>
      <Head
        title="Settings"
        left={<BackButton title="Back to chat" onClick={back} />}
      />
      <main id="view">
        <div className="plain">
          <h2>Accounts</h2>
          <div className="panel-card group">
            {sources.accounts
              .filter((a) => a.signedIn || (!selected.api && selected.account === a.id))
              .map((a) => (
                <button
                  type="button"
                  className="item"
                  key={a.id}
                  disabled={!!working}
                  aria-pressed={!selected.api && selected.account === a.id}
                  onClick={() =>
                    a.signedIn
                      ? choose({ provider: a.agent, account: a.id })
                      : void add(a.agent, a.id)
                  }
                >
                  {mark(a.agent)}
                  <span className="t">
                    <b>{a.email || providerName[a.agent]}</b>
                    <small>
                      {a.signedIn
                        ? a.plan || providerName[a.agent]
                        : a.error || "Sign in"}
                    </small>
                  </span>
                  {!selected.api && selected.account === a.id && (
                    <Icon html={I.check} />
                  )}
                </button>
              ))}
            {keyed && (
              <button
                type="button"
                className="item"
                aria-pressed={selected.api === keyed}
                onClick={() =>
                  choose({
                    provider: keyed === "anthropic" ? "claude" : "codex",
                    api: keyed,
                  })
                }
              >
                {mark(keyed)}
                <span className="t">
                  <b>{apiName(keyed, settings)}</b>
                  <small>{settings.apiModel || "API key"}</small>
                </span>
                {selected.api === keyed && <Icon html={I.check} />}
              </button>
            )}
            {selected.api === "builtin" && (
              <button type="button" className="item" aria-pressed>
                {mark("builtin")}
                <span className="t">
                  <b>{apiNames.builtin}</b>
                </span>
                <Icon html={I.check} />
              </button>
            )}
            {sources.loading && !sources.accounts.length && (
              <p className="item">Checking accounts…</p>
            )}
            {sources.error && (
              <button className="item" onClick={() => void sources.refresh()}>
                <span className="ico">
                  <Icon html={I.retry} />
                </span>
                <span className="t">
                  <b>Try again</b>
                  <small>{sources.error}</small>
                </span>
              </button>
            )}
            {working ? (
              <button className="item" onClick={() => working.abort()}>
                Waiting for sign-in · Cancel
              </button>
            ) : (
              <button
                type="button"
                className="item"
                aria-expanded={adding}
                onClick={() => {
                  setAdding(!adding);
                  setApi(undefined);
                }}
              >
                <span className="ico">
                  <Icon html={I.plus} />
                </span>
                <span className="t">
                  <b>Add account or key</b>
                </span>
                <Icon html={adding ? I.down : I.right} />
              </button>
            )}
            {adding && !working && (
              <div className="choices">
                {(["claude", "codex"] as const).map((p) => {
                  const own = sources.accounts.find((a) => a.id === p);
                  const missing = own?.installed === false;
                  return (
                    <button
                      type="button"
                      key={p}
                      disabled={missing}
                      title={missing ? "Install the CLI, then run Setup" : undefined}
                      onClick={() => void add(p, own?.signedIn ? undefined : p)}
                    >
                      {mark(p)}
                      <span>{providerName[p]}</span>
                      {missing && <small>Not installed</small>}
                    </button>
                  );
                })}
                {(["anthropic", "openai", "builtin"] as const)
                  .filter((p) => p !== "builtin" || sources.builtin)
                  .map((p) => (
                    <button
                      type="button"
                      key={p}
                      aria-expanded={p === "builtin" ? undefined : api === p}
                      onClick={() => {
                        if (p !== "builtin")
                          return setApi(api === p ? undefined : p);
                        choose({ provider: "codex", api: p }, settings);
                        setAdding(false);
                      }}
                    >
                      {mark(p)}
                      <span>{apiNames[p]}</span>
                      {p === "openai" && <small>or OpenRouter</small>}
                      {p === "builtin" && (
                        <small>
                          {sources.nano === "available" ? "Free" : "Free download"}
                        </small>
                      )}
                    </button>
                  ))}
              </div>
            )}
            {adding && api && (
              <form
                id="api"
                key={api}
                onSubmit={(e) => {
                  e.preventDefault();
                  const form = new FormData(e.currentTarget);
                  const get = (k: string) => String(form.get(k) ?? "").trim();
                  const baseUrl = get("baseUrl");
                  if (baseUrl) {
                    const url = new URL(baseUrl);
                    if (
                      url.username ||
                      url.password ||
                      !(
                        url.protocol === "https:" ||
                        (url.protocol === "http:" &&
                          ["127.0.0.1", "localhost", "[::1]"].includes(
                            url.hostname,
                          ))
                      )
                    )
                      return report("Use HTTPS or a local server.");
                  }
                  if (!get("apiKey"))
                    return report("Enter an API key.");
                  if (api === "openai" && !get("model"))
                    return report("Enter a model name.");
                  choose(
                    { provider: api === "anthropic" ? "claude" : "codex", api },
                    {
                      ...settings,
                      apiProvider: api,
                      apiKey: get("apiKey"),
                      apiModel: get("model"),
                      baseUrl,
                    },
                  );
                  setApi(undefined);
                  setAdding(false);
                  report("Saved");
                }}
              >
                {(
                  <div className="group">
                    <label className="item">
                      API key
                      <input
                        name="apiKey"
                        type="password"
                        required
                        autoComplete="off"
                        defaultValue={activeApi ? settings.apiKey : ""}
                      />
                    </label>
                    <label className="item">
                      Model
                      <input
                        name="model"
                        required={api === "openai"}
                        defaultValue={activeApi ? settings.apiModel : ""}
                      />
                    </label>
                    {api === "openai" && (
                      <label className="item">
                        Base URL
                        <input
                          name="baseUrl"
                          type="url"
                          placeholder="https://api.openai.com/v1"
                          defaultValue={activeApi ? settings.baseUrl : ""}
                        />
                      </label>
                    )}
                  </div>
                )}
                <button className="btn wide press">Save and use</button>
                <p className="note">Stored in this Chrome profile, billed per request.</p>
              </form>
            )}
            {extra && (
              <button
                className="item danger"
                onClick={() => void remove(extra)}
              >
                Remove account
              </button>
            )}
            {keyed && selected.api === keyed && (
              <button
                type="button"
                className="item danger"
                onClick={() =>
                  choose(
                    { provider: selected.provider },
                    {
                      ...settings,
                      apiKey: undefined,
                      apiModel: undefined,
                      apiProvider: undefined,
                      baseUrl: undefined,
                    },
                  )
                }
              >
                Remove API key
              </button>
            )}
          </div>
          <div className="panel-card group">
            <button
              type="button"
              className="item"
              onClick={() =>
                void browser.tabs.create({ url: "welcome.html#connect" })
              }
            >
              <span className="ico">
                <Icon html={I.gear} />
              </span>
              <span className="t">
                <b>Setup and permissions</b>
              </span>
              <Icon html={I.right} />
            </button>
            {!folder ? null : settings.bridgeToken ? (
              <button
                type="button"
                className="item"
                onClick={async () => {
                  try {
                    await command("unpair");
                  } catch {
                    /* The folder server may already be offline. */
                  }
                  const next = await getSettings();
                  delete next.bridgeToken;
                  await saveSettings(next);
                  setPair(false);
                }}
              >
                <span className="ico">
                  <Icon html={I.code} />
                </span>
                <span className="t">
                  <b>Disconnect folder</b>
                </span>
              </button>
            ) : (
              <button
                type="button"
                className="item"
                aria-expanded={pair}
                onClick={() => setPair(!pair)}
              >
                <span className="ico">
                  <Icon html={I.code} />
                </span>
                <span className="t">
                  <b>Connect folder</b>
                </span>
                <Icon html={pair ? I.down : I.right} />
              </button>
            )}
          </div>
          {pair && !settings.bridgeToken && <Pair />}
        </div>
      </main>
    </>
  );
}
