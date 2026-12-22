# Smart Waste Server

Express and TypeScript backend foundation for the Smart Waste Collection & Recycling Platform.

## Local development

Run `npm install`, then `npm run dev`. The health endpoint is available at `http://localhost:5000/api/health` with the default port. The example environment file documents the available settings. The client origin is parsed and has not been applied to CORS.

## Checks and production build

Run `npm run typecheck`, `npm run lint`, and `npm run format:check` for checks. Run `npm run build` to compile TypeScript into `dist/`, then `npm start` to run the compiled server.

The shared planning documents remain in `docs/project-blueprint/`.
