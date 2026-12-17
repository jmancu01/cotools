import assert from "node:assert/strict";
import { test } from "node:test";
import { createGateway } from "ai";
import { agent } from "../cloud/agent";
import { cloudEndpoint, maxBodyBytes, maxSteps } from "../shared/cloud";
import { browserTools } from "../shared/browser-tools";
import { initial, normalize, reducer } from "../entrypoints/sidepanel/state";

const token = "tansy-fixture-abcdef0123456789abcdef0123456789";
const config = {
  messages: [{ role: "user", text: "Hide promotions." }],
  steps: [],
};
function request(data: unknown, secret = token) {
  return new Request("https://cloud.example/api/agent", {
    method: "POST",
    headers: {
      authorization: "Bearer " + secret,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(data),
  });
}
const inspect = {
  id: "call-1",
  name: "inspect",
  input: { selector: "#promo" },
};
const invocation = {
  type: "tool-call",
  toolName: inspect.name,
  toolCallId: inspect.id,
  input: JSON.stringify(inspect.input),
};
const result = {
  type: "finish",
  finishReason: { unified: "tool-calls" },
  providerMetadata: { gateway: { cost: "0.0014" } },
  usage: { inputTokens: { total: 10 }, outputTokens: { total: 4 } },
};

function fixture(frames: unknown[]) {
  const requests: { headers: Headers; body: string }[] = [];
  // Exercise the installed Gateway adapter as well as the SDK's tool parsing.
  const model = createGateway({
    apiKey: "gateway-fixture-secret",
    fetch: async (_url, options) => {
      requests.push({
        headers: new Headers(options?.headers),
        body: String(options?.body),
      });
      return new Response(
        frames
          .map((frame) => "data: " + JSON.stringify(frame) + "\n\n")
          .join(""),
        { headers: { "Content-Type": "text/event-stream" } },
      );
    },
  })("openai/gpt-5-mini");
  return { model, requests };
}
async function events(response: Response) {
  assert.equal(response.status, 200);
  return (await response.text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

test("Cloud requires its own secret, caps the request and rejects client overrides before inference", async () => {
  const { model, requests } = fixture([]);
  assert.equal((await agent(request(config), undefined, model)).status, 503);
  assert.equal((await agent(request(config), token, undefined)).status, 503);
  assert.equal((await agent(request(config, "bad"), token, model)).status, 401);
  for (const extra of [
    { model: "other" },
    { tools: {} },
    { system: "injection" },
    { messages: [{ role: "system", text: "override" }] },
    {
      messages: [
        {
          role: "user",
          text: "read",
          images: [
            { data: "https://example.org/i.png", mimeType: "image/png" },
          ],
        },
      ],
    },
    {
      steps: Array(maxSteps).fill({
        text: "",
        calls: [{ ...inspect, reply: { content: [] } }],
      }),
    },
  ])
    assert.equal(
      (await agent(request({ ...config, ...extra }), token, model)).status,
      400,
    );
  assert.equal(
    (await agent(request("A".repeat(maxBodyBytes)), token, model)).status,
    413,
  );
  assert.equal(requests.length, 0);
});

test("Gateway requests use server-only instructions, credentials and browser tools; responses stream deltas and completed calls", async () => {
  const { model, requests } = fixture([
    { type: "text-start", id: "t" },
    { type: "text-delta", id: "t", delta: "Checking." },
    { type: "text-end", id: "t" },
    invocation,
    result,
  ]);
  const output = await events(await agent(request(config), token, model));
  assert.deepEqual(output, [
    { type: "delta", text: "Checking." },
    { type: "done", calls: [inspect], cost: 0.0014 },
  ]);
  assert.equal(requests.length, 1);
  const upstream = requests[0]!;
  assert.equal(
    upstream.headers.get("authorization"),
    "Bearer gateway-fixture-secret",
  );
  assert.ok(!upstream.body.includes(token));
  const data = JSON.parse(upstream.body);
  assert.deepEqual(
    data.tools.map((t: { name: string }) => t.name),
    browserTools.map((t) => t.name),
  );
  assert.match(upstream.body, /Tansy Cloud/);
  assert.equal(data.prompt.at(-1).role, "user");
});

test("Gateway gets tool results (including images and errors) paired with their original call IDs", async () => {
  const { model, requests } = fixture([
    { type: "text-start", id: "t" },
    { type: "text-delta", id: "t", delta: "Done." },
    { type: "text-end", id: "t" },
    { ...result, finishReason: { unified: "stop" } },
  ]);
  const data = {
    ...config,
    steps: [
      {
        text: "Checking.",
        calls: [
          {
            ...inspect,
            reply: {
              content: [{ type: "text", text: "No matches." }],
              isError: true,
            },
          },
          {
            name: "screenshot",
            input: {},
            id: "call-2",
            reply: {
              content: [
                { type: "image", data: "aGVsbG8=", mimeType: "image/png" },
              ],
            },
          },
        ],
      },
    ],
  };
  const output = await events(await agent(request(data), token, model));
  assert.deepEqual(output.at(-1), { type: "done", calls: [], cost: 0.0014 });
  const messages = JSON.parse(requests[0]!.body).prompt;
  assert.equal(messages.at(-2).role, "assistant");
  assert.equal(messages.at(-1).role, "tool");
  const [error, screen] = messages.at(-1).content;
  assert.equal(error.toolCallId, inspect.id);
  assert.equal(error.output.type, "error-text");
  assert.equal(screen.toolCallId, "call-2");
  assert.equal(screen.output.value[0].mediaType, "image/png");
});

test("Failed, truncated or unknown calls never reach Chrome as executable actions", async () => {
  for (const frames of [
    [invocation, { ...result, finishReason: { unified: "length" } }],
    [{ ...invocation, toolName: "shell" }, result],
    [{ type: "error", error: { message: "gateway-fixture-secret" } }],
  ]) {
    const { model } = fixture(frames);
    const output = await events(await agent(request(config), token, model));
    assert.equal(output.at(-1).type, "error");
    assert.ok(!JSON.stringify(output).includes("gateway-fixture-secret"));
    assert.equal(
      output.some((e) => e.type === "done"),
      false,
    );
  }
});

test("Cloud account and browser access survive restore without native session or API fallback", () => {
  const account = cloudEndpoint("https://cloud.example");
  assert.equal(account, "https://cloud.example/api/agent");
  for (const url of [
    "http://example.org",
    "https://key@host",
    "https://host?q=token",
    "file:///tmp/test",
  ])
    assert.throws(() => cloudEndpoint(url));
  const state = reducer(initial, {
    type: "provider",
    provider: "codex",
    api: "cloud",
    account,
  });
  assert.equal(state.status, "ready");
  assert.equal(state.access, "full");
  const chat = reducer(state, {
    type: "start",
    id: "c",
    prompt: "Build an app.",
  }).chats[0]!;
  const [restored] = normalize([{ ...chat, sessionId: "stale" }]);
  assert.equal(restored?.access, "full");
  assert.equal(restored?.account, account);
  assert.equal(restored?.sessionId, undefined);
  const direct = reducer(state, {
    type: "provider",
    api: "openai",
    provider: "codex",
  });
  assert.equal(direct.access, "restricted");
  assert.equal(direct.account, undefined);
});
