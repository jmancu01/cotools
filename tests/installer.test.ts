import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { decode, encode } from "../host/framing";
import { HOST_VERSION } from "../extension/host-version.js";

// The files the build copies into the extension.
const bundled: Record<string, string> = {
  "host/main.mjs": "build/host/main.mjs",
  "host/mcp.mjs": "build/host/mcp.mjs",
  "host/install.mjs": "scripts/install.mjs",
};

test(
  "the script downloaded in onboarding installs a working connector",
  { skip: process.platform !== "darwin" },
  async (t) => {
    const key = readFileSync("extension-key.txt", "utf8").trim();
    Object.assign(globalThis, {
      chrome: {
        runtime: { getURL: (p: string) => p, getManifest: () => ({ key }) },
      },
    });
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (path: string) =>
      new Response(readFileSync(bundled[path]!))) as typeof fetch;
    t.after(() => (globalThis.fetch = realFetch));
    const { buildInstaller } = await import("../extension/installer.js");
    const { name, script } = await buildInstaller();
    assert.match(name, /^tansy-connect-[0-9a-f]{8}\.sh$/);

    const home = mkdtempSync(join(tmpdir(), "tansy-home-"));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    const bin = join(home, "bin");
    mkdirSync(bin);
    writeFileSync(
      join(bin, "claude"),
      '#!/bin/sh\ncase "$1" in --version) echo 1.0.0;; *) echo \'{"loggedIn":true}\';; esac\n',
    );
    chmodSync(join(bin, "claude"), 0o755);
    const file = join(home, name);
    writeFileSync(file, script);
    const env = {
      HOME: home,
      PATH: `${bin}:${join(process.execPath, "..")}:/usr/bin:/bin`,
    };
    const output = execFileSync("sh", [file], { env, encoding: "utf8" });
    assert.match(output, /Registered chrome-extension:\/\//);

    const manifest = JSON.parse(
      readFileSync(
        join(
          home,
          "Library/Application Support/Google/Chrome/NativeMessagingHosts/com.tansy.bridge.json",
        ),
        "utf8",
      ),
    );
    // Chrome keeps the port open while it waits, so the input stays open here too.
    const host = spawn(manifest.path, [manifest.allowed_origins[0]], { env });
    t.after(() => host.kill());
    host.stdin.write(encode({ type: "status", provider: "claude" }));
    for await (const event of decode(host.stdout)) {
      assert.partialDeepStrictEqual(event, {
        signedIn: true,
        host: HOST_VERSION,
      });
      return;
    }
    assert.fail("The connector did not answer.");
  },
);
