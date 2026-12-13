import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test(
  "Optional loopback sync serves paired HTML files without exposing any AI operations",
  { timeout: 5000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "cotools-sync-"));
    const tokenFile = join(dir, "token");
    const probe = createServer().listen(0, "127.0.0.1");
    await once(probe, "listening");
    const address = probe.address();
    assert(address && typeof address === "object");
    probe.close();
    await once(probe, "close");
    const port = address.port;
    const child = spawn(
      process.execPath,
      ["bridge/cotools.mjs", "serve", dir],
      {
        env: {
          HOME: dir,
          PATH: dir,
          TOOLSMITH_PORT: String(port),
          TOOLSMITH_TOKEN_FILE: tokenFile,
        },
      },
    );
    const closed = once(child, "close");
    t.after(async () => {
      child.kill();
      await closed;
      await rm(dir, { recursive: true, force: true });
    });
    await Promise.race([
      once(child.stdout, "data"),
      closed.then(() => {
        throw new Error("Folder sync failed to start.");
      }),
    ]);
    const url = "http://127.0.0.1:" + port;
    const token = await readFile(tokenFile, "utf8");
    const headers = { "x-toolsmith-token": token };
    const body = JSON.stringify({ code: "ABCD-1234" });
    assert.equal((await fetch(url + "/tools")).status, 401);
    assert.equal(
      (await fetch(url + "/allow", { method: "POST", headers, body })).status,
      200,
    );
    const pair = async () =>
      (await fetch(url + "/pair", { method: "POST", body })).json();
    assert.equal((await pair()).token, token);
    assert.deepEqual(await pair(), { waiting: true });
    await writeFile(join(dir, "one.html"), "<button>One</button>");
    assert.deepEqual(await (await fetch(url + "/tools", { headers })).json(), {
      tools: [{ file: "one.html", html: "<button>One</button>" }],
    });
    for (const route of [
      "accounts",
      "signin",
      "signout",
      "connectors",
      "approve",
      "chat",
    ])
      assert.equal((await fetch(url + "/" + route, { headers })).status, 404);
  },
);
