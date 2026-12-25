# Release preparation

## Build and run

Build each repository independently using the Node.js version supported by its installed dependencies. Run the following commands from each repository root in the intended build environment.

```text
npm ci
npm run typecheck
npm run lint
npm test
npm run build
npm start
```

The server and client are separate processes. Configure their deployment environments using the respective `.env.example` files as references. The client needs the reachable API base URL. The server needs the application configuration and a MongoDB connection. Provider integrations require separately configured provider accounts and remain subject to live verification.

## Verification status

The local automated checks cover compilation, linting, tests and production builds. They do not establish live provider operation, deployed availability or authenticated browser behavior. Check `/api/health` and `/api/health/ready` against the deployed server once a deployment exists. Verify reporting against representative data in a dedicated test environment.

## Submission checklist

| Item | Status |
| --- | --- |
| Client repository URL | Not verified |
| Server repository URL | Not verified |
| Frontend deployment URL | Not available in this workspace |
| Backend deployment URL | Not available in this workspace |
| API reference | `05-api-specification.md` and `13-phase-8-reporting.md` |
| Demonstration access | Not provisioned or verified in this work |
| Provider verification | Pending external setup and testing |

No hosting provider was selected or deployed during this work. Record verified URLs and demonstration instructions only after the owner has prepared the corresponding environments.
