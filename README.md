# Smart Waste Server

The Express and TypeScript backend serves the Smart Waste Collection & Recycling Platform. MongoDB stores application records through Mongoose. The separate Next.js client consumes the API.

## Local development

Use `.env.example` as the reference for local configuration. Configure a MongoDB instance for the application before starting the server. Run `npm install`, then `npm run dev`. The health endpoints are `/api/health` and `/api/health/ready` on the configured server base URL.

## Checks and production build

Run `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build`. Tests compile the server before running. After building, `npm start` runs the compiled application.

## Platform reporting

`GET /api/v1/admin/analytics` accepts optional inclusive `from` and `to` calendar dates in `YYYY-MM-DD` format. The default is the most recent 365 days and the maximum is 366 days. Dates use Asia/Dhaka.

Request counts use submission dates, collected weights use collection dates, completions use status-history dates, and revenue uses recorded verification dates. Revenue includes only `PAID` BDT attempts with a verification timestamp and deduplicates transaction and request references. Recycling totals use processed dates; pending counts use creation dates. Platform entity counts are current totals, independent of the selected period. Category labels come from saved request snapshots. Area and center labels use current names when available.

The reporting indexes declared in the models are not created automatically. Review the indexes and existing data in a staging environment before deploying additive indexes. No migration or index creation is performed by the reporting endpoint.

## Documentation

Shared planning and implementation notes are in `docs/project-blueprint/`. See `13-phase-8-reporting.md` for reporting limitations and verification status. Live provider, database and deployment verification require a configured environment.
