(() => {
  const VOID_ELEMENTS = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link',
    'meta', 'param', 'source', 'track', 'wbr'
  ]);
  const RAW_TEXT_ELEMENTS = new Set(['script', 'style', 'textarea', 'title']);
  const EDITABLE_TEXT_ELEMENTS = new Set([
    'a', 'blockquote', 'button', 'dd', 'div', 'dt', 'figcaption', 'h1', 'h2',
    'h3', 'h4', 'h5', 'h6', 'label', 'legend', 'li', 'p', 'section', 'small',
    'span', 'strong', 'summary', 'td', 'th'
  ]);
  const BLOCK_ELEMENTS = new Set([
    'address', 'article', 'aside', 'blockquote', 'div', 'dl', 'fieldset',
    'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header',
    'hr', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul'
  ]);
  const AUTO_CLOSE = {
    dd: new Set(['dd', 'dt']),
    dt: new Set(['dd', 'dt']),
    li: new Set(['li']),
    option: new Set(['option', 'optgroup']),
    p: BLOCK_ELEMENTS,
    td: new Set(['td', 'th']),
    th: new Set(['td', 'th']),
    tr: new Set(['tr']),
    thead: new Set(['tbody', 'tfoot', 'thead']),
    tbody: new Set(['tbody', 'tfoot', 'thead']),
    tfoot: new Set(['tbody', 'tfoot', 'thead'])
  };
  const DEBOUNCE_MS = 200;

  function scanTag(source, start) {
    if (source[start] !== '<') return null;
    let cursor = start + 1;
    let closing = false;
    if (source[cursor] === '/') {
      closing = true;
      cursor += 1;
    }
    if (!/[a-z]/i.test(source[cursor] || '')) return null;

    const nameStart = cursor;
    while (/[a-z0-9:-]/i.test(source[cursor] || '')) cursor += 1;
    const name = source.slice(nameStart, cursor).toLowerCase();
    let quote = '';
    let end = cursor;
    for (; end < source.length; end += 1) {
      const character = source[end];
      if (quote) {
        if (character === quote) quote = '';
      } else if (character === '"' || character === "'") {
        quote = character;
      } else if (character === '>') {
        break;
      }
    }
    if (end >= source.length) return null;

    let previous = end - 1;
    while (previous > cursor && /\s/.test(source[previous])) previous -= 1;
    const selfClosing = !closing && source[previous] === '/';
    return {
      name,
      closing,
      selfClosing,
      start,
      end: end + 1,
      insertAt: selfClosing ? previous : end
    };
  }

  function scanSourceTags(source) {
    const tokens = [];
    let cursor = 0;
    const lowerSource = source.toLowerCase();
    while (cursor < source.length) {
      const start = source.indexOf('<', cursor);
      if (start < 0) break;
      if (source.startsWith('<!--', start)) {
        const commentEnd = source.indexOf('-->', start + 4);
        cursor = commentEnd < 0 ? source.length : commentEnd + 3;
        continue;
      }
      if (source.startsWith('<!', start) || source.startsWith('<?', start)) {
        const declarationEnd = source.indexOf('>', start + 2);
        cursor = declarationEnd < 0 ? source.length : declarationEnd + 1;
        continue;
      }

      const token = scanTag(source, start);
      if (!token) {
        cursor = start + 1;
        continue;
      }
      tokens.push(token);
      cursor = token.end;
      if (!token.closing && RAW_TEXT_ELEMENTS.has(token.name)) {
        const closeStart = lowerSource.indexOf(`</${token.name}`, cursor);
        cursor = closeStart < 0 ? source.length : closeStart;
      }
    }
    return tokens;
  }

  function collectElements(root, buckets) {
    for (const element of Array.from(root.children || [])) {
      const tagName = element.localName?.toLowerCase();
      if (tagName) {
        if (!buckets.has(tagName)) buckets.set(tagName, []);
        buckets.get(tagName).push(element);
      }
      collectElements(element.localName === 'template' ? element.content : element, buckets);
    }
  }

  function scanAttributes(source, token) {
    const attributes = [];
    let cursor = token.start + 1;
    while (/[a-z0-9:-]/i.test(source[cursor] || '')) cursor += 1;

    while (cursor < token.insertAt) {
      while (cursor < token.insertAt && /\s/.test(source[cursor])) cursor += 1;
      if (cursor >= token.insertAt || source[cursor] === '/') break;
      const start = cursor;
      while (cursor < token.insertAt && !/[\s=]/.test(source[cursor])) cursor += 1;
      if (cursor === start) {
        cursor += 1;
        continue;
      }
      const name = source.slice(start, cursor).toLowerCase();
      while (cursor < token.insertAt && /\s/.test(source[cursor])) cursor += 1;
      let valueStart = null;
      let valueEnd = null;
      let quote = '';
      if (source[cursor] === '=') {
        cursor += 1;
        while (cursor < token.insertAt && /\s/.test(source[cursor])) cursor += 1;
        quote = source[cursor] === '"' || source[cursor] === "'" ? source[cursor++] : '';
        valueStart = cursor;
        while (cursor < token.insertAt) {
          if (quote ? source[cursor] === quote : /\s/.test(source[cursor])) {
            valueEnd = cursor;
            if (quote) cursor += 1;
            break;
          }
          cursor += 1;
        }
        if (valueEnd === null) valueEnd = cursor;
      }
      attributes.push({ name, start, end: cursor, valueStart, valueEnd, quote });
    }
    return attributes;
  }

  function buildElementRanges(tokens, sourceLength) {
    const stack = [];
    for (const token of tokens) {
      if (token.closing) {
        let match = stack.length - 1;
        while (match >= 0 && stack[match].name !== token.name) match -= 1;
        if (match >= 0) {
          for (let index = stack.length - 1; index > match; index -= 1) {
            stack[index].rangeEnd = token.start;
            stack[index].closeStart = token.start;
          }
          stack[match].rangeEnd = token.end;
          stack[match].closeStart = token.start;
          stack.length = match;
        }
        continue;
      }

      let impliedClose = stack.length - 1;
      while (impliedClose >= 0
        && !AUTO_CLOSE[stack[impliedClose].name]?.has(token.name)) impliedClose -= 1;
      if (impliedClose >= 0) {
        for (let index = stack.length - 1; index >= impliedClose; index -= 1) {
          stack[index].rangeEnd = token.start;
          stack[index].closeStart = token.start;
        }
        stack.length = impliedClose;
      }

      token.rangeEnd = token.end;
      token.closeStart = VOID_ELEMENTS.has(token.name) || token.selfClosing ? null : sourceLength;
      if (!token.selfClosing && !VOID_ELEMENTS.has(token.name)) stack.push(token);
    }
    stack.forEach((token) => {
      token.rangeEnd = sourceLength;
    });
  }

  function injectPreviewIds(source, nonce) {
    const parsedDocument = new DOMParser().parseFromString(source, 'text/html');
    const elementsByTag = new Map();
    collectElements(parsedDocument, elementsByTag);
    const indexesByTag = new Map();
    const tokens = scanSourceTags(source);
    buildElementRanges(tokens, source.length);
    const offsetsById = new Map();
    const edits = [];
    let nodeIndex = 0;

    for (const token of tokens) {
      if (token.closing) continue;
      const elements = elementsByTag.get(token.name) || [];
      const elementIndex = indexesByTag.get(token.name) || 0;
      indexesByTag.set(token.name, elementIndex + 1);
      const element = elements[elementIndex];
      if (!element) continue;

      const id = `bp-node-${nonce}-${nodeIndex}`;
      nodeIndex += 1;
      element.setAttribute('data-bp-id', id);
      offsetsById.set(id, {
        start: token.start,
        startTagEnd: token.end,
        end: token.rangeEnd,
        closeStart: token.closeStart,
        tagName: token.name
      });
      edits.push({ start: token.insertAt, end: token.insertAt, value: ` data-bp-id="${id}"` });
      scanAttributes(source, token).filter((attribute) => attribute.name === 'data-bp-id').forEach((attribute) => {
        edits.push({ start: attribute.start, end: attribute.end, value: '' });
      });
    }

    let previewHtml = source;
    edits.sort((left, right) => right.start - left.start || right.end - left.end);
    for (const edit of edits) {
      previewHtml = `${previewHtml.slice(0, edit.start)}${edit.value}${previewHtml.slice(edit.end)}`;
    }
    return { html: previewHtml, offsetsById };
  }

  function lineAtOffset(source, offset) {
    let lineNumber = 1;
    for (let index = 0; index < offset; index += 1) {
      if (source.charCodeAt(index) === 10) lineNumber += 1;
    }
    return lineNumber;
  }

  function create(options) {
    const frames = Array.from(options.frames || []);
    const getHtml = options.getHtml;
    const getCss = options.getCss || (() => '');
    const getScript = options.getScript || (() => '');
    const getEditor = options.getEditor || (() => null);
    const getFallbackEditor = options.getFallbackEditor || (() => null);
    const onElementSelected = options.onElementSelected || (() => {});
    const onSourceChange = options.onSourceChange || (() => {});
    const shouldSyncSource = options.shouldSyncSource || (() => true);
    const nonce = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const decorations = new Map();
    const readyFrames = new WeakSet();
    const pendingSelections = new Map();
    let offsetsById = new Map();
    let htmlSource = '';
    let overlayEnabled = false;
    let debounceTimer;

    function handleFrameMessage(event) {
      const frame = frames.find((candidate) => candidate.contentWindow === event.source);
      if (!frame || !event.data || typeof event.data !== 'object') return;

      if (event.data.type === 'blueprint:canvas-ready') {
        readyFrames.add(frame);
        frame.contentWindow.postMessage({ type: 'blueprint:toggle-overlay', enabled: overlayEnabled }, '*');
        const pendingId = pendingSelections.get(frame);
        if (pendingId) {
          pendingSelections.delete(frame);
          frame.contentWindow.postMessage({ type: 'blueprint:select-element', id: pendingId }, '*');
        }
        return;
      }
      if (!readyFrames.has(frame)) return;
      if (!['blueprint:element-click', 'blueprint:element-selected'].includes(event.data.type)
        || typeof event.data.id !== 'string') return;
      const range = offsetsById.get(event.data.id);
      if (!range) return;

      const lineNumber = lineAtOffset(htmlSource, range.start);
      onElementSelected({
        id: event.data.id,
        eventType: event.data.type,
        ...range,
        lineNumber,
        frame,
        rect: event.data.rect,
        parents: Array.isArray(event.data.parents) ? event.data.parents : [],
        textContent: typeof event.data.textContent === 'string' ? event.data.textContent : '',
        canEditText: event.data.canEditText === true
      });
      if (shouldSyncSource()) {
        requestAnimationFrame(() => highlightSourceRange(range.start, range.end, lineNumber));
      }
    }

    function handleFrameLoad(event) {
      const frame = event.currentTarget;
      frame.contentWindow?.postMessage({ type: 'blueprint:toggle-overlay', enabled: overlayEnabled }, '*');
    }

    function highlightSourceRange(start, end, lineNumber) {
      const editor = getEditor();
      const model = editor?.getModel?.();
      if (editor && model && window.monaco?.Range) {
        const line = model.getPositionAt(start).lineNumber;
        const range = new window.monaco.Range(line, 1, line, model.getLineMaxColumn(line));
        const oldDecorations = decorations.get(editor) || [];
        decorations.set(editor, editor.deltaDecorations(oldDecorations, [{
          range,
          options: { isWholeLine: true, className: 'bp-sync-line-highlight' }
        }]));
        editor.setPosition({ lineNumber: line, column: 1 });
        editor.revealLineInCenter(line);
        editor.focus();
        return;
      }

      const textarea = getFallbackEditor();
      if (!textarea) return;
      const source = getHtml();
      const lineStart = source.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
      const nextLineBreak = source.indexOf('\n', start);
      const lineEnd = nextLineBreak < 0 ? source.length : nextLineBreak;
      textarea.focus();
      textarea.setSelectionRange(lineStart, lineEnd);
      const computedLineHeight = Number.parseFloat(getComputedStyle(textarea).lineHeight);
      const lineHeight = Number.isFinite(computedLineHeight) ? computedLineHeight : 20;
      textarea.scrollTop = Math.max(0, (lineNumber - 1) * lineHeight);
      textarea.dataset.selectedSourceRange = `${start}:${end}`;
    }

    function updateSource(nextHtml) {
      frames.forEach((frame) => readyFrames.delete(frame));
      htmlSource = nextHtml;
      offsetsById = injectPreviewIds(htmlSource, nonce).offsetsById;
      onSourceChange(htmlSource);
      scheduleRender();
    }

    function render() {
      htmlSource = getHtml();
      if (typeof htmlSource !== 'string') throw new TypeError('The canvas HTML source must be a string.');
      const instrumented = injectPreviewIds(htmlSource, nonce);
      offsetsById = instrumented.offsetsById;

      const css = String(getCss() || '').replace(/<\/style/gi, '<\\/style');
      const script = String(getScript() || '').replace(/<\/script/gi, '<\\/script');
      const stylesheetTag = css ? `<style>${css}</style>` : '';
      const scriptTag = script ? `<script>${script}<\/script>` : '';
      const canvasScript = `<script src="${new URL('/js/canvas-script.js', window.location.href).href}"><\/script>`;
      const source = `${instrumented.html}${stylesheetTag}${scriptTag}${canvasScript}`;
      frames.forEach((frame) => {
        readyFrames.delete(frame);
        frame.srcdoc = source;
      });
    }

    function scheduleRender() {
      window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(render, DEBOUNCE_MS);
    }

    function setOverlay(enabled) {
      overlayEnabled = Boolean(enabled);
      frames.forEach((frame) => {
        frame.contentWindow?.postMessage({ type: 'blueprint:toggle-overlay', enabled: overlayEnabled }, '*');
      });
    }

    function selectElement(id, frame = frames[0]) {
      if (!offsetsById.has(id) || !frames.includes(frame)) return false;
      if (readyFrames.has(frame)) {
        frame.contentWindow?.postMessage({ type: 'blueprint:select-element', id }, '*');
      } else {
        pendingSelections.set(frame, id);
      }
      return true;
    }

    function previewStyle(id, css, frame, className) {
      if ((id !== null && !offsetsById.has(id)) || typeof css !== 'string') return false;
      const visibleFrames = frames.filter((candidate) => (
        readyFrames.has(candidate) && candidate.getClientRects().length
      ));
      const targets = frame && frames.includes(frame)
        ? readyFrames.has(frame) ? [frame] : []
        : visibleFrames;
      if (!targets.length) return false;
      targets.forEach((target) => {
        target.contentWindow?.postMessage({ type: 'blueprint:asset-preview', id, css, className }, '*');
      });
      return true;
    }

    function clearPreview() {
      frames.forEach((frame) => {
        frame.contentWindow?.postMessage({ type: 'blueprint:clear-preview' }, '*');
      });
    }

    function addClassToSource(id, className, frame) {
      const range = offsetsById.get(id);
      if (!range || !readyFrames.has(frame) || !/^[a-z][a-z0-9-]*$/.test(className)) return false;
      const startTag = htmlSource.slice(range.start, range.startTagEnd);
      const token = scanSourceTags(startTag).find((candidate) => !candidate.closing);
      if (!token) return false;
      const classAttribute = scanAttributes(startTag, token).find((attribute) => attribute.name === 'class');
      let nextHtml;

      if (!classAttribute) {
        nextHtml = `${htmlSource.slice(0, range.start + token.insertAt)} class="${className}"${htmlSource.slice(range.start + token.insertAt)}`;
      } else if (classAttribute.valueStart === null) {
        const attributeEnd = range.start + classAttribute.end;
        nextHtml = `${htmlSource.slice(0, attributeEnd)}="${className}"${htmlSource.slice(attributeEnd)}`;
      } else {
        const valueStart = range.start + classAttribute.valueStart;
        const valueEnd = range.start + classAttribute.valueEnd;
        const currentClasses = htmlSource.slice(valueStart, valueEnd);
        if (currentClasses.split(/\s+/).includes(className)) return false;
        const nextClasses = `${currentClasses}${currentClasses ? ' ' : ''}${className}`;
        nextHtml = `${htmlSource.slice(0, valueStart)}${nextClasses}${htmlSource.slice(valueEnd)}`;
      }

      updateSource(nextHtml);
      return true;
    }

    function insertMarkupIntoSource(id, markup, frame) {
      const range = offsetsById.get(id);
      if (!range || !readyFrames.has(frame) || range.closeStart === null || RAW_TEXT_ELEMENTS.has(range.tagName)
        || typeof markup !== 'string' || markup.length > 20000) return false;
      const parsed = new DOMParser().parseFromString(markup, 'image/svg+xml');
      if (parsed.querySelector('parsererror') || parsed.documentElement.localName !== 'svg') return false;
      const svg = new XMLSerializer().serializeToString(parsed.documentElement);
      updateSource(`${htmlSource.slice(0, range.closeStart)}${svg}${htmlSource.slice(range.closeStart)}`);
      return true;
    }

    function cleanGeneratedMarkup(markup) {
      if (typeof markup !== 'string' || markup.length > 20000) return '';
      const parsed = new DOMParser().parseFromString(markup, 'text/html');
      parsed.body.querySelectorAll('script, style, iframe, object, embed').forEach((element) => element.remove());
      parsed.body.querySelectorAll('*').forEach((element) => {
        [...element.attributes].forEach((attribute) => {
          if (attribute.name === 'class' || attribute.name === 'style'
            || attribute.name.startsWith('on') || attribute.name.startsWith('data-bp-')) {
            element.removeAttribute(attribute.name);
          }
        });
      });
      return parsed.body.innerHTML.trim();
    }

    function getElementSource(id, frame) {
      const range = offsetsById.get(id);
      return range && readyFrames.has(frame) ? htmlSource.slice(range.start, range.end) : null;
    }

    function replaceElementSource(id, markup, frame) {
      const range = offsetsById.get(id);
      const cleanMarkup = cleanGeneratedMarkup(markup);
      if (!range || !readyFrames.has(frame) || !cleanMarkup) return false;
      updateSource(`${htmlSource.slice(0, range.start)}${cleanMarkup}${htmlSource.slice(range.end)}`);
      return true;
    }

    function appendMarkupToSource(id, markup, frame) {
      const range = offsetsById.get(id);
      const cleanMarkup = cleanGeneratedMarkup(markup);
      if (!range || !readyFrames.has(frame) || range.closeStart === null
        || RAW_TEXT_ELEMENTS.has(range.tagName) || !cleanMarkup) {
        return false;
      }
      updateSource(`${htmlSource.slice(0, range.closeStart)}${cleanMarkup}${htmlSource.slice(range.closeStart)}`);
      return true;
    }

    function replaceTextContentInSource(id, value, frame) {
      const range = offsetsById.get(id);
      if (!range || !readyFrames.has(frame) || range.closeStart === null
        || !EDITABLE_TEXT_ELEMENTS.has(range.tagName)
        || typeof value !== 'string' || value.length > 2000) return false;
      const innerHtml = htmlSource.slice(range.startTagEnd, range.closeStart);
      if (scanSourceTags(innerHtml).some((token) => !token.closing)) return false;
      const escapedText = value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
      updateSource(`${htmlSource.slice(0, range.startTagEnd)}${escapedText}${htmlSource.slice(range.closeStart)}`);
      return true;
    }

    function watchEditor(editor) {
      if (!editor?.onDidChangeModelContent) return;
      editor.onDidChangeModelContent(scheduleRender);
    }

    window.addEventListener('message', handleFrameMessage);
    frames.forEach((frame) => frame.addEventListener('load', handleFrameLoad));

    return {
      render,
      scheduleRender,
      setOverlay,
      selectElement,
      previewStyle,
      clearPreview,
      isFrameReady: (frame) => readyFrames.has(frame),
      addClassToSource,
      insertMarkupIntoSource,
      getElementSource,
      replaceElementSource,
      appendMarkupToSource,
      replaceTextContentInSource,
      watchEditor,
      getOffsetForId: (id) => offsetsById.get(id) || null,
      destroy() {
        window.clearTimeout(debounceTimer);
        window.removeEventListener('message', handleFrameMessage);
        frames.forEach((frame) => frame.removeEventListener('load', handleFrameLoad));
      }
    };
  }

  window.BlueprintBridge = { create };
})();
