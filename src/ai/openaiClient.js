function responseText(payload) {
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(payload?.output)) {
    return payload.output.flatMap((item) => item.content || [])
      .filter((item) => item.type === 'output_text')
      .map((item) => item.text || '').join('');
  }
  throw new Error('OpenAI response did not contain JSON text.');
}

export async function callOpenAI({ model = 'gpt-4.1-mini', timeoutSec = 90, maxRetries = 1, signal, schema, strict = false, system, prompt, temperature }) {
  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (signal?.aborted) throw new DOMException('Generation cancelled.', 'AbortError');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(new Error('OpenAI request timed out.')), timeoutSec * 1000);
    const abort = () => controller.abort(signal.reason);
    signal?.addEventListener('abort', abort, { once: true });
    try {
      const response = await fetch('/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model,
          messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
          ...(temperature == null ? {} : { temperature }),
          response_format: {
            type: 'json_schema',
            json_schema: { name: 'match_moment', strict, schema }
          }
        })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        const detail = payload?.error?.message || `OpenAI request failed (${response.status}).`;
        throw new Error(detail);
      }
      let parsed;
      try {
        parsed = JSON.parse(responseText(payload));
      } catch (error) {
        throw new Error(`OpenAI returned invalid JSON: ${error.message}`);
      }
      return { data: parsed, usage: payload.usage || null };
    } catch (error) {
      if (signal?.aborted) throw new DOMException('Generation cancelled.', 'AbortError');
      lastError = error;
      if (attempt < maxRetries) await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
    }
  }
  throw lastError || new Error('OpenAI request failed.');
}
