// Restricted text generation, account discovery and approval-gated Claude connectors.
import { launch } from "./process";
import { claudeMessage, imageFiles } from "./images.mjs";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const AGENTS = { claude: "Claude Code", codex: "Codex" };
// "claude" and "codex" are the sign-ins this computer already has. Extra ones, like "claude-2", each get a private
// folder that the agent keeps its own sign-in in.
const extraFolder =
  process.env.TANSY_ACCOUNTS ||
  path.join(os.homedir(), ".tansy", "accounts");
const extraHome = (id) => path.join(extraFolder, id);
const isExtra = (id) => /^(claude|codex)-\d+$/.test(id);
const extras = () =>
  fs.existsSync(extraFolder)
    ? fs.readdirSync(extraFolder).filter(isExtra).sort()
    : [];
const agentOf = (id) => String(id).split("-")[0];
const knownAccount = (id) =>
  Object.hasOwn(AGENTS, id) ||
  (isExtra(id) &&
    fs.lstatSync(extraHome(id), { throwIfNoEntry: false })?.isDirectory());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Agents run on the user's plan: leave out API keys (they would be billed) and the session we were started from.
export function agentEnv(account) {
  if (!knownAccount(account))
    throw new Error(
      "This account is no longer available. Select another account.",
    );
  const env = { ...process.env };
  const keep =
    agentOf(account) === "codex"
      ? ["CODEX_HOME"]
      : ["CLAUDE_CONFIG_DIR", "CLAUDE_CODE_OAUTH_TOKEN"];
  for (const k in env)
    if (/^(CLAUDE|CODEX_|ANTHROPIC_|OPENAI_)/.test(k) && !keep.includes(k))
      delete env[k];
  if (isExtra(account)) {
    delete env.CLAUDE_CODE_OAUTH_TOKEN;
    env[agentOf(account) === "codex" ? "CODEX_HOME" : "CLAUDE_CONFIG_DIR"] =
      extraHome(account);
  }
  return env;
}

// Claude Code leaves its thinking empty unless asked for a summary. Turned off if this version doesn't know the flag.
let summaries = true;

// Both agents are cut down to text in, text out: no tools, no local settings, nothing saved, and no connectors
// unless the user picked some for this chat (Claude Code only). Then every call waits for their answer.
function agentCommand(agent, { system, model }) {
  if (agent === "codex") {
    const off = [
      "shell_tool",
      "unified_exec",
      "multi_agent",
      "goals",
      "apps",
      "plugins",
      "hooks",
      "image_generation",
      "sleep_tool",
    ];
    return {
      args: [
        "exec",
        "--json",
        "--ephemeral",
        "--skip-git-repo-check",
        "--ignore-user-config",
        "--ignore-rules",
        "-s",
        "read-only",
        ...off.flatMap((f) => ["--disable", f]),
        "-c",
        'web_search="disabled"',
        ...(model ? ["-m", model] : []),
        "-",
      ],
      before: `${system}\n\n---\n\n`,
    };
  }
  return {
    args: [
      ...claudeArgs,
      "--include-partial-messages",
      ...(summaries ? ["--thinking-display", "summarized"] : []),
      "--strict-mcp-config",
      "--system-prompt",
      system,
      ...(model ? ["--model", model] : []),
    ],
    before: "",
  };
}
const claudeArgs = [
  "-p",
  "--output-format",
  "stream-json",
  "--verbose",
  "--tools",
  "",
  "--setting-sources",
  "",
  "--disable-slash-commands",
  "--no-session-persistence",
];
// How Claude Code names a connector's tools: mcp__<server>__<tool>
const prefix = (server) => `mcp__${server.replace(/[^\w-]/g, "_")}__`;
const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), "tansy-")); // empty, so there is nothing to read

// Claude Code's control protocol: JSON lines both ways over stdin and stdout.
function control(child) {
  const waiting = new Map();
  const write = (m) =>
    child.stdin.writable && child.stdin.write(JSON.stringify(m) + "\n");
  return {
    write,
    ask: (subtype) =>
      new Promise((resolve) => {
        const request_id = randomUUID();
        waiting.set(request_id, resolve);
        write({ type: "control_request", request_id, request: { subtype } });
      }),
    answer: (request_id, response) =>
      write({
        type: "control_response",
        response: { subtype: "success", request_id, response },
      }),
    received: (m) => {
      if (m.type === "control_response" && m.response) {
        waiting.get(m.response.request_id)?.(m.response.response || {});
        waiting.delete(m.response.request_id);
      }
    },
  };
}
// Connectors come up one by one after Claude Code starts, so ask until the wanted ones have settled.
async function mcpStatus(cli, wanted) {
  let servers = [];
  for (let i = 0; i < 40; i++) {
    servers = (await cli.ask("mcp_status")).mcpServers || [];
    const late = servers.some(
      (s) => s.status === "pending" && (!wanted || wanted.includes(s.name)),
    );
    if (!late && (servers.length || i >= 8)) break;
    await sleep(500);
  }
  return servers;
}
function lines(stream, each) {
  let buffer = "";
  stream.setEncoding("utf8").on("data", (d) => {
    buffer += d;
    const all = buffer.split("\n");
    buffer = all.pop();
    all.forEach((raw) => {
      let m;
      try {
        m = JSON.parse(raw);
      } catch {
        return;
      }
      if (m) each(m);
    });
  });
  return () => {
    let m;
    try {
      m = JSON.parse(buffer);
    } catch {
      return;
    }
    buffer = "";
    if (m) each(m);
  };
}

const approvals = new Map();
export function approve(id, allow) {
  approvals.get(id)?.(allow === true);
}

export async function assist(request, binaries, emit, signal) {
  function start(account, args, timeout) {
    const binary = binaries[agentOf(account)];
    if (!binary)
      throw new Error(
        `${AGENTS[agentOf(account)]} is not installed. Open Setup and permissions in Settings.`,
      );
    const env = agentEnv(account);
    const cwd = scratch();
    try {
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);
      const { child, stop } = launch(binary, args, deadline, env, cwd);
      child.stdin.on("error", () => {});
      child.once("close", () =>
        fs.rmSync(cwd, { recursive: true, force: true }),
      );
      return { child, stop };
    } catch (e) {
      fs.rmSync(cwd, { recursive: true, force: true });
      throw e;
    }
  }

  // Query the CLI without making a model call.
  async function inquire(account, args, ask) {
    const { child, stop } = start(
      account,
      args,
      request.type === "connectors" || request.type === "complete"
        ? 30_000
        : 12_000,
    );
    child.stderr.resume();
    const gone = new Promise((_, reject) => {
      child.once("error", reject);
      child.once("close", () =>
        reject(new Error(`${AGENTS[agentOf(account)]} did not answer.`)),
      );
    });
    try {
      return await Promise.race([ask(child), gone]);
    } finally {
      stop();
    }
  }

  const askClaude = (account, ask, more = []) =>
    inquire(
      account,
      [...claudeArgs, ...more, "--input-format", "stream-json"],
      (child) => {
        const cli = control(child);
        lines(child.stdout, cli.received);
        return cli.ask("initialize").then((info) => ask(cli, info));
      },
    );
  // Where a connector's logo is: the one it declares, or else its own site's. The panel loads it from there.
  const google = (product) =>
    `https://www.gstatic.com/images/branding/product/2x/${product}_2020q4_48dp.png`;
  const LOGOS = {
    // hosts whose icon is not at /favicon.ico
    ...Object.fromEntries(
      ["gmail", "drive", "calendar", "docs", "sheets", "slides"].map((p) => [
        `${p}mcp.googleapis.com`,
        google(p),
      ]),
    ),
    "api.anthropic.com": "https://claude.ai/favicon.ico",
    "mcp.supabase.com": "https://supabase.com/favicon/apple-icon-180x180.png",
    "mcp.posthog.com": "https://posthog.com/favicon.svg",
    "os.finvisor.com": "https://www.finvisor.com/favicon.ico",
    "www.finvisor.ai": "https://www.finvisor.ai/favicon.svg",
  };
  function logoOf({ serverInfo, config }) {
    const own =
      serverInfo?.icons?.filter((i) => /^(https:|data:image\/)/.test(i.src)) ||
      [];
    const declared =
      own.find((i) => i.theme === "light") || own.find((i) => !i.theme);
    if (declared) return declared.src;
    if (!/^https:/.test(config?.url)) return; // one that runs on this computer
    const { hostname } = new URL(config.url);
    return (
      LOGOS[hostname] ||
      `https://${hostname.replace(/^(mcp|api)\./, "")}/favicon.ico`
    );
  }
  async function listConnectors(account) {
    const servers = await askClaude(account, (cli) => mcpStatus(cli));
    return servers.map((s) => ({
      name: s.name,
      status: s.status,
      tools: s.tools?.length || 0,
      logo: logoOf(s),
    }));
  }

  // Who is signed in, and which models that plan offers.
  async function describe(account) {
    const agent = agentOf(account),
      base = {
        id: account,
        agent,
        extra: isExtra(account),
        installed: true,
        signedIn: false,
        email: "",
        plan: "",
        models: [],
      };
    const words = (s) =>
      String(s || "")
        .replace(/[_-]+/g, " ")
        .replace(/^./, (c) => c.toUpperCase());
    if (!binaries[agent]) return { ...base, installed: false };
    try {
      if (agent === "claude") {
        const { account: who = {}, models = [] } = await askClaude(
          account,
          (_, info) => info,
          ["--strict-mcp-config"],
        );
        if (!who?.email && !who?.subscriptionType) return base;
        // "Default" is the same model as one of the others: it marks that one rather than being listed.
        const main = models.find((m) => m.value === "default")?.resolvedModel;
        const all = new Map();
        for (const m of models)
          if (m.value !== "default")
            all.set(m.resolvedModel || m.value, m.displayName);
        return {
          ...base,
          signedIn: true,
          email: who.email || "",
          plan: words(who.subscriptionType),
          models: [...all].map(([id, name]) => ({
            id,
            name,
            main: id === main || undefined,
          })),
        };
      }
      return await inquire(account, ["app-server"], async (child) => {
        const waiting = new Map();
        let n = 0;
        lines(child.stdout, (m) => waiting.get(m.id)?.(m.result || {}));
        const write = (m) =>
          child.stdin.writable && child.stdin.write(JSON.stringify(m) + "\n");
        const call = (method, params = {}) =>
          new Promise((resolve) => {
            waiting.set(++n, resolve);
            write({ id: n, method, params });
          });
        await call("initialize", {
          clientInfo: { name: "tansy", version: "1" },
        });
        write({ method: "initialized" });
        const { account: who } = await call("account/read");
        if (who?.type !== "chatgpt") return base; // an API key here would be billed per use
        const { data = [] } = await call("model/list");
        return {
          ...base,
          signedIn: true,
          email: who.email || "",
          plan: `ChatGPT ${words(who.planType)}`,
          models: data
            .filter((m) => !m.hidden)
            .map((m) => ({
              id: m.model,
              name: m.displayName.replace(/-/g, " ").replace(/^GPT /, "GPT-"),
              main: m.isDefault || undefined,
            })),
        };
      });
    } catch (e) {
      return {
        ...base,
        installed: e.code !== "ENOENT",
        error:
          e.code === "ENOENT" ? undefined : "Could not load account details.",
      };
    }
  }
  const accounts = () =>
    Promise.all([...Object.keys(AGENTS), ...extras()].map(describe));

  // The CLI owns login and credentials. Never forward its output to the panel.
  async function auth(account, action) {
    const args = agentOf(account) === "claude" ? ["auth", action] : [action];
    const { child } = start(
      account,
      args,
      action === "login" ? 600_000 : 20_000,
    );
    child.stdout.resume();
    child.stderr.resume();
    child.stdin.end();
    await new Promise((resolve, reject) => {
      child.once("error", () => reject(new Error("Could not start the CLI.")));
      child.once("close", (code) =>
        code === 0
          ? resolve()
          : reject(new Error("Account update was not finished.")),
      );
    });
  }

  async function signIn({ provider, account }) {
    let id = account;
    if (!id) {
      fs.mkdirSync(extraFolder, { recursive: true, mode: 0o700 });
      // Each panel has its own native process. Reserve the directory atomically.
      for (let n = 2; ; n++) {
        id = `${provider}-${n}`;
        try {
          fs.mkdirSync(extraHome(id), { mode: 0o700 });
          break;
        } catch (e) {
          if (e.code !== "EEXIST") throw e;
        }
      }
    }
    let loggedIn = false;
    try {
      await auth(id, "login");
      loggedIn = true;
      const me = await describe(id);
      if (!me.signedIn) throw new Error("The sign-in was not finished.");
      if (!account && me.email) {
        const others = await Promise.all(
          [provider, ...extras()]
            .filter((a) => agentOf(a) === provider && a !== id)
            .map(describe),
        );
        if (
          others.some(
            (a) => a.signedIn && a.email === me.email && a.plan === me.plan,
          )
        )
          throw new Error(
            "That account is already connected. Choose another one on the sign-in page.",
          );
      }
      signal.throwIfAborted();
      return id;
    } catch (e) {
      if (!account) {
        // A CLI can keep credentials in the OS keychain outside the profile.
        if (loggedIn && !signal.aborted)
          await auth(id, "logout").catch(() => {});
        fs.rmSync(extraHome(id), { recursive: true, force: true });
      }
      throw e;
    }
  }

  async function signOut(id) {
    if (!isExtra(id) || !knownAccount(id))
      throw new Error("Only accounts added in Tansy can be removed here.");
    await auth(id, "logout");
    fs.rmSync(extraHome(id), { recursive: true, force: true });
  }

  // Runs one reply, streaming only text, progress and pending approvals.
  async function chat(account) {
    const agent = agentOf(account);
    const picked = agent === "claude" ? request.connectors : [];
    const available = picked.length ? await listConnectors(account) : [];
    for (const name of picked) {
      const matches = available.filter((c) => prefix(c.name) === prefix(name));
      if (
        matches.length !== 1 ||
        matches[0].name !== name ||
        matches[0].status !== "connected"
      )
        throw new Error(
          "A selected connector is unavailable. Check your connectors and try again.",
        );
    }
    return new Promise((resolve, reject) => {
      let { args, before } = agentCommand(agent, request);
      const images = request.messages.flatMap((m) => m.images || []);
      const files =
        images.length && agent === "codex" ? imageFiles(images) : undefined;
      if (files) args = [...args.slice(0, -1), ...files.args, "-"];
      if (images.length && agent === "claude" && !picked.length)
        args = [...args, "--input-format", "stream-json"];
      if (picked.length) {
        const off = available
          .filter((c) => !picked.includes(c.name))
          .map((c) => prefix(c.name).slice(0, -2));
        args = [
          ...args.filter((a) => a !== "--strict-mcp-config"),
          "--input-format",
          "stream-json",
          "--permission-prompt-tool",
          "stdio",
          ...(off.length ? ["--disallowedTools", ...off] : []),
        ];
      }
      const { child } = start(account, args, 600_000);
      if (files) child.once("close", files.remove);
      const cli = control(child),
        readOnly = new Set(),
        asked = new Set();
      let hasText = false,
        error = "",
        stderr = "",
        done = false,
        gap = false;
      const say = (text) => {
        if (!text) return;
        if (gap && hasText) text = "\n\n" + text;
        gap = false;
        hasText = true;
        emit({ type: "text", text });
      };

      // Nothing from a connector runs until the person in the panel says yes.
      const permit = ({ request_id, request: r }) => {
        const deny = (message) =>
          cli.answer(request_id, { behavior: "deny", message });
        const connector = picked.find(
          (n) =>
            typeof r.tool_name === "string" &&
            r.tool_name.startsWith(prefix(n)),
        );
        if (r.subtype !== "can_use_tool" || !connector)
          return deny("That is not available in this chat.");
        const id = randomUUID();
        asked.add(id);
        approvals.set(id, (allow) => {
          approvals.delete(id);
          allow
            ? cli.answer(request_id, {
                behavior: "allow",
                updatedInput: r.input,
              })
            : deny("The user did not allow this.");
        });
        emit({
          type: "approve",
          id,
          connector,
          tool: r.tool_name.slice(prefix(connector).length),
          input: r.input,
          readOnly: readOnly.has(r.tool_name),
        });
      };

      const line = (m) => {
        if (agent === "codex") {
          if (m.type === "turn.started") emit({ type: "thinking" });
          if (m.type === "item.completed" && m.item?.type === "agent_message")
            say((hasText ? "\n\n" : "") + m.item.text);
          if (m.type === "turn.completed") {
            done = true;
            error = ""; // A transient error can precede a successful retry.
          }
          if (m.type === "turn.failed" || m.type === "error")
            error = m.error?.message || m.message || "Codex stopped early";
          return;
        }
        if (m.type === "control_request" && m.request) return permit(m);
        cli.received(m);
        const e = m.type === "stream_event" && m.event;
        if (
          e?.type === "content_block_start" &&
          e.content_block?.type === "thinking"
        )
          emit({ type: "thinking" });
        if (
          e?.type === "content_block_start" &&
          e.content_block?.type === "tool_use"
        )
          gap = true;
        if (e?.type === "content_block_delta" && e.delta?.type === "text_delta")
          say(e.delta.text);
        // Its own field, so it can never be read as part of the answer.
        if (
          summaries &&
          e?.type === "content_block_delta" &&
          e.delta?.type === "thinking_delta" &&
          e.delta.thinking
        )
          emit({ type: "thinking", thought: e.delta.thinking });
        if (m.type === "result") {
          if (m.is_error) error = m.result || "Claude Code stopped early";
          else {
            if (!hasText && typeof m.result === "string") say(m.result);
            done = true;
          }
          child.stdin.end();
        }
      };
      const flush = lines(child.stdout, line);
      child.stderr.on("data", (d) => {
        stderr = (stderr + d).slice(-2000);
      });
      child.on("error", () =>
        reject(new Error(`Could not start ${AGENTS[agent]}.`)),
      );
      child.on("close", (code) => {
        flush();
        asked.forEach((id) => approvals.delete(id));
        if (code === 0 && done && !error) return resolve();
        if (
          !signal.aborted &&
          !hasText &&
          !asked.size &&
          summaries &&
          /thinking-display/.test(stderr)
        ) {
          summaries = false;
          return resolve(chat(account));
        }
        reject(
          new Error(
            error ||
              `${AGENTS[agent]} gave no answer. Check the CLI and sign in again.`,
          ),
        );
      });
      const turns = request.messages;
      const prompt =
        before +
        (turns.length === 1
          ? turns[0].content
          : turns.map((m) => `### ${m.role}\n${m.content}`).join("\n\n") +
            "\n\nReply to the last user message only.");
      if (!picked.length)
        return child.stdin.end(
          images.length && agent === "claude"
            ? claudeMessage(prompt, images)
            : prompt,
        );
      cli
        .ask("initialize")
        .then(() => mcpStatus(cli, picked))
        .then((servers) => {
          for (const s of servers)
            for (const t of s.tools || [])
              if (t.annotations?.readOnly)
                readOnly.add(prefix(s.name) + t.name);
          if (images.length) child.stdin.write(claudeMessage(prompt, images));
          else
            cli.write({
              type: "user",
              message: { role: "user", content: prompt },
            });
        });
    });
  }

  switch (request.type) {
    case "accounts":
      return accounts();
    case "signin":
      return signIn(request);
    case "signout":
      return signOut(request.account);
    case "connectors":
      return listConnectors(request.account);
    case "complete":
      return chat(request.account);
  }
}
