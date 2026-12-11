import { Router } from 'express';
import { db } from '../db/knex.js';

const router = Router();

router.get('/', async (request, response, next) => {
  try {
    const templates = await db('PROMPT_TEMPLATES')
      .select('id', 'title', 'category', 'prompt_text')
      .where({ is_system_template: true })
      .orderBy('id', 'asc');
    return response.json(templates);
  } catch (error) {
    return next(error);
  }
});

export default router;
