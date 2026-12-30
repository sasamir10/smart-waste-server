# Smart Waste Server

The Express and TypeScript backend serves the Smart Waste Collection & Recycling Platform. MongoDB stores application records through Mongoose. The separate Next.js client consumes the API.

## Local development

Use `.env.example` as the reference for local configuration. Configure a MongoDB instance for the application before starting the server. Run `npm install`, then `npm run dev`. The health endpoints are `/api/health` and `/api/health/ready` on the configured server base URL.

## Google OAuth

Configure `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET`, and `CLIENT_ORIGIN`. Register the Google callback as `<BETTER_AUTH_URL>/api/auth/callback/google` and the client callback as `<CLIENT_ORIGIN>/auth/callback`. Set `NEXT_PUBLIC_GOOGLE_LOGIN_ENABLED=true` when both server credentials are active. Better Auth requires verified local email ownership before implicit duplicate-email linking. New identities receive the `CUSTOMER` profile only; privileged profiles require separate bootstrap or operator provisioning.

## Demo provisioning

Create the three Better Auth identities through the normal email/password sign-up flow or through verified Google sign-in. Set `DEMO_ADMIN_IDENTITY_ID`, `DEMO_OPERATOR_IDENTITY_ID`, and `DEMO_CUSTOMER_IDENTITY_ID` plus optional profile phones, then run `npm run demo:provision-profiles`. The script is idempotent but never creates passwords or public privileged accounts. Use `npm run auth:bootstrap-admin -- <admin-identity-id>` for the one-time initial Admin bootstrap.

## Checks and production build

Run `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build`. Tests compile the server before running. After building, `npm start` runs the compiled application.

## Render deployment

When deploying with `NODE_ENV=production`, `npm install` and `npm ci` omit `devDependencies` (including `typescript`, `@types/express`, `@types/cors`, and `@types/node`) unless `--include=dev` is passed.

- **Root Directory**: `smart-waste-server`
- **Build Command**: `npm ci --include=dev && npm run build`
- **Start Command**: `npm start` (ensure `npm run auth:ensure-profile-index` has been run against the target MongoDB database before first start)

## Platform reporting

`GET /api/v1/admin/analytics` accepts optional inclusive `from` and `to` calendar dates in `YYYY-MM-DD` format. The default is the most recent 365 days and the maximum is 366 days. Dates use Asia/Dhaka.

Request counts use submission dates, collected weights use collection dates, completions use status-history dates, and revenue uses recorded verification dates. Revenue includes only `PAID` BDT attempts with a verification timestamp and deduplicates transaction and request references. Recycling totals use processed dates; pending counts use creation dates. Platform entity counts are current totals, independent of the selected period. Category labels come from saved request snapshots. Area and center labels use current names when available.

The reporting indexes declared in the models are not created automatically. Review the indexes and existing data in a staging environment before deploying additive indexes. No migration or index creation is performed by the reporting endpoint.

## Documentation

Shared planning and implementation notes are in `docs/project-blueprint/`. See `13-phase-8-reporting.md` for reporting limitations and verification status. Live provider, database and deployment verification require a configured environment.
