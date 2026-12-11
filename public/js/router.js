(() => {
  const starterHtml = '<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>New BlueprintAI Project</title>\n</head>\n<body>\n  <main>\n    <h1>Your next idea starts here</h1>\n    <p>Shape the structure, then make it yours.</p>\n  </main>\n</body>\n</html>';
  const files = {
    'index.html': starterHtml,
    'styles.css': '',
    'script.js': ''
  };
  const languages = {
    'index.html': 'html',
    'styles.css': 'css',
    'script.js': 'javascript'
  };
  const templatesByTitle = new Map();
  const monacoEditors = new Map();
  const fallbackEditors = new Map();
  const previewFrames = [];
  let activeScreen = 1;
  let activeFile = 'index.html';
  let blueprintEnabled = false;
  let assetRailOpen = true;
  let fileRailCollapsed = false;
  let projectId = null;
  let backendProjectId = null;
  let backendSyncAvailable = false;
  let backendSyncWarningShown = false;
  const backendSaveTimers = new Map();
  let isCreatingProject = false;
  let monacoLoaderPromise;
  let syncBridge;
  let generation;
  let inspector;
  let assetManager;
  let selectedElement;

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const status = $('#app-status');
  const statusMessage = $('#app-status-message');

  function setStatus(message, tone = 'info') {
    statusMessage.textContent = message;
    status.hidden = !message;
    status.dataset.tone = tone;
  }

  function updateAssetRail() {
    const isOpen = activeScreen === 2 && assetRailOpen;
    $('#asset-rail').hidden = !isOpen;
    $('#asset-toggle').setAttribute('aria-pressed', String(isOpen));
    $('#asset-toggle').setAttribute('aria-expanded', String(isOpen));
  }

  function updateFileRail() {
    const rail = $('#file-rail');
    $('#live-workspace-grid')?.classList.toggle('file-rail-collapsed', fileRailCollapsed);
    const toggle = $('#file-rail-toggle');
    rail?.classList.toggle('is-collapsed', fileRailCollapsed);
    if (!toggle) return;
    toggle.replaceChildren(window.BlueprintUiIcons.createElement(
      fileRailCollapsed ? 'chevron-right' : 'chevron-left'
    ));
    toggle.setAttribute('aria-expanded', String(!fileRailCollapsed));
    toggle.setAttribute('aria-label', fileRailCollapsed ? 'Expand files panel' : 'Collapse files panel');
    toggle.title = fileRailCollapsed ? 'Expand files panel' : 'Collapse files panel';
  }

  function setScreen(screenNumber) {
    const nextScreen = Number(screenNumber);
    if (![1, 2, 3, 4].includes(nextScreen)) return;

    const previousScreen = activeScreen;
    if (nextScreen === 1 && previousScreen !== 1) generation?.stop();
    activeScreen = nextScreen;
    const isLanding = nextScreen === 1;
    $('#landing-screen').hidden = !isLanding;
    $('#global-header').hidden = isLanding;
    $('#workspace').hidden = isLanding;
    $$('[data-screen]', $('#workspace')).forEach((screen) => {
      screen.hidden = Number(screen.dataset.screen) !== nextScreen;
    });
    document.body.dataset.screen = String(nextScreen);
    updateAssetRail();
    if (previousScreen !== nextScreen
      && [2, 4].includes(previousScreen)
      && [2, 4].includes(nextScreen)) {
      inspector?.hide();
      assetManager?.clearPreview();
      assetManager?.setSelected(null);
      selectedElement = null;
    }
    $$('[data-action="screen"]').forEach((button) => {
      button.setAttribute('aria-pressed', String(Number(button.dataset.screen) === nextScreen));
    });
    if (![2, 4].includes(nextScreen)) {
      inspector?.hide();
      assetManager?.clearPreview();
    }

    if (nextScreen === 2 || nextScreen === 4) {
      refreshPreview();
    } else {
      requestAnimationFrame(() => resizeEditors());
    }
  }

  function updateBlueprintButtons() {
    $('#blueprint-toggle').setAttribute('aria-pressed', String(blueprintEnabled));
    syncBridge?.setOverlay(blueprintEnabled);
  }

  function refreshPreview() {
    syncBridge?.render();
  }

  function updateModels(fileName, value, schedulePreview = true) {
    files[fileName] = value;
    monacoEditors.forEach((editor) => {
      const model = editor.getModel();
      if (model && model.uri.path.endsWith(`/${fileName}`) && model.getValue() !== value) {
        model.setValue(value);
      }
    });
    fallbackEditors.forEach((textarea) => {
      if (textarea.value !== value) textarea.value = value;
    });
    if (schedulePreview) syncBridge?.scheduleRender();
    if (projectId) queueProjectSave(`Edited ${fileName}`);
  }

  function setActiveFile(fileName) {
    if (!Object.hasOwn(files, fileName)) return;
    activeFile = fileName;
    $$('[data-file]').forEach((button) => {
      const selected = button.dataset.file === fileName;
      button.classList.toggle('is-active', selected);
      if (button.classList.contains('editor-tab')) {
        button.setAttribute('aria-selected', String(selected));
      }
    });

    monacoEditors.forEach((editor) => {
      const uri = monaco.Uri.parse(`file:///blueprint/${fileName}`);
      let model = monaco.editor.getModel(uri);
      if (!model) model = monaco.editor.createModel(files[fileName], languages[fileName], uri);
      editor.setModel(model);
    });
    fallbackEditors.forEach((textarea) => {
      textarea.value = files[fileName];
      textarea.hidden = false;
    });
    $$('[data-file].file-item').forEach((button) => {
      button.classList.toggle('is-active', button.dataset.file === fileName);
    });
    resizeEditors();
  }

  function configureMonacoEditor(hostId, fallbackId, storageKey) {
    const host = $(`#${hostId}`);
    const fallback = $(`#${fallbackId}`);
    if (!host || !fallback) return;

    host.hidden = true;
    fallback.hidden = false;
    fallback.value = files[activeFile];
    fallbackEditors.set(storageKey, fallback);

    loadMonacoLoader().then((available) => {
      if (!available) return;
      const monacoBase = 'https://cdn.jsdelivr.net/npm/monaco-editor@0.52.2/min/';
      window.require.config({ paths: { vs: `${monacoBase}vs` } });
      window.require(['vs/editor/editor.main'], () => {
        const uri = monaco.Uri.parse(`file:///blueprint/${activeFile}`);
        let model = monaco.editor.getModel(uri);
        if (!model) model = monaco.editor.createModel(files[activeFile], languages[activeFile], uri);
        const editor = monaco.editor.create(host, {
          model,
          automaticLayout: true,
          minimap: { enabled: false },
          fontFamily: '"Fira Code", "Cascadia Code", Consolas, monospace',
          fontSize: 13,
          lineNumbers: 'on',
          scrollBeyondLastLine: false,
          roundedSelection: true,
          theme: 'vs-dark'
        });
        host.hidden = false;
        monacoEditors.set(storageKey, editor);
        editor.onDidChangeModelContent(() => {
          const currentModel = editor.getModel();
          if (currentModel) updateModels(activeFile, currentModel.getValue(), false);
        });
        syncBridge?.watchEditor(editor);
        fallback.hidden = true;
        resizeEditors();
      }, () => {
        host.hidden = true;
        fallback.hidden = false;
      });
    });
  }

  function loadMonacoLoader() {
    if (window.require?.config) return Promise.resolve(true);
    if (monacoLoaderPromise) return monacoLoaderPromise;
    monacoLoaderPromise = new Promise((resolve) => {
      const script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/monaco-editor@0.52.2/min/vs/loader.js';
      script.async = true;
      script.onload = () => resolve(Boolean(window.require?.config));
      script.onerror = () => resolve(false);
      document.head.append(script);
    });
    return monacoLoaderPromise;
  }

  function resizeEditors() {
    monacoEditors.forEach((editor) => editor.layout());
  }

  function getLocalProjectSnapshot() {
    if (!projectId) return null;
    return {
      id: projectId,
      name: $('#project-title').textContent.trim() || 'Untitled project',
      html: files['index.html'],
      css: files['styles.css'],
      js: files['script.js'],
      themeTokens: assetManager?.readManagedValues() || {}
    };
  }

  function queueProjectSave(actionLabel) {
    const project = getLocalProjectSnapshot();
    if (!project) return;
    generation?.scheduleSave(project);
    queueBackendSnapshot(actionLabel);
  }

  function queueBackendSnapshot(actionLabel) {
    if (!backendProjectId || !backendSyncAvailable) return;
    const targetProjectId = backendProjectId;
    const project = getLocalProjectSnapshot();
    window.clearTimeout(backendSaveTimers.get(targetProjectId));
    const timer = window.setTimeout(() => {
      backendSaveTimers.delete(targetProjectId);
      saveProjectSnapshot(actionLabel, targetProjectId, project).catch(() => {
        if (backendProjectId !== targetProjectId) return;
        backendSyncAvailable = false;
        if (backendSyncWarningShown) return;
        backendSyncWarningShown = true;
        setStatus('Changes are saved in this browser; server sync is unavailable.', 'error');
      });
    }, 500);
    backendSaveTimers.set(targetProjectId, timer);
  }

  function readThemeTokens(project) {
    if (project.themeTokens && typeof project.themeTokens === 'object') return project.themeTokens;
    const serialized = project.latest_snapshot?.theme_tokens_json;
    if (typeof serialized !== 'string') return {};
    try {
      return JSON.parse(serialized);
    } catch {
      return {};
    }
  }

  function openProject(project, backendAvailable = false) {
    if (projectId) generation?.saveNow(getLocalProjectSnapshot());
    const snapshot = project.latest_snapshot || {};
    projectId = project.id;
    backendProjectId = backendAvailable || /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(project.id)
      ? project.id
      : null;
    backendSyncAvailable = Boolean(backendProjectId);
    backendSyncWarningShown = false;
    files['index.html'] = project.html ?? snapshot.html_content ?? starterHtml;
    files['styles.css'] = project.css ?? snapshot.css_content ?? '';
    files['script.js'] = project.js ?? snapshot.js_content ?? '';
    $('#project-title').textContent = project.name || 'Untitled project';
    window.BlueprintStorage?.setActiveProjectId(projectId);
    assetManager?.applyManagedValues(readThemeTokens(project));
    setActiveFile('index.html');
    setScreen(2);
  }

  function createLocalProject(payload) {
    const id = `local-${window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
    return {
      id,
      name: payload.name,
      html: payload.html,
      css: payload.css,
      js: payload.js,
      themeTokens: payload.themeTokens
    };
  }

  function relativeTimestamp(value) {
    const timestamp = Date.parse(value);
    if (!Number.isFinite(timestamp)) return 'Recently';
    const seconds = Math.round((timestamp - Date.now()) / 1000);
    const units = [
      ['year', 31_536_000],
      ['month', 2_592_000],
      ['day', 86_400],
      ['hour', 3_600],
      ['minute', 60]
    ];
    const [unit, length] = units.find(([, size]) => Math.abs(seconds) >= size) || ['second', 1];
    return new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
      .format(Math.round(seconds / length), unit);
  }

  function renderRecentProjects() {
    const section = $('#recent-projects-section');
    const list = $('#recent-project-list');
    if (!section || !list) return;
    const recentProjects = window.BlueprintStorage?.getRecentProjects() || [];
    section.hidden = recentProjects.length === 0;
    list.replaceChildren(...recentProjects.map((project) => {
      const card = document.createElement('article');
      card.className = 'recent-project-card';

      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'recent-project-open';
      open.dataset.openProject = project.id;
      open.setAttribute('aria-label', `Open project ${project.name}`);
      open.title = `Open ${project.name}`;
      const name = document.createElement('span');
      name.className = 'recent-project-name';
      name.textContent = project.name;
      const updated = document.createElement('time');
      updated.className = 'recent-project-time';
      updated.dateTime = project.updatedAt;
      updated.textContent = relativeTimestamp(project.updatedAt);
      const openLabel = document.createElement('span');
      openLabel.className = 'recent-project-open-label';
      openLabel.textContent = 'Open';
      open.append(name, updated, openLabel);

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'recent-project-delete';
      remove.dataset.deleteProject = project.id;
      remove.setAttribute('aria-label', `Remove ${project.name} from recent projects`);
      remove.title = `Remove ${project.name}`;
      remove.append(window.BlueprintUiIcons.createElement('trash'));
      card.append(open, remove);
      return card;
    }));
  }

  function makeStarterProject(name, description, templateId = null) {
    if (isCreatingProject) return;
    isCreatingProject = true;
    const submitButton = $('.submit-button');
    submitButton.disabled = true;
    setStatus('Preparing your workspace…');

    const payload = {
      name: name.trim().slice(0, 120) || 'Untitled project',
      description,
      html: starterHtml,
      css: '',
      js: '',
      themeTokens: {}
    };
    if (templateId !== null) payload.active_template_id = templateId;

    fetch('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Could not create project.');
        return { project: result, backendAvailable: true };
      })
      .catch(() => ({ project: createLocalProject(payload), backendAvailable: false }))
      .then(({ project, backendAvailable }) => {
        openProject(project, backendAvailable);
        const stored = window.BlueprintStorage?.saveProjectToLocal(getLocalProjectSnapshot());
        if (stored) renderRecentProjects();
        else setStatus('Browser storage is unavailable; this project is not saved locally.', 'error');
        if (!backendAvailable) {
          setStatus('Project saved locally; server features are currently unavailable.', 'info');
        }
        return generation.generate(description)
          .then((html) => {
            if (typeof html === 'string') setStatus('');
          })
          .catch((error) => setStatus(error.message, 'error'));
      })
      .catch((error) => {
        setStatus(error.message || 'Could not open this project.', 'error');
      })
      .finally(() => {
        isCreatingProject = false;
        submitButton.disabled = false;
      });
  }

  function loadTemplates() {
    fetch('/api/templates')
      .then((response) => {
        if (!response.ok) throw new Error('Template service is unavailable.');
        return response.json();
      })
      .then((templates) => {
        if (!Array.isArray(templates) || templates.length === 0) return;
        templates.forEach((template) => templatesByTitle.set(template.title, template));
        const list = $('#template-list');
        list.replaceChildren(...templates.map((template) => {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'template-chip';
          button.dataset.templateName = template.title;
          button.dataset.templateId = String(template.id);
          button.textContent = template.title;
          return button;
        }));
      })
      .catch(() => {
        setStatus('Starter templates are shown from a local fallback while the API is unavailable.', 'error');
      });
  }

  function downloadExport() {
    const body = {
      html: files['index.html'],
      css: files['styles.css'],
      js: files['script.js']
    };
    if (backendProjectId) body.project_id = backendProjectId;
    fetch('/api/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
      .then(async (response) => {
        if (!response.ok) {
          const result = await response.json();
          throw new Error(result.error || 'Export failed.');
        }
        return response.blob();
      })
      .then((blob) => {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'blueprintai-export.zip';
        link.click();
        URL.revokeObjectURL(url);
      })
      .catch((error) => setStatus(error.message, 'error'));
  }

  function saveProjectSnapshot(actionLabel, targetProjectId = backendProjectId, project = getLocalProjectSnapshot()) {
    if (!targetProjectId || !project) return Promise.resolve();
    return fetch(`/api/projects/${encodeURIComponent(targetProjectId)}/snapshots`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action_label: actionLabel,
        html_content: project.html,
        css_content: project.css,
        js_content: project.js,
        theme_tokens_json: project.themeTokens || {}
      })
    })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Could not save project snapshot.');
    });
  }

  function init() {
    previewFrames.push($('#preview-frame'), $('#split-preview-frame'));
    inspector = window.BlueprintInspector.create({
      onSelectParent: (id, frame) => syncBridge.selectElement(id, frame),
      onStylePreview: (element, css) => {
        const visibleFrame = previewFrames.find((frame) => frame.getClientRects().length);
        syncBridge.previewStyle(element.id, css, visibleFrame || element.frame);
      },
      onClearPreview: () => syncBridge.clearPreview(),
      onTextCommit: (element, text) => {
        const committed = syncBridge.replaceTextContentInSource(element.id, text, element.frame);
        if (committed) queueProjectSave('Edited element text');
        return committed;
      },
      onStatus: (message) => setStatus(message, 'error'),
      onRefactor: (action, element) => {
        const selectedSource = syncBridge.getElementSource(element.id, element.frame)?.slice(0, 4000);
        if (!selectedSource) {
          setStatus('Could not read the selected element source.', 'error');
          return;
        }
        const prompt = action === 'auto-layout'
          ? `Refactor this selected <${element.tagName}> element into a clearer accessible semantic layout. Return a replacement for this element only and preserve its meaning:\n${selectedSource}`
          : `Add one useful semantic section as a child of this <${element.tagName}> element. Return only the new child markup:\n${selectedSource}`;
        generation.generate(prompt)
          .then((html) => {
            if (typeof html !== 'string') return;
            const applied = action === 'auto-layout'
              ? syncBridge.replaceElementSource(element.id, html, element.frame)
              : syncBridge.appendMarkupToSource(element.id, html, element.frame);
            if (!applied) {
              setStatus('The generated layout could not be applied to this element.', 'error');
              return;
            }
            inspector.hide();
            assetManager.setSelected(null);
            queueProjectSave(action === 'auto-layout' ? 'Auto-layout refactor' : 'Added section');
          })
          .catch((error) => setStatus(error.message, 'error'));
      }
    });
    generation = window.BlueprintApp.create({
      onStatus: setStatus,
      getProjectSnapshot: getLocalProjectSnapshot,
      onComplete: (html) => updateModels('index.html', html),
      onSaved: renderRecentProjects,
      onSaveError: () => setStatus('Browser storage is full or unavailable; recent changes could not be saved.', 'error'),
      onGenerating: (active) => {
        $('#generation-stop').hidden = !active;
        $('#generation-stop').disabled = !active;
      }
    });
    syncBridge = window.BlueprintBridge.create({
      frames: previewFrames,
      getHtml: () => files['index.html'],
      getCss: () => files['styles.css'],
      getScript: () => files['script.js'],
      getEditor: () => [...monacoEditors.values()].find((editor) => editor.getDomNode()?.getClientRects().length),
      getFallbackEditor: () => [...fallbackEditors.values()].find((editor) => editor.getClientRects().length),
      onSourceChange: (source) => updateModels('index.html', source, false),
      shouldSyncSource: () => activeScreen === 4,
      onElementSelected: (detail) => {
        selectedElement = detail;
        assetManager?.setSelected(detail);
        if (activeScreen === 4) setActiveFile('index.html');
        inspector.show(detail);
      }
    });
    assetManager = window.BlueprintAssets.create({
      bridge: syncBridge,
      getCss: () => files['styles.css'],
      setCss: (css) => updateModels('styles.css', css, false),
      getProjectSnapshot: getLocalProjectSnapshot,
      scheduleSave: (project) => generation.scheduleSave(project),
      onStatus: (message) => setStatus(message, 'error'),
      onCommit: (label) => {
        syncBridge.scheduleRender();
        queueBackendSnapshot(label);
      },
      onInsertIcon: (name, markup, element) => syncBridge.insertMarkupIntoSource(element.id, markup, element.frame)
    });
    configureMonacoEditor('monaco-editor', 'code-fallback', 'code');
    configureMonacoEditor('split-monaco-editor', 'split-code-fallback', 'split');
    setActiveFile(activeFile);
    loadTemplates();

    $('#prompt-form').addEventListener('submit', (event) => {
      event.preventDefault();
      const prompt = $('#prompt-input').value.trim();
      if (!prompt) return;
      makeStarterProject(prompt, prompt);
    });

    document.addEventListener('click', (event) => {
      const actionButton = event.target.closest('[data-action]');
      if (actionButton) {
        const action = actionButton.dataset.action;
        if (action === 'home') setScreen(1);
        if (action === 'screen') setScreen(actionButton.dataset.screen);
        if (action === 'viewport') {
          $$('.preview-stage').forEach((stage) => stage.style.setProperty('--preview-width', actionButton.dataset.width));
          $$('[data-action="viewport"]').forEach((button) => {
            button.setAttribute('aria-pressed', String(button === actionButton));
          });
        }
        if (action === 'blueprint') {
          blueprintEnabled = !blueprintEnabled;
          updateBlueprintButtons();
        }
        if (action === 'assets') {
          assetRailOpen = !assetRailOpen;
          updateAssetRail();
        }
        if (action === 'file-rail') {
          fileRailCollapsed = !fileRailCollapsed;
          updateFileRail();
        }
        if (action === 'export') downloadExport();
      }

      const fileButton = event.target.closest('[data-file]');
      if (fileButton) setActiveFile(fileButton.dataset.file);

      const templateButton = event.target.closest('.template-chip');
      if (templateButton) {
        const template = templatesByTitle.get(templateButton.dataset.templateName);
        const templateId = templateButton.dataset.templateId
          ? Number(templateButton.dataset.templateId)
          : template?.id ?? null;
        const prompt = template?.prompt_text || templateButton.dataset.templateName;
        makeStarterProject(templateButton.dataset.templateName, prompt, templateId);
      }

      const recentDelete = event.target.closest('[data-delete-project]');
      if (recentDelete) {
        event.preventDefault();
        const id = recentDelete.dataset.deleteProject;
        if (!window.BlueprintStorage?.deleteProjectFromLocal(id)) {
          setStatus('Could not remove this project from browser storage.', 'error');
          return;
        }
        if (projectId === id) {
          projectId = null;
          backendProjectId = null;
          window.BlueprintStorage.setActiveProjectId(null);
        }
        renderRecentProjects();
        return;
      }

      const recentOpen = event.target.closest('[data-open-project]');
      if (recentOpen) {
        const project = window.BlueprintStorage?.getProjectFromLocal(recentOpen.dataset.openProject);
        if (project) openProject(project);
        else {
          setStatus('This recent project is no longer available in browser storage.', 'error');
          renderRecentProjects();
        }
      }
    });

    document.addEventListener('input', (event) => {
      if (event.target.matches('.code-fallback')) updateModels(activeFile, event.target.value);
    });

    window.addEventListener('resize', resizeEditors);
    updateFileRail();
    renderRecentProjects();
    setScreen(1);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
