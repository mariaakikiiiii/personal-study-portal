// AI providers. The site can talk to:
//   - Ollama (the free app on your computer, or Ollama Cloud)
//   - any OpenAI-compatible API, with ready presets for free tiers:
//       gemini      Google Gemini API (free tier, reads images)  https://aistudio.google.com/apikey
//       groq        Groq (free tier, very fast, text)            https://console.groq.com/keys
//       openrouter  OpenRouter (free ":free" models)             https://openrouter.ai/keys
//
// Choose with AI_PROVIDER. Without it, Ollama is used (old behaviour).

const PRESETS = {
  gemini: {label: 'Google Gemini (free tier)', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', keyUrl: 'aistudio.google.com/apikey'},
  groq: {label: 'Groq (free tier)', baseUrl: 'https://api.groq.com/openai/v1', keyUrl: 'console.groq.com/keys'},
  openrouter: {label: 'OpenRouter (free models)', baseUrl: 'https://openrouter.ai/api/v1', keyUrl: 'openrouter.ai/keys'},
  openai: {label: 'OpenAI-compatible API', baseUrl: '', keyUrl: 'your provider'},
};

// Models in a provider's list that cannot chat (embeddings, speech, image generation…)
const NOT_CHAT = /embed|tts|speech|whisper|transcri|imagen|image-generation|veo|aqa|audio|guard|moderation|rerank|live|lyria|computer-use|robotics/i;
// Name hints for models that accept images when the API doesn't tell us
const LOOKS_VISION = /gemini|gemma-?3|gemma-?4|vision|-vl|vl-|llava|pixtral|llama-4|scout|maverick|qwen.*vl|nemotron.*vl/i;

export function createProvider(env) {
  const kind = (env.AI_PROVIDER || 'ollama').toLowerCase();
  if (kind === 'ollama') return ollamaProvider(env);
  if (!PRESETS[kind]) throw new Error(`Unknown AI_PROVIDER "${env.AI_PROVIDER}". Use ollama, gemini, groq, openrouter or openai.`);
  return openAiProvider(kind, env);
}

// ---------------------------------------------------------------------------
// Ollama
// ---------------------------------------------------------------------------
function ollamaProvider(env) {
  const apiKey = (env.OLLAMA_API_KEY || '').trim();
  // OLLAMA_HOST wins. OLLAMA_CHAT_URL is still accepted for older setups.
  const legacyUrl = (env.OLLAMA_CHAT_URL || '').replace(/\/api\/chat\/?$/, '');
  const host = (env.OLLAMA_HOST || legacyUrl || (apiKey ? 'https://ollama.com' : 'http://127.0.0.1:11434'))
    .replace(/\/+$/, '')
    .replace(/^(?!https?:\/\/)/, 'http://');
  const isCloud = /(^|\.)ollama\.com$/i.test(new URL(host).hostname);
  if (isCloud && !apiKey) throw new Error('Ollama Cloud needs OLLAMA_API_KEY. For the local Ollama app, set OLLAMA_HOST=http://127.0.0.1:11434.');

  const numCtx = Number(env.OLLAMA_NUM_CTX || env.AI_CONTEXT_TOKENS) || 8192;
  const keepAlive = env.OLLAMA_KEEP_ALIVE || '15m';
  const headers = {'Content-Type': 'application/json', ...(apiKey ? {Authorization: `Bearer ${apiKey}`} : {})};
  const call = (route, init = {}) => fetch(host + route, {...init, headers: {...headers, ...init.headers}});
  const capCache = new Map();
  const name = isCloud ? 'Ollama Cloud' : 'Local Ollama';

  return {
    kind: 'ollama',
    label: name,
    local: !isCloud,
    where: isCloud ? 'Ollama Cloud' : host,
    numCtx,
    defaultModel: env.OLLAMA_MODEL || env.AI_MODEL || (isCloud ? 'gemma4:31b' : 'gemma3'),

    async listModels() {
      const r = await call('/api/tags', {signal: AbortSignal.timeout(8000)});
      if (!r.ok) throw Object.assign(new Error(`status ${r.status}`), {status: r.status});
      const data = await r.json();
      return (data.models || []).map(m => ({name: m.name || m.model, parameters: m.details?.parameter_size || ''}))
        .filter(m => m.name).sort((a, b) => a.name.localeCompare(b.name));
    },

    async capabilities(model) {
      if (capCache.has(model)) return capCache.get(model);
      try {
        const r = await call('/api/show', {method: 'POST', body: JSON.stringify({model}), signal: AbortSignal.timeout(8000)});
        if (!r.ok) return null;
        const data = await r.json();
        const caps = Array.isArray(data.capabilities) ? data.capabilities
          : data.projector_info || /clip|mllama|vision/i.test(JSON.stringify(data.details || {})) ? ['completion', 'vision'] : null;
        capCache.set(model, caps);
        return caps;
      } catch {
        return null;
      }
    },

    async *chat(model, messages, signal) {
      const body = {
        model, stream: true, keep_alive: keepAlive, options: {num_ctx: numCtx},
        messages: messages.map(m => ({role: m.role, content: m.content, ...(m.images?.length ? {images: m.images.map(i => i.data)} : {})})),
      };
      const r = await call('/api/chat', {method: 'POST', body: JSON.stringify(body), signal});
      if (!r.ok) {
        let detail = '';
        try { detail = (await r.json()).error || ''; } catch {}
        throw Object.assign(new Error(detail || `status ${r.status}`), {status: r.status, detail});
      }
      for await (const line of lines(r.body)) {
        let part;
        try { part = JSON.parse(line); } catch { continue; }
        if (part.error) throw new Error(part.error);
        if (part.message?.thinking) yield {type: 'thinking'};
        if (part.message?.content) yield {type: 'delta', text: part.message.content};
        if (part.done) {
          yield {type: 'done', stats: {
            tokens: part.eval_count || 0,
            seconds: part.total_duration ? +(part.total_duration / 1e9).toFixed(1) : null,
            tokensPerSecond: part.eval_count && part.eval_duration ? +(part.eval_count / (part.eval_duration / 1e9)).toFixed(1) : null,
          }};
        }
      }
    },

    explain(status, model, detail = '') {
      if (status === 400 && /image|vision|multimodal/i.test(detail)) return `"${model}" cannot read images. Choose a vision model.`;
      if (status === 401 || status === 403) return 'Ollama rejected the API key or model access. Check OLLAMA_API_KEY.';
      if (status === 402) return `Your Ollama account can't use "${model}" right now: it needs a paid plan, or your free usage has run out. Pick another model from the Model list, or check your plan and usage at ollama.com/settings.`;
      if (status === 404) return isCloud
        ? `Model "${model}" is not available on Ollama Cloud. Pick another model from the list.`
        : `Model "${model}" is not installed. Run:  ollama pull ${model}`;
      if (status === 429) return 'Ollama usage limit reached. Wait a little or check your plan.';
      if (status >= 500) return `Ollama had a problem (status ${status}). Try again, or pick a smaller model.`;
      return `Ollama returned status ${status}.${detail ? ` (${detail.slice(0, 200)})` : ''}`;
    },
    unreachable: () => isCloud
      ? 'Could not reach Ollama Cloud. Check your internet connection.'
      : `Could not reach Ollama at ${host}. Open the Ollama app (or run "ollama serve") and try again.`,
    visionHint: 'gemma3, llava, qwen2.5vl or llama3.2-vision',
  };
}

// ---------------------------------------------------------------------------
// OpenAI-compatible (Gemini, Groq, OpenRouter, …)
// ---------------------------------------------------------------------------
function openAiProvider(kind, env) {
  const preset = PRESETS[kind];
  const baseUrl = (env.AI_BASE_URL || preset.baseUrl).replace(/\/+$/, '');
  if (!baseUrl) throw new Error('Set AI_BASE_URL for AI_PROVIDER=openai (for example https://api.example.com/v1).');
  const apiKey = (env.AI_API_KEY || '').trim();
  if (!apiKey) throw new Error(`AI_PROVIDER=${kind} needs AI_API_KEY. Create a free key at ${preset.keyUrl}.`);
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
    ...(kind === 'openrouter' ? {'X-Title': 'eLearning study assistant'} : {}),
  };
  const call = (route, init = {}) => fetch(baseUrl + route, {...init, headers: {...headers, ...init.headers}});
  const label = env.AI_LABEL || preset.label;
  const configured = env.AI_MODEL || '';
  let resolvedDefault = configured;

  const provider = {
    kind,
    label,
    local: false,
    where: label,
    numCtx: Number(env.AI_CONTEXT_TOKENS) || 32768,
    get defaultModel() { return resolvedDefault; },

    async listModels() {
      const r = await call('/models', {signal: AbortSignal.timeout(10000)});
      if (!r.ok) throw Object.assign(new Error(`status ${r.status}`), {status: r.status});
      const data = await r.json();
      let list = (data.data || data.models || [])
        .map(m => ({id: String(m.id || m.name || '').replace(/^models\//, ''), raw: m}))
        .filter(m => m.id && !NOT_CHAT.test(m.id));
      // OpenRouter: only show the free models
      if (kind === 'openrouter') list = list.filter(m => m.id.endsWith(':free') || (m.raw.pricing && Number(m.raw.pricing.prompt) === 0 && Number(m.raw.pricing.completion) === 0));
      const models = list.map(m => ({name: m.id, parameters: ''})).sort((a, b) => a.name.localeCompare(b.name));
      if (!resolvedDefault && models.length) resolvedDefault = pickDefault(kind, models.map(m => m.name));
      return models;
    },

    async capabilities(model) {
      return LOOKS_VISION.test(model) ? ['completion', 'vision'] : null; // null = unknown, let the API decide
    },

    async *chat(model, messages, signal) {
      const body = {
        model, stream: true,
        messages: messages.map(m => m.images?.length
          ? {role: m.role, content: [{type: 'text', text: m.content}, ...m.images.map(i => ({type: 'image_url', image_url: {url: `data:${i.mime};base64,${i.data}`}}))]}
          : {role: m.role, content: m.content}),
      };
      const started = Date.now();
      const r = await call('/chat/completions', {method: 'POST', body: JSON.stringify(body), signal});
      if (!r.ok) {
        let detail = '';
        try { const j = await r.json(); detail = j.error?.message || j.message || (Array.isArray(j) && j[0]?.error?.message) || ''; } catch {}
        throw Object.assign(new Error(detail || `status ${r.status}`), {status: r.status, detail});
      }
      let tokens = 0;
      for await (const line of lines(r.body)) {
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') break;
        let part;
        try { part = JSON.parse(payload); } catch { continue; }
        if (part.error) throw new Error(part.error.message || 'The AI service returned an error.');
        const delta = part.choices?.[0]?.delta || {};
        if (delta.reasoning || delta.reasoning_content) yield {type: 'thinking'};
        if (delta.content) yield {type: 'delta', text: delta.content};
        tokens = part.usage?.completion_tokens || part.x_groq?.usage?.completion_tokens || tokens;
      }
      const seconds = +((Date.now() - started) / 1000).toFixed(1);
      yield {type: 'done', stats: {tokens: tokens || null, seconds, tokensPerSecond: tokens && seconds ? +(tokens / seconds).toFixed(1) : null}};
    },

    explain(status, model, detail = '') {
      const d = detail ? ` (${detail.slice(0, 200)})` : '';
      if (status === 400 && /image|vision|multimodal|image_url/i.test(detail)) return `"${model}" cannot read images. Pick a model with "vision", "vl" or "gemini" in its name.`;
      if (status === 401 || status === 403) return `${label} rejected the API key. Check AI_API_KEY (create one at ${preset.keyUrl}).${d}`;
      if (status === 402) return `"${model}" is not free on ${label}. Pick another model from the list.${d}`;
      if (status === 404) return `Model "${model}" is not available on ${label}. Pick another model from the list.`;
      if (status === 429) return `Free limit reached on ${label} for "${model}". Wait a minute, or pick another model from the list.`;
      if (status >= 500) return `${label} had a problem (status ${status}). Try again in a moment, or pick another model.`;
      return `${label} returned status ${status}.${d}`;
    },
    unreachable: () => `Could not reach ${label}. Check the server's internet connection and try again.`,
    visionHint: kind === 'gemini' ? 'any Gemini model' : 'a model with "vision" or "vl" in its name',
  };
  return provider;
}

// Prefer a fast, free, general model when AI_MODEL isn't set.
function pickDefault(kind, names) {
  const prefs = {
    gemini: [/^gemini-[\d.]+-flash$/, /flash-lite$/, /^gemini.*flash(?!.*(preview|exp|thinking|image))/, /flash/, /^gemma/],
    groq: [/gpt-oss-120b/, /gpt-oss/, /llama/, /qwen/],
    openrouter: [/gemma.*:free/, /llama.*:free/, /:free$/],
    openai: [/./],
  }[kind];
  for (const re of prefs) {
    const hit = names.filter(n => re.test(n)).sort().reverse()[0]; // newest version first
    if (hit) return hit;
  }
  return names[0];
}

// Split a streamed response body into lines.
async function* lines(body) {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, {stream: true});
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (line) yield line;
    }
  }
  if (buffer.trim()) yield buffer.trim();
}
