# Smart Waste Collection & Recycling Platform — Phase 3 Decisions

## 1. Scope and decision status

This document plans Phase 3. It creates no application behavior. The Project Owner reports Phase 1 and Phase 2 approved and has approved the five business decisions below. The blueprint remains the source for business scope, and the current repositories establish what already exists.

The labels distinguish the decision state.

| Label | Meaning |
| --- | --- |
| Confirmed | Explicit project requirement or existing implementation fact |
| Approved | Business decision explicitly approved by the Project Owner |
| Recommended | Proposed implementation choice requiring Project Owner confirmation |
| Open | No decision is established, or a separate technical review is outstanding |

Authentication, OAuth, authorization, Admin initialization and payment security design require separate qualified review. This document records their existence and approval dependencies. It does not supply or verify their technical designs. The related portions of the requested decision finalization remain open.

## 2. Repository findings

| Area | Current evidence | Planning consequence |
| --- | --- | --- |
| Client | Next.js App Router, TypeScript, Tailwind, Shadcn components, shared UI and a responsive workspace shell | Extend the existing components and navigation in later approved steps |
| Routes | Preview workspaces use /admin, /operator and /customer | The approved dashboard destinations are /admin/dashboard, /operator/dashboard and /dashboard. The route mapping below preserves the previews during integration |
| API client | Native fetch utilities and typed health responses exist; the development connection page is separate from workspace navigation | Reuse the API layer for future business views. Health currently uses /api/health and /api/health/ready |
| Server | Express and TypeScript foundation with Mongoose connection management and health routes | Business collections and routes remain unimplemented. Startup currently waits for a database connection |
| API contract | The blueprint proposes /api/v1 for business routes | Retain the existing health paths and treat the business prefix as a proposed contract to confirm |
| Dependencies | Client package manifest includes Next.js, React, Tailwind, Shadcn-related packages and Zod. Framer Motion, React Hook Form and Recharts are not listed. The server manifest includes Express, Mongoose and Zod. Better Auth is not listed | The confirmed stack remains the target. No dependencies were changed in this planning step |
| TypeScript and configuration | Client uses bundler resolution and the @ path alias. Server uses NodeNext with a separate build configuration. The client has a public API base setting and the server validates its environment | Preserve these conventions and existing local configuration |

The Project Owner reports that Phase 2 verified API availability, connected MongoDB readiness and browser-to-backend communication. These are recorded as successful Phase 2 checks. A previous review observed a failed connection in its own run. The owner-reported successful verification supersedes that result for Phase 2 approval. No live connection was tested in this documentation revision.

## 3. Business decisions

### Currency and fees

**Confirmed** — The backend calculates the estimate from estimated kg and the final fee from actual kg. Both use the category unit prices saved at request submission. Later catalog changes do not alter those snapshots.

**Approved** — Use BDT as the single platform currency. Monetary values have two decimal places. Apply ROUND_HALF_UP once to the final total for estimates and final fees. [SSLCommerz integration documentation](https://developer.sslcommerz.com/doc/v4/)

**Implementation** — Keep price and fee values as MongoDB Decimal128 and expose decimal strings in API responses. With prices in paisa and weights in grams, integer arithmetic retains the exact intermediate sum. Round the sum once to the nearest paisa using ROUND_HALF_UP. Store the currency with each request.

For example, 1.250 kg × 12.30 BDT/kg plus 0.125 kg × 8.00 BDT/kg gives 16.375 BDT before rounding and 16.38 BDT after ROUND_HALF_UP. Do not round each category subtotal independently.

MongoDB documents Decimal128 for exact decimal monetary values. [MongoDB monetary data](https://www.mongodb.com/docs/manual/tutorial/model-monetary-data/)

**Open** — SSLCommerz's published v4 page lists a BDT transaction range of 10.00–500000.00. Confirm the applicable merchant limits and decide how to handle a fee outside them. No minimum fee or automatic adjustment is assumed. [SSLCommerz integration documentation](https://developer.sslcommerz.com/doc/v4/)

### Weight and recycling

**Confirmed** — Estimated and actual quantities are separate. For each selected category, recyclable kg plus non-recyclable kg must equal actual collected kg. All selected categories must be processed before completion.

**Approved** — Weight precision is three decimal places in kg, representing whole grams. Each category's recyclable and non-recyclable quantities must sum to its actual collected weight at that precision.

**Implementation recommendation** — Require positive estimates and a positive total actual weight. Reject extra decimal places and negative values rather than silently rounding input. Compare the recycling split in whole grams and reject a mismatch. Store Decimal128 values and return decimal strings. Allowing zero actual weight for an individual category remains a proposal.

**Open** — Confirm the individual-category zero-weight rule and practical upper limits. Decide when pending recycling records are created and whether processed entries can be edited.

### Pickup dates and slots

**Approved** — Use Asia/Dhaka as the application scheduling time zone. Interpret pickup dates and slot times in that zone. Keep event timestamps in UTC and distinguish them from local pickup calendar dates.

**Implementation** — Exchange pickup calendar dates as YYYY-MM-DD and slot identifiers separately. Store the local date as a UTC midnight marker and read its calendar portion without local-time conversion. Convert a local date and slot to an instant when an instant is required.

**Approved** — The Asia/Dhaka slots are MORNING 09:00–12:00, AFTERNOON 12:00–15:00 and EVENING 15:00–18:00. Validate preferred dates against the current Dhaka calendar date. The implementation rejects past dates and supports explicit booking bounds when supplied.

**Open** — Confirm any booking horizon or additional same-day rules and how reassignment affects an existing schedule. Confirm Admin cancellation and rejection transitions after approval or scheduling.

### Recycling centers

**Approved** — Admin manages recycling centers through create, view, update, activate and deactivate operations. Operators may select an active center where applicable. Historical recycling records retain their center references. A referenced center must never be destructively deleted.

**Implementation implications** — Store the active state on each center. Include inactive centers in the Admin management view and exclude them from new selections. Deactivation leaves existing recycling records and their center references intact. Use the active-center list for Operator selection.

**Open** — Destructive deletion of unreferenced centers was not specified. The planned operations use deactivation and do not include a delete endpoint.

### Payment outcomes

**Confirmed** — Keep request status separate from request-level payment status. The latter has exactly UNPAID, PENDING, PAID and FAILED. Retain individual attempts, allow retries, and permit only one successful payment per request. Only a verified successful outcome may mark the request paid.

**Recommended** — Use separate attempt outcomes PENDING, PAID, FAILED and CANCELLED. This revises the earlier proposed SUCCEEDED label in [04](04-database-schema.md) and [06](06-workflow-and-status.md). Align those documents when the vocabulary is confirmed. A failed attempt leaves the request awaiting payment with payment status FAILED. A cancelled attempt leaves it awaiting payment with payment status UNPAID. A retry creates a new attempt and moves the request-level payment status to PENDING. These mappings assume no successful or other pending attempt already exists.

SSLCommerz documentation describes SUCCESS, FAILED and CANCEL return outcomes and uses VALID, FAILED and CANCELLED in its IPN discussion. Provider terms vary by context. The application attempt outcomes above are proposed labels and are distinct from request-level payment status. The exact provider mapping remains unconfirmed. [SSLCommerz developer documentation](https://developer.sslcommerz.com/docs.html)

**Open** — Confirm the attempt vocabulary and cancellation mapping. The provider contract and payment-security handling, including risk-level decisions, require separate technical review. No callback field contract or concurrency mechanism is finalized here.

## 4. Data and interface consistency

- Retain the schema's category and price snapshots, estimated and actual quantities, distinct request and payment statuses, and per-category recycling records.
- Use the workflow in [06](06-workflow-and-status.md) for the normal request sequence. Ambiguous transitions remain open until the owner confirms them.
- Keep API values and stored quantities consistent. Proposed decimal strings avoid loss of precision in JSON. Validate business ranges and required fields on the backend and show corresponding form feedback.
- Preserve historical records when categories, areas, Operators or centers are deactivated as specified in [04](04-database-schema.md). Confirm any deletion behavior that the source leaves open.
- Use stored records for dashboard values and reporting. Confirm the date basis for monthly series and the definition of center performance.
- Preserve the strict $0 Gemini Free Tier constraint. No paid fallback is planned, and guidance must not invent platform records, payment data, collection status or statistics.

### Dashboard routes

**Approved** — The canonical landing pages are /dashboard for Customer, /operator/dashboard for Operator and /admin/dashboard for Admin. They match the assignment routes recorded in [01](01-requirements.md) and [03](03-role-permissions.md).

The compatibility mapping below is proposed for Step 8. Preserve the existing workspace links until the canonical pages are available, then redirect the old landing and Customer paths. Preserve query parameters when redirecting.

| Phase 2 route | Phase 3 destination | Treatment |
| --- | --- | --- |
| /admin | /admin/dashboard | Redirect |
| /admin/requests | /admin/requests | Preserve |
| /admin/customers | /admin/customers | Preserve as a view within the approved business scope |
| /admin/operators | /admin/operators | Preserve |
| /admin/categories | /admin/categories | Preserve |
| /admin/pricing | /admin/pricing | Preserve as a category-price view |
| /admin/areas | /admin/areas | Preserve |
| /admin/recycling-centers | /admin/recycling-centers | Preserve and implement the approved center management view |
| /admin/reports | /admin/reports | Preserve |
| /operator | /operator/dashboard | Redirect |
| /operator/requests | /operator/requests | Preserve |
| /operator/schedule | /operator/schedule | Preserve as an assigned-work view |
| /operator/history | /operator/history | Preserve as a collection-history view |
| /customer | /dashboard | Redirect |
| /customer/request-pickup | /dashboard/request-pickup | Redirect |
| /customer/requests | /dashboard/requests | Redirect |
| /customer/payments | /dashboard/payments | Redirect |
| /customer/recycling | /dashboard/recycling | Redirect to the proposed summary view |

The blueprint also calls for /dashboard/requests/[id], /dashboard/profile and /operator/recycling. Add these during frontend integration. The Customer recycling summary route and other convenience views are proposed presentations of existing business scope. No application routes change in this revision.

## 5. Identity and technical review dependencies

The blueprint requires Better Auth, its MongoDB adapter, email/password and Google login, session handling, JWT integration with Express, three roles and resource ownership. The approved architecture does not establish the implementation details.

| Decision | Status |
| --- | --- |
| Better Auth placement, adapter, session and Express integration | Open. Official documentation and a separate technical review are required. No mechanism is selected here |
| Google login configuration and callback requirements | Open. Provider setup and environment values are unverified. No credentials are included |
| Initial Admin creation and Operator account setup | Open. The source requires initial Admin setup and Admin-created Operators. The setup procedure requires separate review |
| Authorization, ownership, sensitive configuration and payment consistency | Open for separate technical review. Business outcomes remain defined in [03](03-role-permissions.md), [04](04-database-schema.md) and [06](06-workflow-and-status.md) |

No token format, provider endpoint, plugin, credential value or security procedure is established by this document. The requested official Better Auth documentation verification was not completed. [Better Auth documentation](https://www.better-auth.com/docs)

## 6. Approval register

| Decision | Owner or dependency | Needed before |
| --- | --- | --- |
| Gateway amount limits | Project Owner | Payment model decisions |
| Individual-category zero handling and upper limits | Project Owner | Quantity schema and forms |
| Booking horizon, additional same-day rules and reassignment behavior | Project Owner | Scheduling workflow |
| Deletion of unreferenced centers, if needed | Project Owner | Any additional center operations |
| Cancellation mapping and ambiguous transitions | Project Owner | Payment and workflow implementation |
| Identity, Google login, Admin setup and payment technical design | Separate technical review and owner approval | Relevant implementation prompts |
| Reporting definitions, notifications and image limits | Project Owner | Affected APIs and UI |
| Submission repository links | Project Owner | Final submission |

The six-prompt sequence and acceptance conditions are in [10-phase-3-execution-plan.md](10-phase-3-execution-plan.md). Existing Phase 1 documents retain their historical decisions.

### Steps 7 and 8 implementation assumptions

Rejection currently applies to REQUESTED. Reassignment in SCHEDULED retains the existing schedule. Confirm whether reassignment should require a new schedule and whether rejection should be available after approval. Individual actual weights may be zero when the total is positive. These choices remain subject to owner review.

The client can review a local pickup draft. Protected operations and live workspace data remain deferred. Live MongoDB transaction behavior has not been verified for the new workflow.

### Latest verification

Internal scheduling, collection and cancellation persistence uses the existing
versioned request updates. No protected routes or identity integration were
added. The built server could not connect to MongoDB in this environment, so
live persistence and transactions remain unverified. Browser checks confirmed
the catalog retry display, draft validation and unavailable request history.
