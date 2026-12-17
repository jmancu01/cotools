// One model step at a time. A complete, validated final frame is required
// before the worker sees any executable calls.
export async function requestCloudStep({ url, token, body }, signal, onEvent) {
  const response = await fetch(url, {
    method: 'POST', redirect: 'error', credentials: 'omit',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    signal: AbortSignal.any([signal, AbortSignal.timeout(135000)]), body
  });
  if (response.status === 401 || response.status === 403)
    throw new Error('Check your Tansy Cloud access code in Settings.');
  if (response.status === 413)
    throw new Error('The conversation is too large. Try a new chat or smaller images.');
  if (response.status === 503)
    throw new Error('The Tansy Cloud server is not configured.');
  if (!response.ok || !response.body)
    throw new Error('Tansy Cloud returned HTTP ' + response.status + '.');
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '', size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) throw new Error('Tansy Cloud disconnected before finishing.');
      size += value.length;
      if (size > 1_000_000) throw new Error('Tansy Cloud returned too much data.');
      buffer += value;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        const data = JSON.parse(line);
        if (data.type === 'done') return { calls: data.calls, cost: data.cost };
        if (data.type === 'error') throw new Error(data.message || 'Tansy Cloud could not finish.');
        if (data.type !== 'delta' || typeof data.text !== 'string')
          throw new Error('Unexpected response from Tansy Cloud.');
        onEvent({ type: 'delta', text: data.text });
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
