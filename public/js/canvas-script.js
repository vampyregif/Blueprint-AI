(() => {
  const OVERLAY_STYLE = `
    [data-bp-overlay-layer] {
      position: fixed;
      z-index: 2147483647;
      inset: 0;
      overflow: hidden;
      pointer-events: none;
    }
    [data-bp-overlay-outline] {
      position: absolute;
      box-sizing: border-box;
      outline: 1px dashed rgba(238, 155, 0, .9);
      outline-offset: -2px;
      background: rgba(238, 155, 0, .035);
    }
    [data-bp-overlay-padding] {
      position: absolute;
      inset: 6px;
      box-sizing: border-box;
      outline: 1px dotted rgba(10, 147, 150, .9);
    }
    [data-bp-overlay-badge] {
      position: absolute;
      top: -1px;
      left: 0;
      transform: translateY(-100%);
      padding: 3px 7px;
      border-radius: 9999px;
      background: #EE9B00;
      color: #001219;
      font: 600 10px/1.2 ui-monospace, monospace;
      white-space: nowrap;
    }
  `;
  const STRUCTURAL_TAGS = new Set([
    'article', 'aside', 'footer', 'header', 'main', 'nav', 'section'
  ]);
  const EDITABLE_TEXT_TAGS = new Set([
    'a', 'blockquote', 'button', 'dd', 'div', 'dt', 'figcaption', 'h1', 'h2',
    'h3', 'h4', 'h5', 'h6', 'label', 'legend', 'li', 'p', 'section', 'small',
    'span', 'strong', 'summary', 'td', 'th'
  ]);
  let overlayStyle;
  let overlayLayer;
  let overlayEnabled = false;
  let updateQueued = false;
  let previewStyle;
  let previewedElement;
  let previewedClass;
  let selectedElement;

  function ensureSelectionStyle() {
    if (document.querySelector('[data-bp-selection-style]')) return;
    const style = document.createElement('style');
    style.setAttribute('data-bp-selection-style', '');
    style.textContent = '[data-bp-selected] { outline: 2px solid #EE9B00 !important; outline-offset: 3px; }';
    document.head.append(style);
  }

  function selectElement(element) {
    selectedElement?.removeAttribute('data-bp-selected');
    selectedElement = element;
    if (!element) return;
    ensureSelectionStyle();
    element.setAttribute('data-bp-selected', '');
  }

  function requestOverlayUpdate() {
    if (!overlayEnabled || updateQueued) return;
    updateQueued = true;
    requestAnimationFrame(() => {
      updateQueued = false;
      drawOverlay();
    });
  }

  function drawOverlay() {
    if (!overlayLayer || !overlayEnabled) return;
    overlayLayer.replaceChildren();
    document.querySelectorAll('[data-bp-id]').forEach((element) => {
      const bounds = element.getBoundingClientRect();
      if (bounds.width === 0 && bounds.height === 0) return;

      const outline = document.createElement('div');
      outline.setAttribute('data-bp-overlay-outline', '');
      outline.style.left = `${bounds.left}px`;
      outline.style.top = `${bounds.top}px`;
      outline.style.width = `${bounds.width}px`;
      outline.style.height = `${bounds.height}px`;
      const paddingGuide = document.createElement('div');
      paddingGuide.setAttribute('data-bp-overlay-padding', '');
      outline.append(paddingGuide);

      if (STRUCTURAL_TAGS.has(element.localName)) {
        const badge = document.createElement('span');
        badge.setAttribute('data-bp-overlay-badge', '');
        badge.textContent = `<${element.localName}>`;
        outline.append(badge);
      }
      overlayLayer.append(outline);
    });
  }

  function enableOverlay() {
    if (overlayStyle && overlayLayer) {
      overlayEnabled = true;
      requestOverlayUpdate();
      return;
    }
    overlayStyle = document.createElement('style');
    overlayStyle.setAttribute('data-bp-overlay', '');
    overlayStyle.textContent = OVERLAY_STYLE;
    overlayLayer = document.createElement('div');
    overlayLayer.setAttribute('data-bp-overlay-layer', '');
    document.head.append(overlayStyle);
    document.body.append(overlayLayer);
    overlayEnabled = true;
    window.addEventListener('resize', requestOverlayUpdate);
    window.addEventListener('scroll', requestOverlayUpdate, true);
    requestOverlayUpdate();
  }

  function disableOverlay() {
    overlayEnabled = false;
    window.removeEventListener('resize', requestOverlayUpdate);
    window.removeEventListener('scroll', requestOverlayUpdate, true);
    overlayStyle?.remove();
    overlayLayer?.remove();
    overlayStyle = null;
    overlayLayer = null;
  }

  function handleMessage(event) {
    if (event.source !== window.parent || !event.data || typeof event.data !== 'object') return;
    if (event.data.type === 'blueprint:toggle-overlay') {
      if (event.data.enabled) enableOverlay();
      else disableOverlay();
      return;
    }
    if (event.data.type === 'blueprint:select-element') {
      const element = findElement(event.data.id);
      if (element) {
        selectElement(element);
        element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
        requestAnimationFrame(() => reportSelection(element, 'blueprint:element-selected'));
      }
      return;
    }
    if (event.data.type === 'blueprint:asset-preview') {
      showPreview(event.data);
      return;
    }
    if (event.data.type === 'blueprint:clear-preview') {
      clearPreview();
      return;
    }
    if (event.data.type === 'blueprint:insert-icon') insertIcon(event.data);
  }

  function findElement(id) {
    if (typeof id !== 'string') return null;
    return Array.from(document.querySelectorAll('[data-bp-id]'))
      .find((element) => element.getAttribute('data-bp-id') === id) || null;
  }

  function reportSelection(element, type) {
    const bounds = element.getBoundingClientRect();
    const parents = [];
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      const id = parent.getAttribute('data-bp-id');
      if (id) parents.push({ id, tagName: parent.localName });
      if (parent === document.body) break;
    }
    window.parent.postMessage({
      type,
      id: element.getAttribute('data-bp-id'),
      tagName: element.localName,
      textContent: element.children.length === 0 ? element.textContent.trim().slice(0, 2000) : '',
      canEditText: element.children.length === 0 && EDITABLE_TEXT_TAGS.has(element.localName),
      rect: {
        left: bounds.left,
        top: bounds.top,
        width: bounds.width,
        height: bounds.height
      },
      parents
    }, '*');
  }

  function clearPreview() {
    previewStyle?.remove();
    previewStyle = null;
    if (previewedElement && previewedClass) previewedElement.classList.remove(previewedClass);
    previewedElement = null;
    previewedClass = null;
  }

  function showPreview(data) {
    clearPreview();
    if (typeof data.css === 'string' && data.css) {
      previewStyle = document.createElement('style');
      previewStyle.setAttribute('data-bp-preview', '');
      previewStyle.textContent = data.css;
      document.head.append(previewStyle);
    }
    const element = findElement(data.id);
    if (element && typeof data.className === 'string') {
      element.classList.add(data.className);
      previewedElement = element;
      previewedClass = data.className;
    }
  }

  function insertIcon(data) {
    if (typeof data.markup !== 'string' || data.markup.length > 20000) return;
    const target = findElement(data.id);
    if (!target) return;
    const parsed = new DOMParser().parseFromString(data.markup, 'image/svg+xml');
    if (parsed.querySelector('parsererror') || parsed.documentElement.localName !== 'svg') return;
    target.append(document.importNode(parsed.documentElement, true));
    requestOverlayUpdate();
  }

  function handleCanvasClick(event) {
    const target = event.target instanceof Element ? event.target.closest('[data-bp-id]') : null;
    if (!target) return;
    selectElement(target);
    reportSelection(target, 'blueprint:element-click');
  }

  window.addEventListener('message', handleMessage);
  document.addEventListener('click', handleCanvasClick, true);
  window.parent.postMessage({ type: 'blueprint:canvas-ready' }, '*');
})();
