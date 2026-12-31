# EcoLoop Backend API

A REST API for **EcoLoop**, a Smart Waste Collection & Recycling Platform. The backend uses Express 5, TypeScript, Mongoose/MongoDB, and Better Auth to manage role-based authentication (`ADMIN`, `OPERATOR`, `CUSTOMER`), waste collection lifecycles, exact decimal weight and BDT fee calculations, recycling reconciliation, SSLCommerz Sandbox payments, Cloudinary image uploads, persistent notifications, and Gemini AI waste guidance.

[![Node.js](https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Express](https://img.shields.io/badge/Express-000000?style=for-the-badge&logo=express&logoColor=white)](https://expressjs.com/)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![MongoDB](https://img.shields.io/badge/MongoDB-47A248?style=for-the-badge&logo=mongodb&logoColor=white)](https://www.mongodb.com/)
[![Mongoose](https://img.shields.io/badge/Mongoose-880000?style=for-the-badge&logo=mongoose&logoColor=white)](https://mongoosejs.com/)
[![Zod](https://img.shields.io/badge/Zod-3E67B1?style=for-the-badge&logo=zod&logoColor=white)](https://zod.dev/)

**Live API:** [EcoLoop Readiness Endpoint](https://smart-waste-server-mu5n.onrender.com/api/health/ready)  
**Client Repository:** [smart-waste-client](https://github.com/sasamir10/smart-waste-client)

## Table of Contents

- [Features](#features)
- [Tech Stack](#tech-stack)
- [Getting Started](#getting-started)
- [Project Structure](#project-structure)
- [Data & Routing](#data--routing)
- [API Integration](#api-integration)
- [Testing](#testing)
- [Author](#author)

## Features

### Authentication, RBAC & Provisioning

- **Better Auth + JWT Verification:** Hosts Better Auth (`/api/auth/*`) with email/password, Google OAuth, and the JWT plugin (`EdDSA`/`Ed25519`, 5-minute API tokens), while protected `/api/v1/*` routes verify bearer JWTs via `jose` against local JWKS.
- **Role-Based Access Control:** Enforces `ADMIN`, `OPERATOR`, and `CUSTOMER` roles using `UserProfile` records re-read on every request (`isActive` must be `true`).
- **Secure Admin & Operator Provisioning:** Public registration creates `CUSTOMER` profiles only. Initial `ADMIN` provisioning uses the one-time `npm run auth:bootstrap-admin` CLI lock; `OPERATOR` accounts are provisioned exclusively by `ADMIN` via `POST /api/v1/admin/operators` with transactional profile creation and rollback compensation.

### Collection Lifecycle & Precision Arithmetic

- **Multi-Category Pickup Requests:** Customers submit requests with active waste categories, estimated kg weights (3 decimal places), active service area, `Asia/Dhaka` pickup date, and time slot (`MORNING`, `AFTERNOON`, `EVENING`).
- **Strict State Machine & Optimistic Concurrency:** Enforces transitions across `REQUESTED` → `APPROVED` → `SCHEDULED` → `COLLECTED` → `AWAITING_PAYMENT` → `PAID` → `COMPLETED` (plus `REJECTED` and `CANCELLED`) using document `__v` / `If-Match` version checks.
- **Exact Fee & Weight Math:** Stores weights and monetary values in MongoDB `Decimal128` (`0.001` kg precision, `0.01` BDT precision with `ROUND_HALF_UP` applied once after summing).

### Payments, Recycling, Notifications, AI & Uploads

- **SSLCommerz Sandbox Payments:** Creates payment sessions, verifies callbacks (`success`, `fail`, `cancel`, `ipn`) server-side via SSLCommerz `validationserverAPI.php` and `merchantTransIDvalidationAPI.php`, prevents concurrent active/duplicate `PAID` records, and redirects browser callbacks back to `CLIENT_ORIGIN`.
- **Recycling Reconciliation:** Enforces `recyclableKg + nonRecyclableKg = actualKg` in integer grams per category, requires every collected category to be `PROCESSED` with an active recycling center before `COMPLETED`, and blocks edits after completion.
- **Notifications, Cloudinary & Gemini:** Deduplicated MongoDB notifications (`dedupeKey` partial unique index), authenticated Cloudinary image uploads (magic-byte + 5 MB validation + orphan cleanup), and bounded multi-turn Gemini (`gemini-3.5-flash-lite`) waste guidance with English/Bengali topic filtering.

## Tech Stack

- **Runtime:** Node.js
- **Framework:** Express 5
- **Language:** TypeScript 6
- **Database:** MongoDB Atlas / MongoDB replica set with Mongoose 9 (`Decimal128`, transactions, aggregation pipelines)
- **Authentication:** Better Auth 1.7 (`@better-auth/mongo-adapter`, `jwt` plugin) + `jose` JWKS verification
- **Validation:** Zod 4
- **External SDKs & APIs:** `@google/genai` (Gemini Free Tier), Cloudinary REST API, SSLCommerz v4 Sandbox API
- **Development Tools:** `tsx`, ESLint 9, Prettier, Node.js test runner (`node --test`)

## Getting Started

### Prerequisites

- Node.js (Node 20+ / Node 24) and npm
- A MongoDB deployment supporting multi-document transactions (MongoDB Atlas or local replica set)
- Optional provider credentials for Google OAuth, SSLCommerz Sandbox, Gemini API, and Cloudinary

### Installation

Clone the repository and install dependencies:

```bash
git clone https://github.com/sasamir10/smart-waste-server.git
cd smart-waste-server
npm install
```

Create a local environment file from `.env.example`:

```powershell
Copy-Item .env.example .env
```

Ensure the `userProfiles` collection and required indexes exist before starting the server:

```bash
npm run auth:ensure-profile-index
```

### Environment Variables

| Variable                                                                 | Required     | Description                                                                                           |
| ------------------------------------------------------------------------ | ------------ | ----------------------------------------------------------------------------------------------------- |
| `PORT`                                                                   | No           | HTTP port (`1–65535`). Defaults to `5000`.                                                            |
| `NODE_ENV`                                                               | No           | `development`, `test`, or `production`. Defaults to `development`.                                    |
| `CLIENT_ORIGIN`                                                          | Yes          | Allowed frontend origin. Defaults to `http://localhost:3000`; must use `https://` in production.      |
| `MONGODB_URI`                                                            | Yes          | MongoDB connection string (`mongodb://` or `mongodb+srv://`) supporting transactions.                 |
| `BETTER_AUTH_URL`                                                        | Yes for Auth | Server origin URL (no path/query/hash). Must use `https://` in production.                            |
| `BETTER_AUTH_SECRET`                                                     | Yes for Auth | Signing secret (at least 32 characters).                                                              |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`                              | Optional     | Must be set together to enable Google OAuth.                                                          |
| `SSLCOMMERZ_STORE_ID` / `SSLCOMMERZ_STORE_PASSWORD`                      | Optional     | SSLCommerz store credentials; payment initiation returns `503` if unset.                              |
| `SSLCOMMERZ_BASE_URL`                                                    | No           | Defaults to `https://sandbox.sslcommerz.com`.                                                         |
| `SSLCOMMERZ_SUCCESS_URL` / `_FAIL_URL` / `_CANCEL_URL` / `_IPN_URL`      | No           | Optional callback overrides. Default to `${BETTER_AUTH_URL}/api/v1/payments/callback/...` and `/ipn`. |
| `GEMINI_API_KEY` / `GEMINI_MODEL`                                        | Optional     | Gemini API key; `GEMINI_MODEL` defaults to and only permits `gemini-3.5-flash-lite`.                  |
| `CLOUDINARY_CLOUD_NAME` / `CLOUDINARY_API_KEY` / `CLOUDINARY_API_SECRET` | Optional     | Cloudinary credentials; upload endpoint returns `503` if unset.                                       |

**Environment variable notes:**

- For Google OAuth, register `${BETTER_AUTH_URL}/api/auth/callback/google` as the authorized redirect URI (e.g. `http://localhost:5000/api/auth/callback/google` in development, or `https://smart-waste-server-mu5n.onrender.com/api/auth/callback/google` in production).
- In production, `session_token` and OAuth `state` cookies are configured with `sameSite: "none"` and `secure: true` for cross-origin Vercel ↔ Render requests.
- To provision the initial Admin in production, run `npm run auth:bootstrap-admin -- <better-auth-user-object-id>` against a verified Better Auth user.

### Run Locally

Start the development server with watch mode:

```bash
npm run dev
```

Verify readiness at:

```text
http://localhost:5000/api/health/ready
```

## Project Structure

```text
smart-waste-server/
├── src/
│   ├── auth/                       # Better Auth instance, MongoDB auth client, profile index bootstrap
│   ├── config/                     # Zod env validation (env.ts) and Asia/Dhaka pickup slot definitions
│   ├── database/                   # Mongoose connection and startup index/collection validation
│   ├── errors/                     # BusinessError HTTP error class
│   ├── middleware/                 # JWT/profile authentication, RBAC, 404, and centralized error handler
│   ├── models/                     # Mongoose schemas and indexes (8 domain models + Decimal128 helpers)
│   ├── routes/                     # Express routers mounted under /api
│   ├── scripts/                    # CLI maintenance scripts (profile index, admin bootstrap, backfills)
│   ├── services/                   # Transactional business logic, payments, recycling, AI, uploads, notifications
│   ├── utils/                      # Asia/Dhaka pickup schedule utilities
│   ├── validators/                 # Zod request schemas
│   ├── app.ts                      # Express app, CORS, Better Auth handler, body parsers, /api router
│   └── server.ts                   # Startup sequence and graceful shutdown
├── tests/                          # Node.js test suites (.test.mjs)
├── .env.example                    # Environment variable template
├── eslint.config.mjs               # ESLint configuration
├── package.json                    # Dependencies and scripts
├── tsconfig.json                   # TypeScript typecheck configuration
└── tsconfig.build.json             # Production build configuration
```

## Data & Routing

### MongoDB Models and Collections

| Model                    | Collection           | Purpose & Key Indexes                                                                                                                                                                                                 |
| ------------------------ | -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `UserProfileModel`       | `userProfiles`       | Maps Better Auth `identityId` (unique) to `role` (`ADMIN`, `OPERATOR`, `CUSTOMER`), `phone`, `image`, and `isActive` (`{ role: 1, isActive: 1 }`).                                                                    |
| `WasteCategoryModel`     | `wasteCategories`    | Waste types, `unitPricePerKg` (`Decimal128`), `isActive`, and `image` (`{ name: 1 }` unique, `{ isActive: 1, name: 1 }`).                                                                                             |
| `CollectionAreaModel`    | `collectionAreas`    | Supported pickup areas (`{ name: 1 }` unique, `{ isActive: 1, name: 1 }`).                                                                                                                                            |
| `RecyclingCenterModel`   | `recyclingCenters`   | Active/inactive recycling facilities (`{ name: 1 }` unique, `{ isActive: 1, name: 1 }`).                                                                                                                              |
| `CollectionRequestModel` | `collectionRequests` | Pickup requests, category snapshots (`Decimal128` weights/prices), `estimatedFee`, `finalFee`, `requestStatus`, `paymentStatus`, `statusHistory` (`requestNumber` unique, customer/operator/status/schedule indexes). |
| `PaymentModel`           | `payments`           | Payment attempts per request (`transactionId` unique, partial unique `{ requestId: 1 }` where `status: "PAID"`).                                                                                                      |
| `RecyclingRecordModel`   | `recyclingRecords`   | Per-category `actualKg`, `recyclableKg`, `nonRecyclableKg`, `centerId`, `processingStatus`, `evidenceImages` (unique `{ requestId: 1, categoryId: 1 }`).                                                              |
| `NotificationModel`      | `notifications`      | Persistent recipient notifications (`{ recipientId: 1, createdAt: -1 }`, partial unique `{ recipientId: 1, dedupeKey: 1 }` when `dedupeKey` exists).                                                                  |

### API Routes

All routes below are mounted under `/api` (Better Auth is mounted at `/api/auth/*`).

| Method                           | Endpoint                                                                                                                                     | Purpose                                                                                            | Access                  |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ----------------------- |
| `GET`                            | `/api/health`, `/api/health/ready`                                                                                                           | Liveness and MongoDB readiness status                                                              | Public                  |
| `GET`                            | `/api/v1/categories`, `/api/v1/categories/:id`                                                                                               | List active waste categories and category details                                                  | Public                  |
| `GET`, `POST`, `PATCH`           | `/api/v1/me/profile`                                                                                                                         | Read, create Customer profile, or update Customer phone                                            | Authenticated           |
| `GET`, `POST`                    | `/api/v1/me/notifications*`                                                                                                                  | List notifications, mark one read, or mark all read                                                | Authenticated           |
| `POST`                           | `/api/v1/assistant/waste`                                                                                                                    | Multi-turn Gemini waste/recycling assistant                                                        | Authenticated           |
| `POST`                           | `/api/v1/uploads`                                                                                                                            | Upload validated images to Cloudinary                                                              | Authenticated + Profile |
| `GET`                            | `/api/v1/areas`                                                                                                                              | List active collection areas                                                                       | `CUSTOMER`              |
| `POST`, `GET`                    | `/api/v1/requests`, `/api/v1/me/requests`, `/api/v1/requests/:id`, `/api/v1/requests/:id/cancel`                                             | Submit, list, inspect (with recycling summary), and cancel own requests                            | `CUSTOMER`              |
| `POST`, `GET`                    | `/api/v1/me/payments/request/:id/initiate`, `/api/v1/me/payments`                                                                            | Initiate SSLCommerz checkout and list Customer payments                                            | `CUSTOMER`              |
| `POST`                           | `/api/v1/payments/ipn`, `/api/v1/payments/callback/success\|fail\|cancel`                                                                    | SSLCommerz server IPN and browser callback verification                                            | Provider / Public       |
| `GET`, `POST`                    | `/api/v1/operator/requests*`, `/api/v1/operator/recycling-centers`                                                                           | List assigned requests, schedule pickup, record actual weights                                     | `OPERATOR`              |
| `GET`, `POST`, `PATCH`           | `/api/v1/operator/recycling*`, `/api/v1/operator/requests/:id/recycling*`                                                                    | Create/edit/process recycling records and complete paid requests                                   | `OPERATOR`              |
| `GET`, `POST`, `PATCH`, `DELETE` | `/api/v1/admin/overview`, `/api/v1/admin/analytics`, `/api/v1/admin/categories*`, `/api/v1/admin/areas*`, `/api/v1/admin/recycling-centers*` | Platform KPIs, aggregation analytics, and master-data CRUD                                         | `ADMIN`                 |
| `GET`, `POST`                    | `/api/v1/admin/operators*`, `/api/v1/admin/requests*`, `/api/v1/admin/recycling*`, `/api/v1/admin/payments`                                  | Provision/toggle Operators, approve/reassign/reject/cancel requests, recycling & payment oversight | `ADMIN`                 |

### Business Rules & Workflow

- **Timezone & Slots:** Pickup dates are validated against `Asia/Dhaka` (`PICKUP_TIME_ZONE`) with slots `MORNING` (`09:00–12:00`), `AFTERNOON` (`12:00–15:00`), and `EVENING` (`15:00–18:00`).
- **Response & Error Format:** Success payloads return `{ data: ... }` (plus `meta` for paginated lists). Errors return `{ error: { code, message, fields? } }` via centralized `errorHandler`.

## API Integration

### External Services

| Service                                 | Purpose                                                               | Verification Scope                                                                     |
| --------------------------------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| MongoDB Atlas                           | Application collections, Better Auth store, and transactions          | Connected in production and verified via `/api/health/ready`                           |
| Google OAuth                            | Social sign-in via Better Auth                                        | Configured and verified in production                                                  |
| SSLCommerz Sandbox                      | Hosted payment sessions, server validation, and IPN/callbacks         | Sandbox flow implemented and tested; live merchant production payments are not enabled |
| Cloudinary                              | Authenticated image upload, MIME/magic-byte check, and orphan cleanup | Implemented; depends on Render provider credentials                                    |
| Google Gemini (`gemini-3.5-flash-lite`) | Free-tier waste/recycling assistant with English & Bengali filtering  | Implemented; depends on `GEMINI_API_KEY`                                               |

## Testing

Run the build and automated test suite:

```bash
npm test
```

Run TypeScript typechecking:

```bash
npm run typecheck
```

Run ESLint:

```bash
npm run lint
```

Create a production build and start the compiled server:

```bash
npm run build
npm start
```

The `tests/*.test.mjs` suites cover Mongoose model contracts and decimal validation, Better Auth boundaries and admin bootstrap, operator provisioning and authentication, request workflow transitions, payment reliability and SSLCommerz callback verification, operator recycling reconciliation and completion concurrency, Gemini validation/topic filtering, notification deduplication, Cloudinary upload authorization/diagnostics, and platform analytics.

## Author

**Sabbir Ahmed Samir**

- GitHub: [@sasamir10](https://github.com/sasamir10)
- LinkedIn: [Sabbir Ahmed Samir](https://linkedin.com/in/sabbirahmed10)
