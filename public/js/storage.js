(() => {
  const RECENT_PROJECTS_KEY = 'blueprintai_recent_projects';
  const ACTIVE_PROJECT_KEY = 'blueprintai_active_project_id';
  const MAX_RECENT_PROJECTS = 6;

  function getStorage() {
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  }

  function normalizeProject(project) {
    if (!project || typeof project !== 'object' || Array.isArray(project)
      || typeof project.id !== 'string' || !project.id) return null;
    return {
      id: project.id,
      name: typeof project.name === 'string' && project.name.trim()
        ? project.name.trim()
        : 'Untitled project',
      updatedAt: typeof project.updatedAt === 'string' ? project.updatedAt : '',
      html: typeof project.html === 'string' ? project.html : '',
      css: typeof project.css === 'string' ? project.css : '',
      js: typeof project.js === 'string' ? project.js : '',
      themeTokens: project.themeTokens && typeof project.themeTokens === 'object'
        && !Array.isArray(project.themeTokens) ? project.themeTokens : {}
    };
  }

  function getRecentProjects() {
    const storage = getStorage();
    if (!storage) return [];
    try {
      const parsed = JSON.parse(storage.getItem(RECENT_PROJECTS_KEY) || '[]');
      if (!Array.isArray(parsed)) return [];
      return parsed
        .map(normalizeProject)
        .filter(Boolean)
        .sort((left, right) => {
          const leftTime = Date.parse(left.updatedAt);
          const rightTime = Date.parse(right.updatedAt);
          return (Number.isFinite(rightTime) ? rightTime : 0)
            - (Number.isFinite(leftTime) ? leftTime : 0);
        })
        .slice(0, MAX_RECENT_PROJECTS);
    } catch {
      return [];
    }
  }

  function setActiveProjectId(id) {
    const storage = getStorage();
    if (!storage) return false;
    try {
      if (typeof id === 'string' && id) storage.setItem(ACTIVE_PROJECT_KEY, id);
      else storage.removeItem(ACTIVE_PROJECT_KEY);
      return true;
    } catch {
      return false;
    }
  }

  function getActiveProjectId() {
    const storage = getStorage();
    if (!storage) return null;
    try {
      return storage.getItem(ACTIVE_PROJECT_KEY);
    } catch {
      return null;
    }
  }

  function saveProjectToLocal(project) {
    const normalized = normalizeProject(project);
    const storage = getStorage();
    if (!normalized || !storage) return false;
    normalized.updatedAt = new Date().toISOString();
    const projects = [
      normalized,
      ...getRecentProjects().filter((recent) => recent.id !== normalized.id)
    ].slice(0, MAX_RECENT_PROJECTS);

    while (projects.length) {
      try {
        storage.setItem(RECENT_PROJECTS_KEY, JSON.stringify(projects));
        return true;
      } catch (error) {
        if (error?.name !== 'QuotaExceededError' && error?.code !== 22) return false;
        if (projects.length === 1) return false;
        projects.pop();
      }
    }
    return false;
  }

  function getProjectFromLocal(id) {
    if (typeof id !== 'string' || !id) return null;
    return getRecentProjects().find((project) => project.id === id) || null;
  }

  function deleteProjectFromLocal(id) {
    if (typeof id !== 'string' || !id) return false;
    const storage = getStorage();
    if (!storage) return false;
    try {
      const projects = getRecentProjects().filter((project) => project.id !== id);
      storage.setItem(RECENT_PROJECTS_KEY, JSON.stringify(projects));
      if (getActiveProjectId() === id) setActiveProjectId(null);
      return true;
    } catch {
      return false;
    }
  }

  window.BlueprintStorage = Object.freeze({
    saveProjectToLocal,
    getRecentProjects,
    getProjectFromLocal,
    deleteProjectFromLocal,
    setActiveProjectId,
    getActiveProjectId
  });
})();
