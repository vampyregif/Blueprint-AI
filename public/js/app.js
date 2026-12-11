(() => {
  const STATUS_LABELS = {
    'Generating Semantic HTML...': 'Generating Semantic HTML...',
    'Sanitizing DOM...': 'Sanitizing Layout...'
  };

  function create(options = {}) {
    const fetchImpl = options.fetchImpl || window.fetch.bind(window);
    const stopButton = options.stopButton || document.querySelector('#generation-stop');
    let activeController = null;
    let saveTimer;

    function saveNow(project) {
      if (!project?.id || !window.BlueprintStorage) return false;
      window.clearTimeout(saveTimer);
      const saved = window.BlueprintStorage.saveProjectToLocal(project);
      if (!saved) options.onSaveError?.();
      else options.onSaved?.(project);
      return saved;
    }

    function scheduleSave(project) {
      if (!project?.id || !window.BlueprintStorage) return false;
      window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => {
        saveNow(project);
      }, 500);
      return true;
    }

    function stop() {
      if (!activeController) return false;
      activeController.abort();
      return true;
    }

    async function generate(prompt) {
      if (activeController) stop();
      const controller = new AbortController();
      activeController = controller;
      options.onGenerating?.(true);
      options.onStatus?.('Generating Semantic HTML...', 'info');
      let html = '';

      try {
        const response = await fetchImpl('/api/ai/generate', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream'
          },
          body: JSON.stringify({ prompt }),
          signal: controller.signal
        });
        if (!response.ok) {
          const result = await response.json().catch(() => ({}));
          throw new Error(result.error || 'Semantic HTML generation failed.');
        }
        if (!response.body?.getReader) throw new Error('The generation stream is unavailable.');

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let completed = false;

        function dispatch(eventText) {
          let eventName = 'message';
          const data = [];
          eventText.split(/\r?\n/).forEach((line) => {
            if (line.startsWith('event:')) eventName = line.slice(6).trim();
            if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
          });
          if (!data.length) return;

          let payload;
          try {
            payload = JSON.parse(data.join('\n'));
          } catch {
            throw new Error('The generation stream returned invalid data.');
          }

          if (eventName === 'status' && typeof payload.message === 'string') {
            options.onStatus?.(STATUS_LABELS[payload.message] || payload.message, 'info');
          } else if (eventName === 'token' && typeof payload.token === 'string') {
            html += payload.token;
            options.onToken?.(payload.token, html);
          } else if (eventName === 'error') {
            throw new Error(payload.error || 'Semantic HTML generation failed.');
          } else if (eventName === 'done') {
            completed = payload.complete === true;
          }
        }

        try {
          while (true) {
            const { value, done } = await reader.read();
            buffer += decoder.decode(value, { stream: !done });
            buffer = buffer.replace(/\r\n/g, '\n');
            let separator = buffer.indexOf('\n\n');
            while (separator >= 0) {
              dispatch(buffer.slice(0, separator));
              buffer = buffer.slice(separator + 2);
              separator = buffer.indexOf('\n\n');
            }
            if (done) break;
          }
          if (buffer.trim()) dispatch(buffer);
        } finally {
          reader.releaseLock();
        }
        if (!completed) throw new Error('Semantic HTML generation did not complete.');

        options.onStatus?.('', 'info');
        options.onComplete?.(html);
        const project = options.getProjectSnapshot?.();
        if (project) scheduleSave({ ...project, html });
        return html;
      } catch (error) {
        if (controller.signal.aborted) {
          options.onStatus?.('Generation stopped.', 'info');
          return null;
        }
        options.onStatus?.(error.message || 'Semantic HTML generation failed.', 'error');
        throw error;
      } finally {
        if (activeController === controller) activeController = null;
        options.onGenerating?.(false);
      }
    }

    stopButton?.addEventListener('click', stop);
    return { generate, stop, scheduleSave, saveNow };
  }

  window.BlueprintApp = { create };
})();
