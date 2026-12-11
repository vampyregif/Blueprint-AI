# BlueprintAI Repository Guidance

## Architecture

- This repository is a Node.js 20+ Express web application with a static HTML/CSS/JavaScript SPA in `public/`.
- The server entry point is `server/index.js`; project APIs and persistence live under `server/`.
- PostgreSQL is used when `DATABASE_URL` is configured; SQLite is the local-development default.
- The browser canvas is an HTML iframe using `window.postMessage`; the code workspace uses Monaco.
- Keep secrets in environment variables. Never commit `.env` files or log credentials.

## Structural AI and export

- AI output is limited to semantic, accessible HTML and ARIA attributes. Do not generate inline CSS, style blocks, scripts, or CSS classes.
- Sanitize generated HTML on the server before returning it to the browser.
- Exported bundles must not contain preview IDs, overlay DOM, temporary styles, or editor scaffolding.

## UI conventions

- Keep the interface dark-only with the existing design tokens, tonal elevation, pill controls, and rounded bento surfaces.
- Do not add chat bubbles or conversational assistant panels.
- Use the existing SPA router, iframe bridge, inspector, and asset manager patterns before adding new abstractions.

## Validation

- Run `npm test` from the repository root after backend changes.
- Use `npm start` from the root to run the application locally.
