# BlueprintAI Web Architecture

BlueprintAI is a Node.js and Express web application. Express serves the SPA from `public/` and exposes JSON and streaming APIs under `/api`.

## Repository layout

- `server/index.js` loads environment configuration, runs database migrations, and starts Express.
- `server/db/` contains the Knex database configuration and migrations. PostgreSQL is selected through `DATABASE_URL`; local development defaults to SQLite.
- `server/routes/` contains project, template, export, and AI endpoints.
- `server/services/` contains the Gemini structural HTML client and clean ZIP exporter.
- `public/index.html`, `public/css/`, and `public/js/` implement the four-screen visual builder.

## Browser workspace

The SPA provides a landing launcher, live preview, code editor, and split view. The preview runs in a sandboxed iframe and communicates with the parent through `window.postMessage`. The Monaco editor retains source HTML, CSS, and JavaScript; ephemeral preview instrumentation is never written into source.

The inspector and asset library provide contextual structure controls, design tokens, transitions, and system icons. There is no chat UI.

## Structural AI

Gemini requests use `GEMINI_API_KEY` from the server environment. The system prompt limits output to semantic, accessible HTML. The server buffers generated content, sanitizes it, then streams progress and sanitized HTML events to the client. The sanitizer strips scripts, styles, classes, unsafe attributes, and dangerous URLs.

## Export

The export API creates a ZIP containing `index.html`, `styles.css`, and `script.js`. Before packaging, it removes ephemeral `data-bp-*` attributes and preview, overlay, and editor scaffolding while retaining project markup and asset references.

## Local commands

- `npm ci` installs dependencies.
- `npm start` starts the server at `http://localhost:3000` by default.
- `npm test` runs the backend and SPA tests.
- `npm run migrate` applies database migrations.
