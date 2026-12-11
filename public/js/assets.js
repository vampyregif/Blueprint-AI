(() => {
  const TOKEN_START = '/* blueprintai:tokens:start */';
  const TOKEN_END = '/* blueprintai:tokens:end */';
  const TRANSITION_START = '/* blueprintai:transitions:start */';
  const TRANSITION_END = '/* blueprintai:transitions:end */';
  const TOKEN_DEFAULTS = {
    '--accent-glow': '#EE9B00',
    '--surface-card': '#1e1e2d',
    '--surface-base': '#001219',
    '--page-background': '#ffffff',
    '--global-text-color': '#1f2937',
    '--page-font-family': '"Plus Jakarta Sans", sans-serif',
    '--base-font-size': '16px',
    '--spacing-scale': '1'
  };
  const COLOR_TOKENS = new Set([
    '--accent-glow', '--surface-card', '--surface-base',
    '--page-background', '--global-text-color'
  ]);
  const FONT_FAMILIES = new Set([
    '"Plus Jakarta Sans", sans-serif',
    'Inter, sans-serif',
    'Georgia, serif',
    '"Fira Code", monospace',
    'system-ui, sans-serif'
  ]);
  const TRANSITIONS = {
    'fade-in': '@keyframes blueprintai-fade { from { opacity: 0; } to { opacity: 1; } }\n.fade-in { animation: blueprintai-fade 260ms ease both; }',
    'slide-up': '@keyframes blueprintai-slide-up { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }\n.slide-up { animation: blueprintai-slide-up 280ms ease both; }',
    'scale-hover': '.scale-hover { transition: transform 180ms ease; }\n.scale-hover:hover { transform: scale(1.035); }',
    'smooth-blur': '.smooth-blur { transition: filter 220ms ease; }\n.smooth-blur:hover { filter: blur(1px); }'
  };

  function create(options = {}) {
    const root = document.querySelector('#asset-rail');
    const bridge = options.bridge;
    const getCss = options.getCss || (() => '');
    const setCss = options.setCss || (() => {});
    const onCommit = options.onCommit || (() => {});
    const getProjectSnapshot = options.getProjectSnapshot || (() => null);
    const scheduleSave = options.scheduleSave || (() => {});
    const onInsertIcon = options.onInsertIcon || (() => {});
    let selectedElement = null;

    function notifyCommit(label) {
      onCommit(label);
      const project = getProjectSnapshot();
      if (project) scheduleSave(project);
    }

    function replaceManagedBlock(source, start, end, content) {
      const markerPattern = new RegExp(`${escapeRegex(start)}[\\s\\S]*?${escapeRegex(end)}`, 'g');
      let replaced = false;
      const updated = String(source || '').replace(markerPattern, () => {
        if (replaced) return '';
        replaced = true;
        return `${start}\n${content}\n${end}`;
      });
      return replaced ? updated : `${source || ''}${source ? '\n\n' : ''}${start}\n${content}\n${end}`;
    }

    function readManagedValues() {
      const source = getCss();
      const pattern = new RegExp(`${escapeRegex(TOKEN_START)}([\\s\\S]*?)${escapeRegex(TOKEN_END)}`);
      const match = String(source || '').match(pattern);
      const values = { ...TOKEN_DEFAULTS };
      if (!match) return values;
      Object.keys(TOKEN_DEFAULTS).forEach((name) => {
        const declaration = match[1].match(new RegExp(`${escapeRegex(name)}\\s*:\\s*([^;]+);`));
        if (declaration) values[name] = declaration[1].trim();
      });
      return values;
    }

    function writeTokenValues(values) {
      const declarations = Object.entries(TOKEN_DEFAULTS)
        .map(([name]) => `  ${name}: ${values[name]};`)
        .join('\n');
      const managedCss = `:root {\n${declarations}\n}\n\n`
        + 'body {\n'
        + '  background-color: var(--page-background);\n'
        + '  color: var(--global-text-color);\n'
        + '  font-family: var(--page-font-family);\n'
        + '  font-size: var(--base-font-size);\n'
        + '  line-height: calc(1.5 * var(--spacing-scale));\n'
        + '}';
      const updated = replaceManagedBlock(getCss(), TOKEN_START, TOKEN_END, managedCss);
      setCss(updated);
      return updated;
    }

    function isColor(value) {
      return typeof value === 'string'
        && value.length <= 64
        && (window.CSS?.supports?.('color', value) || /^#[\da-f]{3,8}$/i.test(value));
    }

    function isValidToken(name, value) {
      if (COLOR_TOKENS.has(name)) return isColor(value);
      if (name === '--page-font-family') return FONT_FAMILIES.has(value);
      if (name === '--base-font-size') return /^\d{1,2}px$/.test(value);
      if (name === '--spacing-scale') return /^(0\.[7-9]\d?|1(\.\d{1,2})?|1\.[1-5]\d?)$/.test(value);
      return false;
    }

    function commitToken(name, value) {
      if (!Object.hasOwn(TOKEN_DEFAULTS, name) || !isValidToken(name, value)) return false;
      const values = readManagedValues();
      if (values[name].toLowerCase() === value.toLowerCase()) return true;
      values[name] = value;
      writeTokenValues(values);
      clearPreview();
      notifyCommit(`Updated ${name} token`);
      return true;
    }

    function ensureTransitionStyles(source) {
      const rules = Object.values(TRANSITIONS).join('\n\n');
      return replaceManagedBlock(source, TRANSITION_START, TRANSITION_END, rules);
    }

    function previewToken(name, value) {
      if (!Object.hasOwn(TOKEN_DEFAULTS, name) || !isValidToken(name, value)) return false;
      const values = { ...readManagedValues(), [name]: value };
      return bridge?.previewStyle(null, previewCss(values)) || false;
    }

    function previewCss(values) {
      return `:root { ${Object.entries(values).map(([name, value]) => `${name}: ${value};`).join(' ')} }\n`
        + 'body { background-color: var(--page-background); color: var(--global-text-color); '
        + 'font-family: var(--page-font-family); font-size: var(--base-font-size); '
        + 'line-height: calc(1.5 * var(--spacing-scale)); }';
    }

    function commitGlobalStyle(name, value, label) {
      if (!isValidToken(name, value)) return false;
      const values = readManagedValues();
      if (values[name] === value) {
        clearPreview();
        return true;
      }
      values[name] = value;
      writeTokenValues(values);
      clearPreview();
      notifyCommit(label);
      return true;
    }

    function scaleValues(value) {
      const size = Number(value);
      return {
        '--base-font-size': `${size}px`,
        '--spacing-scale': (size / 16).toFixed(2).replace(/0+$/, '').replace(/\.$/, '')
      };
    }

    function previewTransition(className) {
      if (!Object.hasOwn(TRANSITIONS, className) || !selectedElement) return false;
      return bridge?.previewStyle(selectedElement.id, TRANSITIONS[className], null, className) || false;
    }

    function commitTransition(className) {
      if (!Object.hasOwn(TRANSITIONS, className) || !selectedElement) return false;
      if (!bridge?.isFrameReady(selectedElement.frame)) {
        options.onStatus?.('Wait for the canvas to finish updating before applying a transition.');
        return false;
      }
      const previousCss = getCss();
      const css = ensureTransitionStyles(previousCss);
      const classAdded = bridge.addClassToSource(selectedElement.id, className, selectedElement.frame);
      const cssChanged = css !== previousCss;
      if (cssChanged) setCss(css);
      clearPreview();
      if (classAdded || cssChanged) notifyCommit(`Applied ${className} transition`);
      return true;
    }

    function clearPreview() {
      bridge?.clearPreview();
    }

    function setSelected(detail) {
      selectedElement = detail || null;
    }

    function refreshStyleControls() {
      const values = readManagedValues();
      root.querySelectorAll('input[data-token]').forEach((input) => {
        input.value = values[input.dataset.token];
      });
      root.querySelectorAll('[data-global-style][type="color"]').forEach((input) => {
        input.value = values[input.dataset.globalStyle];
      });
      const fontSelect = root.querySelector('#page-font-family');
      if (fontSelect) fontSelect.value = values['--page-font-family'];
      const scaleInput = root.querySelector('#global-scale');
      const scaleOutput = root.querySelector('#global-scale-value');
      if (scaleInput) {
        scaleInput.value = String(Number.parseInt(values['--base-font-size'], 10) || 16);
        if (scaleOutput) scaleOutput.value = `${scaleInput.value}px`;
      }
    }

    function applyManagedValues(source) {
      if (!source || typeof source !== 'object' || Array.isArray(source)) return false;
      const values = readManagedValues();
      let changed = false;
      Object.entries(source).forEach(([name, value]) => {
        if (Object.hasOwn(TOKEN_DEFAULTS, name) && isValidToken(name, value)) {
          values[name] = value;
          changed = true;
        }
      });
      if (changed) writeTokenValues(values);
      refreshStyleControls();
      return changed;
    }

    function addTokenControls() {
      root.querySelectorAll('input[data-token]').forEach((input) => {
        const values = readManagedValues();
        if (/^#[\da-f]{6}$/i.test(values[input.dataset.token])) {
          input.value = values[input.dataset.token];
        }
        input.addEventListener('mouseover', () => previewToken(input.dataset.token, input.value));
        input.addEventListener('input', () => previewToken(input.dataset.token, input.value));
        input.addEventListener('change', () => commitToken(input.dataset.token, input.value));
        input.addEventListener('mouseleave', clearPreview);
        input.addEventListener('blur', clearPreview);
      });
    }

    function addGlobalStyleControls() {
      root.querySelectorAll('[data-global-style][type="color"]').forEach((input) => {
        const name = input.dataset.globalStyle;
        input.value = readManagedValues()[name];
        input.addEventListener('mouseover', () => previewToken(name, input.value));
        input.addEventListener('input', () => previewToken(name, input.value));
        input.addEventListener('change', () => commitGlobalStyle(name, input.value, `Updated ${input.labels?.[0]?.textContent.trim() || 'global color'}`));
        input.addEventListener('mouseleave', clearPreview);
        input.addEventListener('blur', clearPreview);
      });

      root.querySelectorAll('[data-global-color]').forEach((swatch) => {
        const color = swatch.dataset.globalColor;
        swatch.style.setProperty('--swatch-color', color);
        swatch.addEventListener('mouseover', () => previewToken('--page-background', color));
        swatch.addEventListener('focus', () => previewToken('--page-background', color));
        swatch.addEventListener('mouseleave', clearPreview);
        swatch.addEventListener('blur', clearPreview);
        swatch.addEventListener('click', () => {
          const input = root.querySelector('[data-global-style="--page-background"]');
          input.value = color;
          commitGlobalStyle('--page-background', color, 'Updated page background');
        });
      });

      const fontSelect = root.querySelector('#page-font-family');
      if (fontSelect) {
        fontSelect.value = readManagedValues()['--page-font-family'];
        const previewFont = (font) => previewToken('--page-font-family', font || fontSelect.value);
        fontSelect.addEventListener('mouseover', () => previewFont(fontSelect.value));
        fontSelect.addEventListener('focus', () => previewFont(fontSelect.value));
        fontSelect.addEventListener('change', () => commitGlobalStyle('--page-font-family', fontSelect.value, 'Updated page font'));
        fontSelect.addEventListener('mouseleave', clearPreview);
        fontSelect.addEventListener('blur', clearPreview);
        fontSelect.querySelectorAll('option').forEach((option) => {
          option.addEventListener('mouseover', () => previewFont(option.value));
        });
      }

      const scaleInput = root.querySelector('#global-scale');
      const scaleOutput = root.querySelector('#global-scale-value');
      if (scaleInput) {
        const values = readManagedValues();
        scaleInput.value = String(Number.parseInt(values['--base-font-size'], 10) || 16);
        if (scaleOutput) scaleOutput.value = `${scaleInput.value}px`;
        const previewScale = () => {
          const scaled = scaleValues(scaleInput.value);
          if (scaleOutput) scaleOutput.value = `${scaleInput.value}px`;
          const combined = { ...readManagedValues(), ...scaled };
          bridge?.previewStyle(null, previewCss(combined));
        };
        scaleInput.addEventListener('input', previewScale);
        scaleInput.addEventListener('change', () => {
          const scaled = scaleValues(scaleInput.value);
          const valuesNow = { ...readManagedValues(), ...scaled };
          writeTokenValues(valuesNow);
          clearPreview();
          notifyCommit('Updated page size and spacing');
        });
        scaleInput.addEventListener('mouseleave', clearPreview);
        scaleInput.addEventListener('blur', clearPreview);
      }
    }

    function addTransitionControls() {
      root.querySelectorAll('[data-asset]').forEach((button) => {
        button.addEventListener('mouseover', (event) => {
          if (!event.relatedTarget || !button.contains(event.relatedTarget)) {
            previewTransition(button.dataset.asset);
          }
        });
        button.addEventListener('mouseleave', clearPreview);
        button.addEventListener('focus', () => previewTransition(button.dataset.asset));
        button.addEventListener('blur', clearPreview);
        button.addEventListener('click', () => {
          if (!commitTransition(button.dataset.asset)) {
            options.onStatus?.('Select a canvas element before applying a transition.');
          }
        });
      });
    }

    function addIconControls() {
      const palette = root.querySelector('#icon-palette');
      const iconPack = window.BlueprintIcons;
      if (!palette || !iconPack) return;
      palette.replaceChildren(...Object.entries(iconPack.groups()).map(([groupName, names]) => {
        const group = document.createElement('section');
        group.className = 'icon-category';
        const heading = document.createElement('h4');
        heading.textContent = groupName;
        const grid = document.createElement('div');
        grid.className = 'icon-grid';
        names.forEach((name) => {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'system-icon-button';
          button.title = `Insert ${name} icon`;
          button.setAttribute('aria-label', `Insert ${name} icon`);
          button.dataset.systemIcon = name;
          button.append(iconPack.createElement(name));
          const label = document.createElement('span');
          label.textContent = name;
          button.append(label);
          button.addEventListener('click', () => {
            if (!selectedElement) {
              options.onStatus?.('Select a canvas element before inserting an icon.');
              return;
            }
            if (onInsertIcon(name, iconPack.get(name), selectedElement)) {
              notifyCommit(`Inserted ${name} icon`);
            } else {
              options.onStatus?.('Choose an element that can contain an icon.');
            }
          });
          grid.append(button);
        });
        group.append(heading, grid);
        return group;
      }));
    }

    addTokenControls();
    addGlobalStyleControls();
    addTransitionControls();
    addIconControls();
    refreshStyleControls();

    return {
      setSelected,
      readManagedValues,
      applyManagedValues,
      refreshStyleControls,
      commitToken,
      previewToken,
      previewTransition,
      commitTransition,
      ensureTransitionStyles,
      clearPreview
    };
  }

  function escapeRegex(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  window.BlueprintAssets = { create };
})();
