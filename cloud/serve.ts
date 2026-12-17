// Local adapter for the same Web Request handler used by the Vercel function.
import { createServer } from "node:http";
import { Readable, Writable } from "node:stream";
import { POST } from "../api/agent";

const { AI_GATEWAY_API_KEY, TANSY_CLOUD_TOKEN } = process.env;
if (
  !AI_GATEWAY_API_KEY ||
  !TANSY_CLOUD_TOKEN ||
  TANSY_CLOUD_TOKEN.length < 32 ||
  TANSY_CLOUD_TOKEN === AI_GATEWAY_API_KEY
)
  throw new Error(
    "Set AI_GATEWAY_API_KEY and a separate TANSY_CLOUD_TOKEN of at least 32 characters in .env.cloud.",
  );

const endpoint = "http://127.0.0.1:8787/api/agent";
createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/api/agent") {
    res.writeHead(404).end();
    return;
  }
  const abort = new AbortController();
  res.on("close", () => abort.abort());
  try {
    const request = new Request(endpoint, {
      method: "POST",
      signal: abort.signal,
      duplex: "half",
      headers: {
        authorization: req.headers.authorization ?? "",
        "content-type": req.headers["content-type"] ?? "",
      },
      body: Readable.toWeb(req),
    } as RequestInit);
    const response = await POST(request);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body)
      await response.body.pipeTo(
        Writable.toWeb(res) as WritableStream<Uint8Array>,
      );
    else res.end();
  } catch {
    res.destroy();
  }
}).listen(8787, "127.0.0.1", () =>
  console.log("Tansy Cloud listening at " + endpoint),
);
