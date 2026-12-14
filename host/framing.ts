import type { AssistantEvent, Event, Request } from "../shared/protocol";

// Chrome on macOS and Windows uses a little-endian uint32 byte count before each JSON object.
const limit = 1024 * 1024;
export function encode(message: Event | AssistantEvent | Request) {
  const body = Buffer.from(JSON.stringify(message));
  if (body.length >= limit) throw new Error("Response too large.");
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length);
  return Buffer.concat([header, body]);
}

export async function* decode(input: AsyncIterable<Buffer>) {
  let pending: Buffer = Buffer.alloc(0);
  for await (const chunk of input) {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= 4) {
      const size = pending.readUInt32LE();
      if (!size || size > limit) throw new Error("Invalid message size.");
      if (pending.length < size + 4) break;
      const message: unknown = JSON.parse(
        pending.toString("utf8", 4, 4 + size),
      );
      pending = pending.subarray(4 + size);
      yield message;
    }
  }
  if (pending.length) throw new Error("Incomplete message.");
}
