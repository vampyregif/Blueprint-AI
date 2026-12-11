import { Router } from 'express';
import { generateStructure, generateSemanticHtml } from '../services/geminiClient.js';

const router = Router();

function sendEvent(response, eventName, payload) {
  response.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
}

function streamSanitizedHtml(response, html) {
  let token = '';
  for (const character of html) {
    token += character;
    if (token.length >= 256) {
      sendEvent(response, 'token', { token });
      token = '';
    }
  }
  if (token) sendEvent(response, 'token', { token });
}

function safeErrorMessage(error) {
  const message = error instanceof Error ? error.message : String(error);
  const apiKey = process.env.GEMINI_API_KEY;
  return apiKey ? message.split(apiKey).join('[REDACTED]') : message;
}

router.post('/generate', async (request, response) => {
  const { prompt } = request.body ?? {};
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 8_000) {
    return response.status(400).json({
      error: 'prompt must be a non-empty string of at most 8000 characters.'
    });
  }

  const wantsEventStream = request.get('accept')?.includes('text/event-stream');
  if (!wantsEventStream) {
    try {
      const cleanHtml = await generateStructure(prompt);
      return response.json({
        success: true,
        html: cleanHtml,
        css: '/* Theme tokens managed via Asset Library */',
        js: ''
      });
    } catch (error) {
      const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 500
        ? error.status
        : 500;
      console.error('Semantic HTML generation failed:', safeErrorMessage(error));
      return response.status(status).json({
        success: false,
        error: status === 400
          ? error.message
          : status === 503
            ? 'Gemini API is not configured on this server.'
            : 'Semantic HTML generation failed.'
      });
    }
  }

  const controller = new AbortController();
  response.on('close', () => {
    if (!response.writableEnded) controller.abort();
  });
  response.status(200);
  response.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  response.flushHeaders();

  try {
    const html = await generateSemanticHtml({
      prompt,
      signal: controller.signal,
      onStatus: (message) => sendEvent(response, 'status', { message })
    });
    if (controller.signal.aborted) return;
    streamSanitizedHtml(response, html);
    sendEvent(response, 'done', { complete: true });
    response.end();
  } catch (error) {
    if (controller.signal.aborted || response.destroyed) return;
    console.error('Semantic HTML generation failed:', safeErrorMessage(error));
    const message = error.status && error.status < 500
      ? error.message
      : error.status === 503
        ? error.message
        : 'Semantic HTML generation failed.';
    sendEvent(response, 'error', { error: message });
    response.end();
  }
});

export default router;
