import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { db, databaseClient } from '../db/knex.js';

const router = Router();
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_SOURCE_LENGTH = 1_000_000;

function validString(value, maximum, field, { required = false } = {}) {
  if (typeof value !== 'string' || value.length > maximum || (required && !value.trim())) {
    const error = new Error(`${field} must be ${required ? 'a non-empty ' : 'a '}string of at most ${maximum} characters.`);
    error.status = 400;
    throw error;
  }
  return value;
}

function sourceFields(body) {
  const html = validString(body.html_content ?? body.html ?? '', MAX_SOURCE_LENGTH, 'html_content');
  const css = validString(body.css_content ?? body.css ?? '', MAX_SOURCE_LENGTH, 'css_content');
  const js = validString(body.js_content ?? body.js ?? '', MAX_SOURCE_LENGTH, 'js_content');
  if (html.length + css.length + js.length > 2_500_000) {
    const error = new Error('Combined source content must not exceed 2.5 MB.');
    error.status = 413;
    throw error;
  }

  let tokens = body.theme_tokens_json ?? body.themeTokens ?? {};
  if (typeof tokens === 'string') {
    try {
      tokens = JSON.parse(tokens);
    } catch {
      const error = new Error('theme_tokens_json must contain valid JSON.');
      error.status = 400;
      throw error;
    }
  }
  if (tokens === null || Array.isArray(tokens) || typeof tokens !== 'object') {
    const error = new Error('theme_tokens_json must be a JSON object.');
    error.status = 400;
    throw error;
  }
  return { html, css, js, tokens };
}

function historyRow(projectId, version, actionLabel, fields) {
  return {
    id: randomUUID(),
    project_id: projectId,
    version_number: version,
    action_label: actionLabel,
    html_content: fields.html,
    css_content: fields.css,
    js_content: fields.js,
    theme_tokens_json: databaseClient === 'pg' ? fields.tokens : JSON.stringify(fields.tokens)
  };
}

function projectIdFrom(request, response, next) {
  if (!UUID_PATTERN.test(request.params.id)) {
    response.status(400).json({ error: 'Project id must be a valid UUID.' });
    return false;
  }
  return true;
}

router.post('/', async (request, response, next) => {
  try {
    const name = validString(request.body.name, 120, 'name', { required: true }).trim();
    const description = validString(request.body.description ?? '', 5000, 'description');
    const templateId = request.body.active_template_id ?? null;
    if (templateId !== null && (!Number.isInteger(templateId) || templateId < 1)) {
      return response.status(400).json({ error: 'active_template_id must be a positive integer or null.' });
    }
    if (templateId !== null) {
      const template = await db('PROMPT_TEMPLATES').where({ id: templateId }).first('id');
      if (!template) {
        return response.status(400).json({ error: 'active_template_id does not identify a prompt template.' });
      }
    }
    const fields = sourceFields(request.body);
    const id = randomUUID();
    const project = await db.transaction(async (transaction) => {
      const [created] = await transaction('PROJECTS')
        .insert({ id, name, description, active_template_id: templateId })
        .returning('*');
      const [snapshot] = await transaction('PROJECT_HISTORY')
        .insert(historyRow(id, 1, 'Project created', fields))
        .returning('*');
      return { ...created, latest_snapshot: snapshot };
    });
    return response.status(201).json(project);
  } catch (error) {
    return next(error);
  }
});

router.get('/:id', async (request, response, next) => {
  if (!projectIdFrom(request, response, next)) return;
  try {
    const project = await db('PROJECTS').where({ id: request.params.id }).first();
    if (!project) return response.status(404).json({ error: 'Project not found.' });
    const latestSnapshot = await db('PROJECT_HISTORY')
      .where({ project_id: project.id })
      .orderBy('version_number', 'desc')
      .first();
    return response.json({ ...project, latest_snapshot: latestSnapshot ?? null });
  } catch (error) {
    return next(error);
  }
});

router.post('/:id/snapshots', async (request, response, next) => {
  if (!projectIdFrom(request, response, next)) return;
  try {
    const fields = sourceFields(request.body);
    const actionLabel = validString(request.body.action_label ?? 'Snapshot', 120, 'action_label', { required: true });
    const snapshot = await db.transaction(async (transaction) => {
      const projectQuery = transaction('PROJECTS').where({ id: request.params.id }).first('id');
      if (databaseClient === 'pg') projectQuery.forUpdate();
      const project = await projectQuery;
      if (!project) {
        const error = new Error('Project not found.');
        error.status = 404;
        throw error;
      }

      const latest = await transaction('PROJECT_HISTORY')
        .where({ project_id: request.params.id })
        .max({ version: 'version_number' })
        .first();
      const nextVersion = Number(latest?.version ?? 0) + 1;
      const [saved] = await transaction('PROJECT_HISTORY')
        .insert(historyRow(request.params.id, nextVersion, actionLabel, fields))
        .returning('*');
      await transaction('PROJECTS')
        .where({ id: request.params.id })
        .update({ updated_at: transaction.fn.now() });
      return saved;
    });
    return response.status(201).json(snapshot);
  } catch (error) {
    return next(error);
  }
});

export default router;
