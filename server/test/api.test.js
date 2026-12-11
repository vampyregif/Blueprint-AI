import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { after, before, test } from 'node:test';
import { strFromU8, unzipSync } from 'fflate';

const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), 'blueprintai-api-'));
process.env.SQLITE_FILENAME = path.join(temporaryDirectory, 'test.sqlite');

const { db } = await import('../db/knex.js');
const { createApp } = await import('../app.js');
const { sanitizeExportHtml } = await import('../services/exporter.js');
const { generateSemanticHtml, sanitizeSemanticHtml } = await import('../services/geminiClient.js');
let server;
let baseUrl;

before(async () => {
  await db.migrate.latest();
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await db.destroy();
  await rm(temporaryDirectory, { recursive: true, force: true });
});

test('migrations seed the three system launcher templates', async () => {
  const healthResponse = await fetch(`${baseUrl}/api/health`);
  assert.equal(healthResponse.status, 200);
  assert.deepEqual(await healthResponse.json(), { status: 'ok' });

  const shellResponse = await fetch(`${baseUrl}/`);
  assert.equal(shellResponse.status, 200);
  const shellMarkup = await shellResponse.text();
  assert.match(shellMarkup, /id="landing-screen"/);
  assert.match(shellMarkup, /\/js\/ui-icons\.js/);
  assert.match(shellMarkup, /id="file-rail-toggle"/);
  assert.match(shellMarkup, /data-global-style="--page-background"/);
  assert.match(shellMarkup, /id="page-font-family"/);
  assert.match(shellMarkup, /id="global-scale"/);
  assert.match(shellMarkup, /id="recent-projects-section"/);
  assert.ok(shellMarkup.indexOf('/js/storage.js') < shellMarkup.indexOf('/js/app.js'));
  assert.doesNotMatch(shellMarkup, /\p{Extended_Pictographic}/u);
  const logoResponse = await fetch(`${baseUrl}/assets/blueprint-mark.svg`);
  assert.equal(logoResponse.status, 200);
  assert.match(await logoResponse.text(), /<svg/);
  const styleResponse = await fetch(`${baseUrl}/css/styles.css`);
  assert.equal(styleResponse.status, 200);
  assert.match(await styleResponse.text(), /\[data-theme="dark"\]/);
  const routerResponse = await fetch(`${baseUrl}/js/router.js`);
  assert.equal(routerResponse.status, 200);
  assert.match(await routerResponse.text(), /function setScreen/);
  const bridgeResponse = await fetch(`${baseUrl}/js/bridge.js`);
  assert.equal(bridgeResponse.status, 200);
  assert.match(await bridgeResponse.text(), /function injectPreviewIds/);
  const canvasScriptResponse = await fetch(`${baseUrl}/js/canvas-script.js`);
  assert.equal(canvasScriptResponse.status, 200);
  assert.match(await canvasScriptResponse.text(), /data-bp-overlay/);
  for (const asset of ['app.js', 'inspector.js', 'assets.js', 'icon-pack.js', 'ui-icons.js', 'storage.js']) {
    const response = await fetch(`${baseUrl}/js/${asset}`);
    assert.equal(response.status, 200, `${asset} should be served`);
  }

  const response = await fetch(`${baseUrl}/api/templates`);
  assert.equal(response.status, 200);
  const templates = await response.json();
  assert.deepEqual(templates.map(({ title }) => title), [
    'Coding Portfolio',
    'SaaS Landing Page',
    'Small Business Website'
  ]);
});

test('local project storage upserts, caps, retrieves, deletes, and handles quota', async () => {
  const source = await readFile(new URL('../../public/js/storage.js', import.meta.url), 'utf8');
  const data = new Map();
  let quota = Infinity;
  const localStorage = {
    getItem: (key) => data.get(key) ?? null,
    setItem(key, value) {
      if (key === 'blueprintai_recent_projects' && value.length > quota) {
        const error = new Error('Storage quota exceeded');
        error.name = 'QuotaExceededError';
        throw error;
      }
      data.set(key, String(value));
    },
    removeItem: (key) => data.delete(key)
  };
  const context = { window: { localStorage } };
  vm.runInNewContext(source, context);
  const storage = context.window.BlueprintStorage;

  for (let index = 0; index < 7; index += 1) {
    assert.equal(storage.saveProjectToLocal({
      id: `project-${index}`,
      name: `Project ${index}`,
      html: `<main>${index}</main>`,
      css: '',
      js: '',
      themeTokens: {}
    }), true);
  }
  assert.equal(storage.getRecentProjects().length, 6);
  assert.equal(storage.getRecentProjects()[0].id, 'project-6');
  storage.setActiveProjectId('project-6');
  assert.equal(storage.getActiveProjectId(), 'project-6');
  assert.equal(storage.getProjectFromLocal('project-4').name, 'Project 4');
  assert.equal(storage.saveProjectToLocal({
    id: 'project-4', name: 'Updated project', html: '<main>Updated</main>'
  }), true);
  assert.equal(storage.getRecentProjects()[0].id, 'project-4');
  assert.equal(storage.getRecentProjects()[0].css, '');
  assert.equal(storage.deleteProjectFromLocal('project-4'), true);
  assert.equal(storage.getProjectFromLocal('project-4'), null);

  quota = 250;
  assert.equal(storage.saveProjectToLocal({
    id: 'quota-project', name: 'Kept project', html: '<main>small</main>'
  }), true);
  assert.equal(storage.getRecentProjects()[0].id, 'quota-project');
  quota = 10;
  assert.equal(storage.saveProjectToLocal({
    id: 'too-large', name: 'Large project', html: 'x'.repeat(100)
  }), false);
  data.set('blueprintai_recent_projects', '{bad json');
  assert.equal(storage.getRecentProjects().length, 0);
});

test('asset manager updates one token block and deduplicates transition utilities', async () => {
  const source = await readFile(new URL('../../public/js/assets.js', import.meta.url), 'utf8');
  const root = { querySelectorAll: () => [], querySelector: () => null };
  let previewCss = '';
  const bridge = {
    previewStyle: (_id, css) => {
      previewCss = css;
      return true;
    },
    clearPreview() {}
  };
  const context = {
    window: {},
    document: { querySelector: () => root }
  };
  vm.runInNewContext(source, context);

  let css = '';
  const assets = context.window.BlueprintAssets.create({
    bridge,
    getCss: () => css,
    setCss: (nextCss) => { css = nextCss; }
  });
  assert.equal(assets.commitToken('--accent-glow', '#ff0000'), true);
  assert.equal(assets.commitToken('--accent-glow', '#00ff00'), true);
  assert.equal((css.match(/:root\s*\{/g) || []).length, 1);
  assert.match(css, /--accent-glow:\s*#00ff00;/);
  assert.equal(assets.commitToken('--page-background', '#f3f4f6'), true);
  assert.equal(assets.commitToken('--page-font-family', 'Georgia, serif'), true);
  assert.equal(assets.commitToken('--base-font-size', '18px'), true);
  assert.equal((css.match(/body\s*\{/g) || []).length, 1);
  assert.match(css, /background-color:\s*var\(--page-background\)/);
  assert.equal(assets.previewToken('--page-background', '#ffffff'), true);
  assert.match(previewCss, /body\s*\{[^}]*font-family:\s*var\(--page-font-family\)/);

  const once = assets.ensureTransitionStyles(css);
  const twice = assets.ensureTransitionStyles(once);
  assert.equal(twice, once);
  assert.equal((twice.match(/\.fade-in\s*\{/g) || []).length, 1);
});

test('system icon pack exposes all fourteen icons in their groups', async () => {
  const source = await readFile(new URL('../../public/js/icon-pack.js', import.meta.url), 'utf8');
  const context = { window: {}, document: {} };
  vm.runInNewContext(source, context);
  const icons = context.window.BlueprintIcons;
  assert.equal([...icons.names()].length, 14);
  assert.equal(new Set(icons.names()).size, 14);
  assert.equal(Object.keys(icons.groups()).join(','), 'Navigation,Engagement,Utilities');
  for (const name of icons.names()) {
    assert.match(icons.get(name), /^<svg\b/);
    assert.match(icons.get(name), /<\/svg>$/);
  }
});

test('UI icon helper exposes the shared outline icon set', async () => {
  const source = await readFile(new URL('../../public/js/ui-icons.js', import.meta.url), 'utf8');
  const context = { window: {} };
  vm.runInNewContext(source, context);
  const icons = context.window.BlueprintUiIcons;
  assert.deepEqual([...icons.names()], [
    'home', 'chevron-left', 'chevron-right', 'chevron-up', 'chevron-down',
    'download', 'layers', 'grid', 'monitor', 'tablet', 'smartphone', 'eye',
    'code', 'columns', 'zap', 'image', 'sliders', 'sparkles', 'trash'
  ]);
  for (const name of icons.names()) {
    const svg = icons.get(name);
    assert.match(svg, /viewBox="0 0 24 24"/);
    assert.match(svg, /fill="none" stroke="currentColor" stroke-width="1\.75"/);
    assert.match(svg, /stroke-linecap="round" stroke-linejoin="round"/);
  }
});

test('frontend generation client maps progress, streams sanitized tokens, and supports Stop', async () => {
  const source = await readFile(new URL('../../public/js/app.js', import.meta.url), 'utf8');
  const stopButton = { addEventListener() {} };
  const context = {
    window: {},
    document: { querySelector: () => stopButton },
    AbortController,
    TextDecoder
  };
  vm.runInNewContext(source, context);

  const statuses = [];
  const tokens = [];
  const events = [
    'event: status\ndata: {"message":"Generating Semantic HTML..."}\n\n',
    'event: status\ndata: {"message":"Sanitizing DOM..."}\n\n',
    'event: token\ndata: {"token":"<main>"}\n\n',
    'event: token\ndata: {"token":"<h1>Ready</h1></main>"}\n\n',
    'event: done\ndata: {"complete":true}\n\n'
  ].join('');
  const client = context.window.BlueprintApp.create({
    fetchImpl: async (url, options) => {
      assert.equal(url, '/api/ai/generate');
      assert.equal(JSON.parse(options.body).prompt, 'Create a page');
      return new Response(events, { status: 200 });
    },
    onStatus: (message) => statuses.push(message),
    onToken: (token) => tokens.push(token)
  });
  assert.equal(await client.generate('Create a page'), '<main><h1>Ready</h1></main>');
  assert.deepEqual(statuses, [
    'Generating Semantic HTML...',
    'Generating Semantic HTML...',
    'Sanitizing Layout...',
    ''
  ]);
  assert.deepEqual(tokens, ['<main>', '<h1>Ready</h1></main>']);

  let stoppedStatus;
  const stoppable = context.window.BlueprintApp.create({
    fetchImpl: (_url, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => {
        const error = new Error('aborted');
        error.name = 'AbortError';
        reject(error);
      }, { once: true });
    }),
    onStatus: (message) => { stoppedStatus = message; }
  });
  const pending = stoppable.generate('Create a page');
  stoppable.stop();
  assert.equal(await pending, null);
  assert.equal(stoppedStatus, 'Generation stopped.');

  let saveTimer;
  let saveDelay;
  const savedProjects = [];
  context.window.setTimeout = (callback, delay) => {
    saveTimer = callback;
    saveDelay = delay;
    return 1;
  };
  context.window.clearTimeout = () => {};
  context.window.BlueprintStorage = {
    saveProjectToLocal: (project) => {
      savedProjects.push(project);
      return true;
    }
  };
  const autosave = context.window.BlueprintApp.create({
    fetchImpl: async () => new Response(events, { status: 200 }),
    getProjectSnapshot: () => ({ id: 'local-project', name: 'Local project', html: 'old html' })
  });
  await autosave.generate('Create a page');
  assert.equal(saveDelay, 500);
  assert.equal(savedProjects.length, 0);
  saveTimer();
  assert.equal(savedProjects.length, 1);
  assert.equal(savedProjects[0].html, '<main><h1>Ready</h1></main>');
});

test('Gemini sanitizer removes scripts, styles, classes, unsafe attributes, and active URLs', () => {
  const html = sanitizeSemanticHtml(
    '<main class="tw-flex" style="color:red" onclick="run()">'
    + '<h1 aria-label="Welcome">Hello</h1><a href="javascript:alert(1)">Unsafe</a>'
    + '<script>steal()</script><style>.x{color:red}</style><section data-x="y">Body</section></main>'
  );
  assert.match(html, /<main>/);
  assert.match(html, /aria-label="Welcome"/);
  assert.match(html, /<a>Unsafe<\/a>/);
  assert.match(html, /<section>Body<\/section>/);
  assert.doesNotMatch(html, /class=|style=|onclick|javascript:|<script|<style|steal\(\)/i);
});

test('Gemini client strips HTML markdown fences before sanitizing', async () => {
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(
        'data: {"candidates":[{"content":{"parts":[{"text":"```html\\n<main><h1>Welcome</h1></main>\\n```"}]}}]}\n\n'
      ));
      controller.close();
    }
  });
  const html = await generateSemanticHtml({
    prompt: 'Create a welcome page',
    apiKey: 'test-key',
    fetchImpl: async () => new Response(body, { status: 200 })
  });
  assert.equal(html, '<main><h1>Welcome</h1></main>');
  assert.doesNotMatch(html, /```/);
});

test('Gemini client buffers, sanitizes, and reports progress without exposing raw output', async () => {
  const responseChunks = [
    'data: {"candidates":[{"content":{"parts":[{"text":"<main class=\\"utility\\"><h1>Hello</h1>"}]}}]}\n\n',
    'data: {"candidates":[{"content":{"parts":[{"text":"<script>bad()</script></main>"}]}}]}\n\n'
  ];
  const body = new ReadableStream({
    start(controller) {
      responseChunks.forEach((chunk) => controller.enqueue(new TextEncoder().encode(chunk)));
      controller.close();
    }
  });
  const statuses = [];
  const html = await generateSemanticHtml({
    prompt: 'Create a welcome page',
    apiKey: 'test-key',
    fetchImpl: async (url, options) => {
      assert.match(url.toString(), /generativelanguage\.googleapis\.com/);
      assert.equal(new URL(url).searchParams.has('key'), false);
      assert.equal(options.headers['x-goog-api-key'], 'test-key');
      const request = JSON.parse(options.body);
      assert.match(request.systemInstruction.parts[0].text, /semantic, accessible HTML/);
      assert.match(request.systemInstruction.parts[0].text, /Do not generate CSS/);
      return new Response(body, { status: 200 });
    },
    onStatus: (message) => statuses.push(message)
  });
  assert.deepEqual(statuses, ['Generating Semantic HTML...', 'Sanitizing DOM...']);
  assert.equal(html, '<main><h1>Hello</h1></main>');
  assert.doesNotMatch(html, /utility|script|bad\(\)/);
});

test('AI route returns the sanitized JSON generation payload', async () => {
  const originalFetch = globalThis.fetch;
  const originalApiKey = process.env.GEMINI_API_KEY;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(
        'data: {"candidates":[{"content":{"parts":[{"text":"<main class=\\"utility\\"><h1>Ready</h1><script>bad()</script></main>"}]}}]}\n\n'
      ));
      controller.close();
    }
  });
  process.env.GEMINI_API_KEY = 'test-key';
  globalThis.fetch = (input, options) => {
    if (new URL(input).hostname === 'generativelanguage.googleapis.com') {
      return Promise.resolve(new Response(stream, { status: 200 }));
    }
    return originalFetch(input, options);
  };

  try {
    const response = await originalFetch(`${baseUrl}/api/ai/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: 'Create a welcome page' })
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /application\/json/);
    assert.deepEqual(await response.json(), {
      success: true,
      html: '<main><h1>Ready</h1></main>',
      css: '/* Theme tokens managed via Asset Library */',
      js: ''
    });
  } finally {
    globalThis.fetch = originalFetch;
    if (originalApiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalApiKey;
  }
});

test('AI route streams status and only sanitized HTML tokens', async () => {
  const originalFetch = globalThis.fetch;
  const originalApiKey = process.env.GEMINI_API_KEY;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(
        'data: {"candidates":[{"content":{"parts":[{"text":"<main class=\\"utility\\"><h1>Ready</h1><script>bad()</script></main>"}]}}]}\n\n'
      ));
      controller.close();
    }
  });
  process.env.GEMINI_API_KEY = 'test-key';
  globalThis.fetch = (input, options) => {
    if (new URL(input).hostname === 'generativelanguage.googleapis.com') {
      return Promise.resolve(new Response(stream, { status: 200 }));
    }
    return originalFetch(input, options);
  };

  try {
    const response = await originalFetch(`${baseUrl}/api/ai/generate`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'text/event-stream'
      },
      body: JSON.stringify({ prompt: 'Create a welcome page' })
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/event-stream/);
    const events = await response.text();
    assert.match(events, /Generating Semantic HTML\.\.\./);
    assert.match(events, /Sanitizing DOM\.\.\./);
    assert.match(events, /event: token\ndata: \{"token":"<main><h1>Ready<\/h1><\/main>"\}/);
    assert.doesNotMatch(events, /class=|<script|bad\(\)/);
    assert.match(events, /event: done/);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalApiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalApiKey;
  }
});

test('project creation saves the initial complete snapshot', async () => {
  const response = await fetch(`${baseUrl}/api/projects`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Test Project',
      description: 'API test',
      html: '<main><h1>Hello</h1></main>',
      css: 'main { color: red; }',
      js: 'console.log("ready");',
      themeTokens: { '--accent-glow': '#EE9B00' }
    })
  });
  assert.equal(response.status, 201);
  const project = await response.json();
  assert.match(project.id, /^[0-9a-f-]{36}$/i);
  assert.equal(project.latest_snapshot.version_number, 1);
  assert.equal(project.latest_snapshot.html_content, '<main><h1>Hello</h1></main>');
  assert.equal(project.latest_snapshot.css_content, 'main { color: red; }');
  assert.equal(project.latest_snapshot.js_content, 'console.log("ready");');
  assert.equal(project.latest_snapshot.theme_tokens_json, '{"--accent-glow":"#EE9B00"}');

  const fetched = await fetch(`${baseUrl}/api/projects/${project.id}`);
  assert.equal(fetched.status, 200);
  const savedProject = await fetched.json();
  assert.equal(savedProject.latest_snapshot.version_number, 1);
});

test('snapshot endpoint assigns sequential versions and rejects missing projects', async () => {
  const created = await fetch(`${baseUrl}/api/projects`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'History Project', html: '<main>v1</main>' })
  });
  const project = await created.json();

  const snapshotResponse = await fetch(`${baseUrl}/api/projects/${project.id}/snapshots`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ html: '<main>v2</main>', action_label: 'Edit' })
  });
  assert.equal(snapshotResponse.status, 201);
  assert.equal((await snapshotResponse.json()).version_number, 2);

  const missing = await fetch(
    `${baseUrl}/api/projects/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/snapshots`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ html: '<main>orphan</main>' })
    }
  );
  assert.equal(missing.status, 404);
  assert.equal(await db('PROJECT_HISTORY').where({ html_content: '<main>orphan</main>' }).count('* as count').first().then((row) => Number(row.count)), 0);
});

test('export sanitizer strips editor scaffolding and keeps local asset references', () => {
  const html = sanitizeExportHtml(
    '<html><head><style data-bp-overlay>wireframe</style><style data-bp-editor-style>editor</style></head>'
    + '<body data-bp-id="bp-node-1"><main data-bp-id="bp-node-2">Clean</main>'
    + '<div data-bp-overlay-layer><div data-bp-overlay-outline>overlay guide</div></div>'
    + '<script data-bp-click-router>internal</script><template><span data-bp-id="nested">Nested</span></template></body></html>'
  );
  assert.doesNotMatch(html, /data-bp-/);
  assert.doesNotMatch(html, /wireframe|editor|internal|overlay guide/);
  assert.match(html, /href="styles\.css"/);
  assert.match(html, /src="script\.js"/);
});

test('export endpoint returns a ZIP bundle', async () => {
  const response = await fetch(`${baseUrl}/api/export`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      html: '<html><body><main>Clean</main></body></html>',
      css: 'main { color: red; }',
      js: 'console.log("ready");'
    })
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /application\/zip/);
  const bytes = new Uint8Array(await response.arrayBuffer());
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);
  const files = unzipSync(bytes);
  const html = strFromU8(files['index.html']);
  assert.doesNotMatch(html, /data-bp-/);
  assert.match(html, /href="styles\.css"/);
  assert.equal(strFromU8(files['styles.css']), 'main { color: red; }');
  assert.equal(strFromU8(files['script.js']), 'console.log("ready");');
});
