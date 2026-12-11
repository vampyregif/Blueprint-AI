import { Router } from 'express';
import { createExportArchive } from '../services/exporter.js';

const router = Router();

router.post('/', (request, response, next) => {
  const { html, css, js } = request.body ?? {};
  for (const [field, value] of Object.entries({ html, css, js })) {
    if (typeof value !== 'string') {
      return response.status(400).json({ error: `${field} must be a string.` });
    }
    if (value.length > 1_000_000) {
      return response.status(413).json({ error: `${field} must not exceed 1 MB.` });
    }
  }

  try {
    createExportArchive({ html, css, js }, response);
  } catch (error) {
    next(error);
  }
});

export default router;
