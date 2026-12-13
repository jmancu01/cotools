import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { claudeMessage, imageFiles } from "../host/images.mjs";
import { parseRequest } from "../shared/protocol";

const image = { mimeType: "image/png", data: "aGVsbG8=" };

test("images are validated and reach each CLI in its own shape", () => {
  const send = { type: "send", prompt: "Look", images: [image] };
  const parsed = parseRequest(send);
  assert(parsed.type === "send");
  assert.deepEqual(parsed.images, [image]);
  for (const images of [
    [{ ...image, mimeType: "image/svg+xml" }],
    [{ ...image, data: "../etc/passwd" }],
    Array(6).fill(image),
  ])
    assert.throws(() => parseRequest({ ...send, images }), /Invalid images/);

  const content = JSON.parse(claudeMessage("Look", [image])).message.content;
  assert.deepEqual(content[0].source, {
    type: "base64",
    media_type: "image/png",
    data: image.data,
  });
  assert.deepEqual(content[1], { type: "text", text: "Look" });

  const files = imageFiles([image]);
  const file = files.args[0]!.slice("--image=".length);
  assert.equal(fs.readFileSync(file, "utf8"), "hello");
  files.remove();
  assert(!fs.existsSync(file));
});
