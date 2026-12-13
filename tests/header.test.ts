import assert from "node:assert/strict";
import test from "node:test";
import { parseTool } from "../extension/parse.js";
import { extractTool, proseOf } from "../extension/prompt.js";

const body = '\n<p>Hi</p>\n<script>tk.toast("hi")</script>';
const meta = '{"name":"Hello","description":"Says hi","surface":"page","matches":["<all_urls>"]}';

test("tools load with the tansy header and with the toolsmith header they were saved with before the rename", () => {
  for (const word of ["tansy", "toolsmith"]) {
    const tool = parseTool(`<!-- ${word} ${meta} -->${body}`);
    assert.equal(tool.name, "Hello");
    assert.equal(tool.surface, "page");
  }
  assert.throws(() => parseTool(body), /<!-- tansy/);
});

test("a reply's tool and prose are found with either header", () => {
  for (const word of ["tansy", "toolsmith"]) {
    const reply = `It says hi.\n\n\`\`\`html\n<!-- ${word} ${meta} -->${body}\n\`\`\``;
    assert.match(extractTool(reply).html ?? "", new RegExp(`^<!-- ${word}`));
    assert.equal(proseOf(reply), "It says hi.");
  }
});
