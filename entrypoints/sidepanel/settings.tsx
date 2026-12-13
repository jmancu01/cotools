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
  models: { id: string; name: string }[];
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
export function label(s: Selection) {
  return s.api ? apiNames[s.api] : providerName[s.provider];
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
  const extras = sources.accounts.filter((a) => a.extra && a.signedIn);
  const options: Account[] = (["claude", "codex"] as const).map(
    (agent) =>
      sources.accounts.find((a) => a.id === agent) ?? {
        id: agent,
        agent,
        models: [],
        installed: true,
        signedIn: false,
        extra: false,
      },
  );
  return (
    <div
      id="models"
      popover="auto"
      onBeforeToggle={(e) => {
        if (e.newState === "open") void sources.refresh();
      }}
    >
      {[...options, ...extras].map((a) => {
        const active = !value.api && a.id === (value.account ?? value.provider);
        return (
          <section key={a.id}>
            <h2>
              <Icon
                html={a.agent === "claude" ? claudeMark(14) : gptMark(14)}
              />
              {a.email || "Local account"}
            </h2>
            <ul>
              {[{ id: "", name: providerName[a.agent] }, ...a.models].map(
                (m) => {
                  const pressed = active && (value.model ?? "") === m.id;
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
                        <span>{m.name}</span>
                        {pressed && <Icon html={I.check} />}
                      </button>
                    </li>
                  );
                },
              )}
            </ul>
          </section>
        );
      })}
      {(settings.apiKey || sources.builtin) && (
        <>
          <h2>Other models</h2>
          <ul>
            {(["anthropic", "openai", "builtin"] as const)
              .filter((p) =>
                p === "builtin"
                  ? sources.builtin
                  : settings.apiKey && settings.apiProvider === p,
              )
              .map((api) => (
                <li key={api}>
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
                    {apiNames[api]}
                  </button>
                </li>
              ))}
          </ul>
        </>
      )}
      <button className="link" type="button" onClick={openSettings}>
        Accounts and settings
      </button>
    </div>
  );
}
type Connector = { name: string; status: string; logo?: string };
export const shortName = (s: string) =>
  s.replace(/^claude\.ai /, "").replace(/^plugin:[^:]+:/, "");
export function Connectors({
  account,
  enabled,
  change,
}: {
  account: string;
  enabled: string[];
  change: (names: string[]) => void;
}) {
  const [list, setList] = useState<Connector[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    listConnectors({ native: true }, account)
      .then((rows: Connector[]) => {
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
      <ul>
        {list?.map((c) => (
          <li key={c.name}>
            <label>
              <i className="logo" data-letter={shortName(c.name)[0]}>
                {c.logo?.startsWith("https://") && (
                  <img
                    src={c.logo}
                    alt=""
                    referrerPolicy="no-referrer"
                    onError={(e) => e.currentTarget.remove()}
                  />
                )}
              </i>
              <span>{shortName(c.name)}</span>
              {c.status === "connected" ? (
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
            {sources.accounts.map((a) => (
              <button
                type="button"
                className="item"
                key={a.id}
                disabled={!a.installed || !!working}
                aria-pressed={selected.account === a.id}
                onClick={() =>
                  a.signedIn
                    ? choose({ provider: a.agent, account: a.id })
                    : void add(a.agent, a.id)
                }
              >
                <span className="ico">
                  <Icon
                    html={a.agent === "claude" ? claudeMark(18) : gptMark(18)}
                  />
                </span>
                <span className="t">
                  <b>{a.email || providerName[a.agent]}</b>
                  <small>
                    {!a.installed
                      ? "Install the CLI, then run Setup"
                      : a.signedIn
                        ? [a.plan, providerName[a.agent]]
                            .filter(Boolean)
                            .join(" · ")
                        : a.error || "Sign in"}
                  </small>
                </span>
                {selected.account === a.id && <Icon html={I.check} />}
              </button>
            ))}
            {sources.loading && <p className="item">Checking accounts…</p>}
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
              <>
                <button
                  className="item"
                  aria-expanded={adding}
                  onClick={() => setAdding(!adding)}
                >
                  <span className="ico">
                    <Icon html={I.plus} />
                  </span>
                  <span className="t">
                    <b>Add another account</b>
                  </span>
                </button>
                {adding &&
                  (["claude", "codex"] as const).map((p) => (
                    <button
                      className="item"
                      key={p}
                      onClick={() => void add(p)}
                    >
                      Sign in to {providerName[p]}
                    </button>
                  ))}
              </>
            )}
            {extra && (
              <button
                className="item danger"
                onClick={() => void remove(extra)}
              >
                Remove account
              </button>
            )}
            <button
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
            </button>
          </div>
          <p className="note">
            Connect Claude Code or Codex to use your existing plan.
          </p>
          <h2>Other models</h2>
          <div className="panel-card group">
            {(["anthropic", "openai", "builtin"] as const).map((p) => (
              <button
                type="button"
                key={p}
                className="item"
                aria-expanded={api === p}
                disabled={p === "builtin" && !sources.builtin}
                onClick={() => setApi(api === p ? undefined : p)}
              >
                <span className="ico">
                  <Icon
                    html={
                      p === "anthropic"
                        ? claudeMark(18)
                        : p === "openai"
                          ? gptMark(18)
                          : I.chip
                    }
                  />
                </span>
                <span className="t">
                  <b>{apiNames[p]}</b>
                  <small>
                    {p === "builtin"
                      ? sources.builtin
                        ? sources.nano === "available"
                          ? "Runs in Chrome for free"
                          : "Download in Chrome for free"
                        : "Unavailable in this browser"
                      : p === "openai"
                        ? "Or any compatible service"
                        : "Claude models, billed per use"}
                  </small>
                </span>
                <Icon html={selected.api === p ? I.check : I.down} />
              </button>
            ))}
          </div>
          {api && (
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
                if (api !== "builtin" && !get("apiKey"))
                  return report("Enter an API key.");
                if (api === "openai" && !get("model"))
                  return report("Enter a model name.");
                choose(
                  { provider: api === "anthropic" ? "claude" : "codex", api },
                  api === "builtin"
                    ? settings
                    : {
                        ...settings,
                        apiProvider: api,
                        apiKey: get("apiKey"),
                        apiModel: get("model"),
                        baseUrl,
                      },
                );
                setApi(undefined);
                if (api !== "builtin" || sources.nano === "available")
                  report("Saved");
              }}
            >
              {api !== "builtin" && (
                <div className="panel-card group">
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
              <button className="btn wide press">
                {api === "builtin" ? "Use this model" : "Save and use"}
              </button>
            </form>
          )}
          <p className="note">
            API keys stay in this Chrome profile. Their provider bills each
            request.
          </p>
          {settings.apiKey && (
            <button
              className="link"
              onClick={() =>
                choose(
                  selected.api && selected.api !== "builtin"
                    ? { provider: selected.provider }
                    : selected,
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
          <h2>Local tools folder</h2>
          {settings.bridgeToken ? (
            <button
              className="btn quiet wide"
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
              Disconnect folder
            </button>
          ) : pair ? (
            <Pair />
          ) : (
            <div className="panel-card group">
              <button className="item" onClick={() => setPair(true)}>
                <span className="ico">
                  <Icon html={I.code} />
                </span>
                <span className="t">
                  <b>Connect folder</b>
                  <small>Sync HTML tools from a folder on this computer</small>
                </span>
                <Icon html={I.right} />
              </button>
            </div>
          )}
        </div>
      </main>
    </>
  );
}
