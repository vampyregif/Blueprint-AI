import { parseFragment, serialize } from 'parse5';

const DEFAULT_MODEL = 'gemini-2.5-flash';
const MAX_PROMPT_LENGTH = 8_000;
const SYSTEM_INSTRUCTIONS = [
  'You are BlueprintAI Structural Contractor.',
  'Generate only semantic, accessible HTML structure and ARIA landmarks for the requested website.',
  'Return an HTML fragment only, with no Markdown fences or explanation.',
  'Do not generate CSS, style attributes, style elements, scripts, event handlers, or class attributes.',
  'Do not use third-party utility classes or custom classes.',
  'Use meaningful headings, labels, landmarks, and accessible link and control text.'
].join(' ');

const ALLOWED_ELEMENTS = new Set([
  'a', 'abbr', 'address', 'article', 'aside', 'b', 'blockquote', 'br', 'button',
  'caption', 'cite', 'code', 'dd', 'del', 'details', 'dfn', 'div', 'dl', 'dt',
  'em', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3',
  'h4', 'h5', 'h6', 'header', 'hr', 'i', 'img', 'input', 'ins', 'kbd', 'label',
  'legend', 'li', 'main', 'mark', 'nav', 'ol', 'optgroup', 'option', 'output',
  'p', 'picture', 'pre', 'q', 's', 'samp', 'section', 'select', 'small', 'source',
  'span', 'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'textarea',
  'tfoot', 'th', 'thead', 'time', 'tr', 'u', 'ul', 'var', 'video'
]);

const REMOVE_WITH_CONTENT = new Set([
  'base', 'embed', 'iframe', 'link', 'meta', 'object', 'script', 'style', 'template'
]);

const ALLOWED_ATTRIBUTES = new Set([
  'alt', 'checked', 'colspan', 'datetime', 'dir', 'disabled', 'for', 'height',
  'hidden', 'href', 'id', 'lang', 'max', 'maxlength', 'min', 'minlength',
  'multiple', 'name', 'placeholder', 'readonly', 'required', 'role', 'rowspan',
  'scope', 'selected', 'size', 'src', 'step', 'tabindex', 'target', 'title',
  'type', 'value', 'width'
]);

function isSafeUrl(value, attributeName) {
  const url = value.trim();
  if (!url) return true;
  const compact = url.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
  if (compact.startsWith('javascript:') || compact.startsWith('data:') || compact.startsWith('vbscript:')) {
    return false;
  }
  if (attributeName === 'href' && /^(mailto:|tel:|#)/i.test(url)) return true;
  return !/^[a-z][a-z\d+.-]*:/i.test(url) || /^https?:/i.test(url);
}

function sanitizeAttributes(element) {
  if (!element.attrs) return;
  element.attrs = element.attrs.filter(({ name, value }) => {
    if (name === 'class' || name === 'style' || name.startsWith('on') || name.startsWith('data-')) {
      return false;
    }
    if (name.startsWith('aria-')) return true;
    if (!ALLOWED_ATTRIBUTES.has(name)) return false;
    if ((name === 'href' || name === 'src') && !isSafeUrl(value, name)) return false;
    if (name === 'target' && value !== '_blank' && value !== '_self') return false;
    return true;
  });
}

function sanitizeChildren(parent) {
  if (!Array.isArray(parent.childNodes)) return;
  const safeChildren = [];
  for (const child of parent.childNodes) {
    if (REMOVE_WITH_CONTENT.has(child.tagName)) continue;
    if (!child.tagName) {
      safeChildren.push(child);
      continue;
    }
    sanitizeAttributes(child);
    sanitizeChildren(child);
    if (ALLOWED_ELEMENTS.has(child.tagName)) {
      safeChildren.push(child);
    } else {
      safeChildren.push(...child.childNodes);
    }
  }
  parent.childNodes = safeChildren;
  safeChildren.forEach((child) => { child.parentNode = parent; });
}

export function sanitizeSemanticHtml(source) {
  if (typeof source !== 'string') {
    throw new TypeError('Generated HTML must be a string.');
  }
  const fragment = parseFragment(source);
  sanitizeChildren(fragment);
  return serialize(fragment).trim();
}

function extractHtml(text) {
  return text
    .trim()
    .replace(/^```html[ \t]*\r?\n?/i, '')
    .replace(/\r?\n?```[ \t]*$/, '')
    .trim();
}

function parseSseEvent(eventText) {
  const data = eventText
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trimStart())
    .join('\n');
  if (!data || data === '[DONE]') return { done: data === '[DONE]', text: '' };

  let payload;
  try {
    payload = JSON.parse(data);
  } catch {
    throw new GeminiClientError('Gemini returned an invalid streaming response.', 502);
  }
  const text = payload.candidates?.[0]?.content?.parts
    ?.map((part) => typeof part.text === 'string' ? part.text : '')
    .join('') || '';
  return { done: false, text };
}

async function readGeminiStream(response) {
  if (!response.body?.getReader) {
    throw new GeminiClientError('Gemini did not return a readable response.', 502);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let output = '';

  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      buffer = buffer.replace(/\r\n/g, '\n');
      let separator = buffer.indexOf('\n\n');
      while (separator >= 0) {
        const eventText = buffer.slice(0, separator);
        buffer = buffer.slice(separator + 2);
        const event = parseSseEvent(eventText);
        output += event.text;
        if (event.done) return output;
        separator = buffer.indexOf('\n\n');
      }
      if (done) break;
    }
    if (buffer.trim()) output += parseSseEvent(buffer).text;
    return output;
  } finally {
    reader.releaseLock();
  }
}

export class GeminiClientError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = 'GeminiClientError';
    this.status = status;
  }
}

export async function generateSemanticHtml({
  prompt,
  signal,
  onStatus = () => {},
  apiKey = process.env.GEMINI_API_KEY,
  model = process.env.GEMINI_MODEL || DEFAULT_MODEL,
  fetchImpl = globalThis.fetch
} = {}) {
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > MAX_PROMPT_LENGTH) {
    throw new GeminiClientError(`prompt must be a non-empty string of at most ${MAX_PROMPT_LENGTH} characters.`, 400);
  }
  if (typeof apiKey !== 'string' || !apiKey.trim()) {
    throw new GeminiClientError('Gemini API is not configured on this server.', 503);
  }
  if (!/^[a-zA-Z0-9._-]+$/.test(model)) {
    throw new GeminiClientError('Gemini model configuration is invalid.', 500);
  }

  onStatus('Generating Semantic HTML...');
  const url = new URL(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent`
  );
  url.searchParams.set('alt', 'sse');

  let response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTIONS }] },
        contents: [{ role: 'user', parts: [{ text: prompt.trim() }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 8192 }
      }),
      signal
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new GeminiClientError(`Could not connect to Gemini: ${error.message}`, 502);
  }

  if (!response.ok) {
    const status = response.status === 429 ? 503 : 502;
    const responseText = await response.text();
    let detail = responseText.trim();
    try {
      detail = JSON.parse(responseText).error?.message || detail;
    } catch {
      // Keep the upstream response text when it is not JSON.
    }
    if (detail.length > 2_000) detail = `${detail.slice(0, 2_000)}…`;
    throw new GeminiClientError(
      `Gemini request failed with HTTP ${response.status}${detail ? `: ${detail}` : '.'}`,
      status
    );
  }

  const generatedText = await readGeminiStream(response);
  if (!generatedText.trim()) {
    throw new GeminiClientError('Gemini returned no HTML content.', 502);
  }

  onStatus('Sanitizing DOM...');
  const html = sanitizeSemanticHtml(extractHtml(generatedText));
  if (!html) throw new GeminiClientError('Gemini did not return usable HTML.', 502);
  return html;
}

export function generateStructure(prompt, options = {}) {
  return generateSemanticHtml({ ...options, prompt });
}
