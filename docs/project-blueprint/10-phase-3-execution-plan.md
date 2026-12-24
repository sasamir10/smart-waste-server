# Smart Waste Collection & Recycling Platform — Phase 3 Execution Plan

## 1. Scope

Phase 3 develops the approved business scope in two independent repositories. This document plans the work only. Step 1 ends with this plan and the [decision register](09-implementation-decisions.md). Subsequent prompts require explicit approval.

The eight steps are grouped into six prompts.

| Prompt | Steps | Outcome |
| --- | --- | --- |
| 1 | 1 — Implementation Planning and Decision Finalization | Decision register and execution plan |
| 2 | 2 — Database Models and Schema Implementation | Application data model |
| 3 | 3 — Authentication Integration and 4 — Role-Based Authorization and Security | Separately reviewed identity and access work |
| 4 | 5 — Admin and Master Data APIs | Catalog and management operations |
| 5 | 6 — Customer Collection Request System and 7 — Admin and Operator Request Workflow | Collection, payment, recycling and notification workflows |
| 6 | 8 — Frontend Integration and Phase 3 Final Audit | Integrated UI and final acceptance review |

The confirmed stack remains unchanged. No new repository, paid AI fallback or additional payment provider is planned.

## 2. Prerequisites

- The Project Owner has approved BDT, two-decimal monetary precision with total-level rounding, three-decimal kg, Asia/Dhaka and Admin-managed recycling centers. Apply these decisions in [09](09-implementation-decisions.md).
- Use the canonical dashboard paths and compatibility mapping in [09](09-implementation-decisions.md). Confirm the proposed business API prefix before implementing affected interfaces.
- The Project Owner reports successful Phase 2 API availability, connected MongoDB readiness and browser-to-backend communication. These are recorded as verified in Phase 2. Recheck the environment during later integration work.
- Obtain separate technical review for identity, authorization, Admin initialization and payment security decisions. Their implementation details are not finalized here.
- Confirm reporting definitions, image limits, notification behavior and outstanding transition rules before their respective work begins.
- Keep the Gemini integration on its Free Tier with a strict $0 budget. Any unavailable service must have an explicit unavailable state.

## 3. Prompt 1 — Step 1

**Scope** — Review the blueprint and current foundation, record decisions and plan the sequence.

**Deliverables** — This plan and [09-implementation-decisions.md](09-implementation-decisions.md).

**Dependencies** — Existing blueprint, current repository structure and Project Owner constraints.

**Verification** — Check that proposed business decisions match the schema and workflow, and that unresolved decisions are visible.

**Completion** — The five approved business decisions are recorded. The Project Owner reviews the remaining decisions needed for Step 2. Technical reviews remain outstanding as listed in the decision register.

## 4. Prompt 2 — Step 2

**Scope** — Implement the application data model for profiles, categories, areas, collection requests, payment attempts, recycling centers, recycling records and notifications. Keep identity-managed data distinct from application profiles. Center fields include name, optional location and active state. Recycling records retain their center references.

**Deliverables** — Mongoose application models, business field validation, relationships and model-level tests consistent with [04](04-database-schema.md) and the approved decisions in [09](09-implementation-decisions.md). Include saved category prices and separate estimated and actual quantities. Reconcile the proposed PAID attempt outcome with the earlier SUCCEEDED label before implementation.

**Dependencies** — Approved BDT, two-decimal monetary precision, ROUND_HALF_UP on the total, three-decimal kg and Asia/Dhaka scheduling with the approved slots. Confirm profile decisions and retention details as needed. Identity reference details remain dependent on separate review.

**Verification** — Check required fields, references, agreed numeric scales, status values, historical snapshots and per-category recycling totals. Check that deactivating a center preserves historical references. Exercise valid and invalid business records in a test environment.

**Completion** — Models match the approved schema and business invariants. Unresolved identity and payment design decisions are recorded as blockers for later work.

## 5. Prompt 3 — Steps 3 and 4

**Scope** — The agreed steps cover authentication integration and role-based authorization. Their technical design is outside this document and requires separate qualified review.

**Deliverables** — The reviewed identity and authorization work specified by that separate review, plus its acceptance record.

**Dependencies** — Approved identity architecture, Admin initialization and Google login decisions, and the application profile model.

**Verification** — Obtain the separate review and acceptance results for the required identity and access behavior before proceeding to role-specific features.

**Completion** — The Project Owner accepts the reviewed implementation. This planning document supplies no token, OAuth, permission or credential procedure.

## 6. Prompt 4 — Step 5

**Scope** — Admin and master data business APIs for categories, prices, collection areas, Operators and recycling centers. Admin creates, views, updates, activates and deactivates centers. Operators can select active centers. This approved scope supersedes the read-only center plan in [05](05-api-specification.md).

**Deliverables** — Business contracts and validation for the approved operations, matching list search, filtering, sorting and pagination conventions in [05](05-api-specification.md). Add center list, create, detail and update operations, including activation and deactivation. A proposed path is /api/v1/admin/recycling-centers with an identifier for detail and updates. Retain the active-center selection view. Include reporting definitions only after approval.

**Dependencies** — Approved data models, completed preceding review and catalog naming decisions. Admin management is the approved center data source. Reporting date boundaries and center performance measures must be decided before their reports.

**Verification** — Check catalog, area and center lifecycle behavior, historical references, list results and price changes against the agreed business cases. Confirm inactive centers are absent from new selections and remain visible in history. Compare any included report totals with stored test records.

**Completion** — Approved master data operations meet the blueprint and tests pass. Referenced centers cannot be destructively deleted. No center deletion operation is planned.

## 7. Prompt 5 — Steps 6 and 7

**Scope** — Customer request creation and history, Admin review and assignment, Operator scheduling and collection, backend fee calculation, SSLCommerz payment outcomes, recycling and notifications. Include the waste guidance assistant and Cloudinary image use where required by the blueprint.

**Deliverables** — Business APIs and tests for the approved workflows. Record distinct payment attempts and preserve historical prices. Keep attempt outcomes separate from request payment status, including cancellation and retry. Implement only approved transitions. Gemini remains Free Tier only, with no paid fallback or invented operational information.

**Dependencies** — Approved transition rules, fee and weight precision, pickup slots, provider decisions and separately reviewed payment handling. External service configuration is needed for live provider checks.

**Verification** — Check the normal workflow and approved alternatives, estimated and final fees, cancellation and retry outcomes, one successful payment per request, category-level recycling totals and completion conditions. Compare notifications with the recorded events.

**Completion** — Business tests pass for the approved scope. Report external services and any separately reviewed technical requirements accurately when live verification is unavailable.

## 8. Prompt 6 — Step 8

**Scope** — Connect the existing client layouts and shared components to the completed business APIs. Deliver public pages, role workspaces, forms, reporting, notifications, payment results and waste guidance chat required by the blueprint.

**Deliverables** — Responsive pages using the confirmed frontend stack, loading, empty and error states, real-data charts, and a Phase 3 final review.

**Dependencies** — Stable API contracts, the approved product routes, available test data and external service configuration. Use the Phase 2 verified foundation and recheck live behavior in the integration environment.

**Verification** — Run TypeScript, ESLint and builds in both repositories. Exercise the agreed role workflows, responsive navigation, canonical dashboard routes and legacy redirects from [09](09-implementation-decisions.md). Check reporting totals, payment outcomes and recycling validation. Record which external integrations were tested live and which remain pending.

**Completion** — The Project Owner reviews the acceptance evidence against [01](01-requirements.md), [03](03-role-permissions.md) and [06](06-workflow-and-status.md). Resolve critical blockers or explicitly withhold approval. Final submission links and demo access remain subject to the owner decisions in [09](09-implementation-decisions.md).

## 9. Scope control

The blueprint's request and payment statuses remain separate. A request completes after payment and processing of every selected category. Actual collected weight and saved unit prices determine the final fee.

Treat proposed choices as unapproved until the Project Owner records a decision. Update the relevant canonical blueprint document after approval and keep the two repositories consistent. Do not treat a plan or an untested integration as a completed implementation.

### Steps 7 and 8 status

The internal Admin request operations and workflow planners are implemented and tested with mocked persistence. Public category views and local pickup draft review are integrated. Protected HTTP operations and live workspace data remain deferred. Live MongoDB transactions and full protected workflows are unverified. The payment, recycling, notification and assistant integrations remain outside this implementation.

### Latest Steps 5–8 review

Master-data business functions, request creation and internal Admin operations
are preserved. Internal scheduling, collection and cancellation now persist
versioned changes, and customer and operator list queries are available for
business use. Protected HTTP operations and live role workspaces remain deferred
with Steps 3–4. No payment, recycling or notification integration was added.

Isolated tests cover the business operations with mocked persistence. The built
server could not connect to MongoDB in this environment. Browser checks covered
the public catalog error and retry display, pickup draft validation and the
unavailable history screen. Steps 5–8 remain partially complete pending
protected integration and live verification.
