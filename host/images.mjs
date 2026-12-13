// How each CLI takes pictures. Claude Code reads them as message blocks on stdin, Codex as files.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const claudeMessage = (prompt, images) =>
  JSON.stringify({
    type: "user",
    message: {
      role: "user",
      content: [
        ...images.map((i) => ({
          type: "image",
          source: { type: "base64", media_type: i.mimeType, data: i.data },
        })),
        { type: "text", text: prompt },
      ],
    },
  }) + "\n";

export function imageFiles(images) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "tansy-images-"));
  const args = images.map((image, i) => {
    const file = path.join(folder, `${i + 1}.${image.mimeType.split("/")[1]}`);
    fs.writeFileSync(file, Buffer.from(image.data, "base64"), { mode: 0o600 });
    return "--image=" + file;
  });
  return { args, remove: () => fs.rmSync(folder, { recursive: true, force: true }) };
}
