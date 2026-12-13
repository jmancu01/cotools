import { createUIMessageStream } from './vendor/ai-sdk.js';
import { native, approve } from './native.js';

// Restricted CLI replies arrive as Native Messaging events. Keep connector inputs
// separate from the generated text, with approvals scoped to the originating port.
export function nativeStream(request, { signal, onError }) {
  return createUIMessageStream({
    onError,
    async execute({ writer }) {
      let open, count = 0;
      function close() {
        if (open) writer.write({ type: open.kind + '-end', id: open.id });
        open = undefined;
      }
      function delta(kind, text) {
        if (!text) return;
        if (open?.kind !== kind) {
          close();
          open = { kind, id: String(++count) };
          writer.write({ type: kind + '-start', id: open.id });
        }
        writer.write({ type: kind + '-delta', id: open.id, delta: text });
      }
      writer.write({ type: 'start' });
      await native(request, {
        signal,
        onEvent(event) {
          if (event.type === 'text') delta('text', event.text);
          if (event.type === 'thinking') delta('reasoning', event.thought);
          if (event.type === 'approve') {
            close();
            const { id, connector, tool, input, readOnly } = event;
            writer.write({ type: 'tool-input-available', toolCallId: id, toolName: tool, input,
              providerExecuted: true, dynamic: true, toolMetadata: { connector, readOnly } });
            writer.write({ type: 'tool-approval-request', toolCallId: id, approvalId: id });
          }
        }
      });
      close();
      writer.write({ type: 'finish', finishReason: 'stop' });
    }
  });
}

// A partial answer can contain valid HTML. Only a successful terminal part
// authorizes the builder to parse and save it.
export async function readReply(stream, signal, onEvent, failure) {
  const calls = new Map();
  let text = '', finished = false;
  const dropped = () => new Error('The connection dropped before the answer finished.');
  for await (const part of stream) {
    signal.throwIfAborted();
    if (part.type === 'error') throw failure() || new Error(part.errorText);
    if (part.type === 'abort') throw new DOMException('Cancelled', 'AbortError');
    if (finished) throw dropped();
    if (part.type === 'text-delta') {
      text += part.delta;
      onEvent?.({ type: 'text', text: part.delta });
    }
    if (part.type === 'reasoning-delta') onEvent?.({ type: 'thinking', thought: part.delta });
    if (part.type === 'tool-input-available') calls.set(part.toolCallId, part);
    if (part.type === 'tool-approval-request') {
      const call = calls.get(part.toolCallId);
      calls.delete(part.toolCallId);
      if (!call || !onEvent) await approve(part.approvalId, false);
      else onEvent({ type: 'approve', id: part.approvalId, tool: call.toolName, input: call.input,
        connector: call.toolMetadata.connector, readOnly: call.toolMetadata.readOnly === true });
    }
    if (part.type === 'finish') {
      if (part.finishReason === 'content-filter') throw new Error('The model declined this request.');
      if (part.finishReason === 'length') throw new Error('The answer was cut off. Ask for a smaller tool.');
      if (part.finishReason !== 'stop') throw dropped();
      finished = true;
    }
  }
  signal.throwIfAborted();
  if (!finished) throw dropped();
  return text;
}
