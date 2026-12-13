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
const name = "com.cotools.bridge";
const key = readFileSync(
  new URL("../extension-key.txt", import.meta.url),
  "utf8",
);
const origin = "chrome-extension://" + extensionId(key) + "/";

export function install({ support, hosts, claude, codex, uninstall = false }) {
  const launcher = join(support, "launch");
  const script = join(support, "host.mjs");
  const manifest = join(hosts, name + ".json");
  if (
    existsSync(manifest) &&
    JSON.parse(readFileSync(manifest, "utf8")).path !== launcher
  ) {
    throw new Error("An unrelated host is already registered at " + manifest);
  }
  if (uninstall) {
    for (const path of [manifest, launcher, script])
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
  copyFileSync(new URL("../dist/host.mjs", import.meta.url), script);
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
        description: "Cotools local CLI bridge",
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
    support: join(base, "Cotools"),
    hosts: join(base, "Google/Chrome/NativeMessagingHosts"),
    claude: findCLI("claude"),
    codex: findCLI("codex"),
    uninstall,
  });
  console.log(
    uninstall
      ? "Cotools host removed."
      : "Registered " +
          origin +
          "\nLoad unpacked from " +
          resolve(".output/chrome-mv3"),
  );
}
