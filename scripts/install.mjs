import { createHash } from "node:crypto";
import {
  accessSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export function extensionId(key) {
  return createHash("sha256")
    .update(Buffer.from(key, "base64"))
    .digest("hex")
    .slice(0, 32)
    .replace(/./g, (c) => String.fromCharCode(97 + parseInt(c, 16)));
}

function quote(value) {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}
const name = "com.tansy.bridge";
const key = readFileSync(
  new URL("../extension-key.txt", import.meta.url),
  "utf8",
);
const origin = "chrome-extension://" + extensionId(key) + "/";

export function install({ support, hosts, claude, codex, uninstall = false }) {
  const launcher = join(support, "launch");
  const script = join(support, "host.mjs");
  const server = join(support, "mcp.mjs");
  const manifest = join(hosts, name + ".json");
  if (
    existsSync(manifest) &&
    JSON.parse(readFileSync(manifest, "utf8")).path !== launcher
  ) {
    throw new Error("An unrelated host is already registered at " + manifest);
  }
  if (uninstall) {
    for (const path of [
      manifest,
      launcher,
      script,
      server,
      join(support, "runtime/node"),
      join(support, "runtime/LICENSE"),
    ])
      rmSync(path, { force: true });
    return;
  }
  if (!claude && !codex)
    throw new Error(
      "Install Claude Code or Codex and make its CLI available on PATH first.",
    );
  for (const binary of [claude, codex])
    if (binary) accessSync(binary, constants.X_OK);
  mkdirSync(hosts, { recursive: true });
  const workspace = join(support, "workspace");
  mkdirSync(workspace, { recursive: true, mode: 0o700 });
  copyFileSync(new URL("../build/host/main.mjs", import.meta.url), script);
  copyFileSync(new URL("../build/host/mcp.mjs", import.meta.url), server);
  const command = [process.execPath, script, claude ?? "", codex ?? "", origin]
    .map(quote)
    .join(" ");
  writeFileSync(
    launcher,
    "#!/bin/sh\nexport PATH=" +
      quote(dirname(process.execPath)) +
      ':"$PATH"\ncd ' +
      quote(workspace) +
      " || exit 1\nexec " +
      command +
      ' "$@"\n',
    { mode: 0o700 },
  );
  writeFileSync(
    manifest,
    JSON.stringify(
      {
        name,
        description: "Tansy local CLI bridge",
        path: launcher,
        type: "stdio",
        allowed_origins: [origin],
      },
      null,
      2,
    ) + "\n",
    { mode: 0o600 },
  );
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.platform !== "darwin")
    throw new Error("The installer currently supports macOS only.");
  const base = join(homedir(), "Library/Application Support");
  const uninstall = process.argv.includes("--uninstall");
  const findCLI = (name) =>
    process.env.PATH.split(":")
      .filter(Boolean)
      .map((dir) => resolve(dir, name))
      .find((file) => {
        try {
          accessSync(file, constants.X_OK);
          return true;
        } catch {
          return false;
        }
      });
  install({
    support: join(base, "Tansy"),
    hosts: join(base, "Google/Chrome/NativeMessagingHosts"),
    claude: findCLI("claude"),
    codex: findCLI("codex"),
    uninstall,
  });
  // Claude Code refuses MCP servers that an allowlist leaves out.
  try {
    const settings = JSON.parse(
      readFileSync(join(homedir(), ".claude/settings.json"), "utf8"),
    );
    const allowed = settings.allowedMcpServers;
    if (
      !uninstall &&
      Array.isArray(allowed) &&
      !allowed.some((entry) => entry?.serverName === "tansy")
    )
      console.warn(
        'Warning: ~/.claude/settings.json has an allowedMcpServers list without Tansy. Add {"serverName": "tansy"} so Claude Code can use the browser tools.',
      );
  } catch {
    /* No Claude Code settings. */
  }
  console.log(
    uninstall
      ? "Tansy host removed."
      : "Registered " +
          origin +
          (existsSync("build/chrome")
            ? "\nLoad unpacked from " + resolve("build/chrome")
            : ""),
  );
}
