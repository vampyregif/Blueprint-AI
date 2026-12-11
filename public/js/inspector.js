(() => {
  function create(options = {}) {
    const toolbar = document.createElement('section');
    toolbar.className = 'element-inspector';
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', 'Selected element inspector');
    toolbar.hidden = true;

    const hierarchy = document.createElement('nav');
    hierarchy.className = 'inspector-hierarchy';
    hierarchy.setAttribute('aria-label', 'Element hierarchy');
    const controls = document.createElement('div');
    controls.className = 'inspector-controls';
    const textEdit = document.createElement('div');
    textEdit.className = 'inspector-text-edit';
    const textLabel = document.createElement('label');
    textLabel.className = 'inspector-control-label';
    textLabel.textContent = 'Text';
    const textInput = document.createElement('input');
    textInput.type = 'text';
    textInput.className = 'inspector-text-input';
    textInput.maxLength = 2000;
    textInput.setAttribute('aria-label', 'Edit selected element text');
    textLabel.htmlFor = 'inspector-text-input';
    textInput.id = 'inspector-text-input';
    const applyText = makeButton('Apply', 'Apply text edit', 'text-commit', 'text');
    textEdit.append(textLabel, textInput, applyText);

    const spacing = document.createElement('div');
    spacing.className = 'inspector-control-group';
    spacing.setAttribute('aria-label', 'Padding');
    const spacingLabel = document.createElement('span');
    spacingLabel.className = 'inspector-control-label';
    spacingLabel.textContent = 'Padding';
    const decrease = makeButton('−', 'Decrease selected element padding', 'spacing', -4);
    const spacingValue = document.createElement('output');
    spacingValue.className = 'inspector-value';
    const increase = makeButton('+', 'Increase selected element padding', 'spacing', 4);
    spacing.append(spacingLabel, decrease, spacingValue, increase);

    const alignment = document.createElement('div');
    alignment.className = 'inspector-control-group';
    alignment.setAttribute('aria-label', 'Text alignment');
    const alignmentLabel = document.createElement('span');
    alignmentLabel.className = 'inspector-control-label';
    alignmentLabel.textContent = 'Align';
    const alignmentButtons = ['left', 'center', 'right'].map((value) => {
      const label = { left: 'Align left', center: 'Align center', right: 'Align right' }[value];
      return makeButton({ left: 'L', center: 'C', right: 'R' }[value], label, 'align', value);
    });
    alignment.append(alignmentLabel, ...alignmentButtons);

    const actions = document.createElement('div');
    actions.className = 'inspector-actions';
    actions.append(
      makeButton('Auto-Layout', 'Request structural auto-layout', 'refactor', 'auto-layout', 'sparkles'),
      makeButton('Add Section', 'Request a semantic section', 'refactor', 'add-section', 'sparkles')
    );
    controls.append(textEdit, spacing, alignment, actions);
    toolbar.append(hierarchy, controls);
    document.body.append(toolbar);

    const paddingById = new Map();
    let selected = null;

    function show(detail) {
      if (!detail?.id || !detail.frame || !detail.rect) return;
      selected = detail;
      textEdit.hidden = detail.canEditText !== true;
      textInput.value = detail.canEditText ? String(detail.textContent || '').slice(0, 2000) : '';
      const padding = paddingById.get(detail.id) ?? 16;
      spacingValue.value = `${padding}px`;
      spacingValue.textContent = `${padding}px`;
      setPressedAlignment('left');

      const breadcrumbs = (detail.parents || []).slice().reverse();
      breadcrumbs.push({ id: detail.id, tagName: detail.tagName });
      hierarchy.replaceChildren(...breadcrumbs.map((node) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'inspector-ancestor';
        button.dataset.inspectorParent = node.id;
        button.textContent = `<${node.tagName}>`;
        button.setAttribute('aria-label', `Select ${node.tagName} element`);
        return button;
      }));
      toolbar.hidden = false;
      requestAnimationFrame(positionToolbar);
    }

    function positionToolbar() {
      if (!selected || toolbar.hidden) return;
      const frameRect = selected.frame.getBoundingClientRect();
      const bounds = selected.rect;
      const toolbarRect = toolbar.getBoundingClientRect();
      const margin = 12;
      let left = frameRect.left + bounds.left + bounds.width / 2 - toolbarRect.width / 2;
      let top = frameRect.top + bounds.top - toolbarRect.height - margin;
      left = Math.max(margin, Math.min(left, window.innerWidth - toolbarRect.width - margin));
      if (top < margin) top = frameRect.top + bounds.top + bounds.height + margin;
      top = Math.max(margin, Math.min(top, window.innerHeight - toolbarRect.height - margin));
      toolbar.style.left = `${left}px`;
      toolbar.style.top = `${top}px`;
    }

    function setPressedAlignment(value) {
      alignmentButtons.forEach((button) => {
        button.setAttribute('aria-pressed', String(button.dataset.value === value));
      });
    }

    function previewPadding(nextValue) {
      if (!selected) return;
      const value = Math.max(0, Math.min(96, nextValue));
      paddingById.set(selected.id, value);
      spacingValue.value = `${value}px`;
      spacingValue.textContent = `${value}px`;
      options.onStylePreview?.(
        selected,
        `[data-bp-id="${selected.id}"] { padding: ${value}px !important; }`
      );
    }

    function hide() {
      toolbar.hidden = true;
      selected = null;
      options.onClearPreview?.();
    }

    toolbar.addEventListener('click', (event) => {
      const button = event.target.closest('button');
      if (!button) return;

      if (button.dataset.inspectorParent) {
        options.onSelectParent?.(button.dataset.inspectorParent, selected?.frame);
        return;
      }
      if (button.dataset.inspectorAction === 'spacing') {
        previewPadding((paddingById.get(selected?.id) ?? 16) + Number(button.dataset.value));
        return;
      }
      if (button.dataset.inspectorAction === 'align' && selected) {
        setPressedAlignment(button.dataset.value);
        options.onStylePreview?.(
          selected,
          `[data-bp-id="${selected.id}"] { text-align: ${button.dataset.value} !important; }`
        );
        return;
      }
      if (button.dataset.inspectorAction === 'text-commit' && selected) {
        const committed = options.onTextCommit?.(selected, textInput.value);
        if (committed) hide();
        else options.onStatus?.('This element does not contain editable plain text.');
        return;
      }
      if (button.dataset.inspectorAction === 'refactor' && selected) {
        options.onRefactor?.(button.dataset.value, selected);
      }
    });
    window.addEventListener('resize', positionToolbar);
    window.addEventListener('scroll', positionToolbar, true);
    window.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') hide();
    });

    return { show, hide };
  }

  function makeButton(text, label, action, value, iconName) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'inspector-button';
    if (iconName) {
      button.append(window.BlueprintUiIcons.createElement(iconName));
      const textNode = document.createElement('span');
      textNode.textContent = text;
      button.append(textNode);
    } else {
      button.textContent = text;
    }
    button.setAttribute('aria-label', label);
    button.title = label;
    button.dataset.inspectorAction = action;
    button.dataset.value = String(value);
    return button;
  }

  window.BlueprintInspector = { create };
})();
