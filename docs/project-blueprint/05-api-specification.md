# Smart Waste Collection & Recycling Platform — REST API Specification

## 1. Scope and conventions

This is a proposed business API contract for Express. It is documentation only. Paths, payload names and status codes below are planning choices unless attributed to the PDF. The identity integration's actual paths remain unconfirmed. See [03-role-permissions.md](03-role-permissions.md) for business roles, [04-database-schema.md](04-database-schema.md) for storage and [06-workflow-and-status.md](06-workflow-and-status.md) for transitions.

Base path is `/api/v1`. Paths below are relative to it. IDs are application IDs except where noted. Dates and timestamps use ISO 8601 in API representations. Monetary amounts and kg use decimal strings to preserve precision. The approved currency is BDT, with two decimal places and ROUND_HALF_UP on the total. Weight precision is three decimal places.

### Audience and authentication notation

| Label | Meaning |
| --- | --- |
| Public | No login required |
| Signed in | Any of the three application roles, for the stated operation |
| Admin | Authenticated Admin business audience |
| Operator | Authenticated Operator, assigned requests only |
| Customer | Authenticated Customer, own records only |
| Gateway | External SSLCommerz integration, not an application role |

The agreed convention for protected Express requests is `Authorization: Bearer <token>`. The source requires backend authorization and ownership checks. Detailed cybersecurity design, including token verification and gateway callback protection, is outside this document's completed work and needs separate review. Better Auth-specific paths and integration behavior require official-documentation verification.

### Response conventions

Successful responses contain `data` and optionally `meta` for lists. A single resource uses the named view below. Creation returns 201; other successful operations return 200 unless the integration contract requires a different response. A list returns an array in `data` with `meta` containing `page`, `limit`, `total` and `totalPages`.

Errors contain `error.code`, `error.message` and optional `error.fields` with field names and messages. Messages are suitable for display. The following common errors apply wherever referenced.

| Code | Meaning |
| --- | --- |
| 400 | Malformed request or unsupported query syntax |
| 401 | Authentication required for a protected operation |
| 403 | Operation outside the permitted business role or scope |
| 404 | Resource not found or unavailable to the caller |
| 409 | Current state or uniqueness conflicts with the operation |
| 422 | Field or business validation failed |
| 500 | Unexpected internal failure |
| 503 | External service unavailable or free AI capacity unavailable |

Use 404 for an unavailable individual resource; use 403 for a role-level denial. Exact provider error mappings remain open. Each table lists the relevant additional errors; all rows also allow 400 and 500, and protected rows allow 401 and 403.

### Lists and query parameters

List endpoints accept `page` and `limit` as positive integers, with proposed defaults 1 and 20 and maximum 100. `sort` names a documented field and `order` is `asc` or `desc`. The proposed default is newest first for dated records and name ascending for catalogs. Equal values use the resource ID as a stable tie-breaker. `q` is a text search only on the fields listed for the endpoint. Filters combine with AND. Reject unknown sort fields, invalid enum values and invalid page bounds. Empty results return an empty array. The limits and defaults are proposals.

### Business views

| View | Response fields |
| --- | --- |
| Category | id, name, description, acceptedExamples, image, pricePerKg, isActive |
| Area | id, name, cityOrDistrict, description, isActive |
| Profile | id, name, email, phone, image, role, isActive |
| RequestSummary | id, requestNumber, customer display name, area, pickup, categories with estimatedKg, requestStatus, paymentStatus, createdAt |
| RequestDetail | RequestSummary plus category snapshots and actualKg, operator summary when assigned, schedule, estimatedFee, finalFee, currency, notes, proofImage, collectionDate, rejectionReason, statusHistory, recycling summary when available |
| Fee | requestNumber, currency, estimatedFee, finalFee when calculated, per-category quantities and saved unit prices |
| PaymentAttempt | id, requestNumber, transactionId, amount, currency, method, attemptStatus, createdAt, verifiedAt when available |
| PaymentSession | attemptId, gateway destination, requestNumber, amount, currency |
| RecyclingRecord | id, requestId, categoryId, actualKg, recyclableKg, nonRecyclableKg, center summary, notes, status, processedAt |
| Center | id, name, location when available, isActive |
| Notification | id, type, message, requestId when applicable, createdAt, readAt when used |
| Image | publicId, url, width and height when available |
| Dashboard | cards and chart series defined in section 11 |

Fields not yet recorded are null or omitted consistently in the final implementation. Image is the Cloudinary reference described in the schema. The Profile view combines identity and application profile data. No identity-provider field layout is assumed.

## 2. Authentication and user profiles

Better Auth owns registration, email/password login, Google login and logout. Its concrete endpoint paths, request/response shapes and integration behavior are pending official-documentation verification. The capabilities below are required, but their provider paths are intentionally not specified.

| Method and path | Purpose | Audience | Input and response | Validation and errors |
| --- | --- | --- | --- | --- |
| Integration-defined, path TBD | Register Customer | Public | Full name, email, password, phone; identity result and application profile | Required fields, unique email, Customer only; 409, 422 |
| Integration-defined, path TBD | Email/password or Google login | Public | Login inputs or provider flow; integration result | Required login inputs; failure returned by integration |
| Integration-defined, path TBD | Logout | Signed in | Integration-defined input and result | Integration behavior to verify |
| GET /me/profile | Read own profile | Signed in | No body, Profile | 404 if profile missing |
| PATCH /me/profile | Update own profile | Signed in | Proposed fields name, phone, image; Profile | Validate supplied fields; email change is out of scope; 422 |

Admin initialization and Operator creation follow the source requirements. The initial Admin setup method and identity/profile synchronization are open decisions. Operator creation is listed in section 6.

## 3. Waste categories

| Method and path | Purpose | Audience | Input and response | Validation and errors |
| --- | --- | --- | --- | --- |
| GET /categories | List active categories | Public | page, limit, q by name, sort name; Category list | Active catalog only; 422 |
| GET /categories/{id} | View public category | Public | id; Category | Active category only; 404 |
| GET /admin/categories | List all categories | Admin | page, limit, q by name, isActive, sort name or createdAt; Category list | 422 |
| GET /admin/categories/{id} | View category | Admin | id; Category | 404 |
| POST /admin/categories | Create category | Admin | name, description, acceptedExamples, image, pricePerKg, isActive; Category | Required image, non-negative price; 422 |
| PATCH /admin/categories/{id} | Update category or price | Admin | Supplied editable Category fields; Category | Existing request snapshots remain unchanged; 404, 422 |
| DELETE /admin/categories/{id} | Delete unused category | Admin | id; deletion result | Used categories must be deactivated via PATCH; 404, 409 |

## 4. Collection areas

| Method and path | Purpose | Audience | Input and response | Validation and errors |
| --- | --- | --- | --- | --- |
| GET /areas | List active service areas for pickup | Customer | page, limit, q by name or city, sort name; Area list | Active areas only; 422 |
| GET /admin/areas | List areas | Admin | page, limit, q by name or city, isActive, sort name; Area list | 422 |
| GET /admin/areas/{id} | View area | Admin | id; Area | 404 |
| POST /admin/areas | Create area | Admin | name, cityOrDistrict, description, isActive; Area | Required fields; 422 |
| PATCH /admin/areas/{id} | Edit or activate/deactivate area | Admin | Supplied Area fields except id; Area | 404, 422 |
| DELETE /admin/areas/{id} | Delete unused area | Admin | id; deletion result | Referenced areas are retained and deactivated; 404, 409 |

## 5. Collection requests

| Method and path | Purpose | Audience | Input and response | Validation and errors |
| --- | --- | --- | --- | --- |
| POST /requests | Submit pickup request | Customer | categories with categoryId, estimatedKg and optional description/image, areaId, pickup address, cityOrArea, preferredDate, preferredSlot and optional instructions; RequestDetail | Distinct active categories, positive estimates and active area; server saves current prices and calculates estimate; 404, 422 |
| GET /me/requests | List own requests | Customer | page, limit, q by requestNumber, requestStatus, sort createdAt; RequestSummary list | 422 |
| GET /requests/{id} | View request detail | Admin, assigned Operator, owning Customer | id; RequestDetail | 404 |
| POST /requests/{id}/cancel | Cancel eligible request | Admin, owning Customer | Optional reason if approved as a field; RequestDetail | Customer only in REQUESTED, APPROVED or SCHEDULED, Admin before collection; 404, 409 |
| GET /requests/{id}/fee | View calculated fees | Admin, assigned Operator, owning Customer | id; Fee | Final fee absent until calculated; 404 |

The server generates the unique request number. A new request starts with `REQUESTED` and request-level payment status `UNPAID`. No client-supplied price or final fee determines the charge.

## 6. Admin request and Operator management

| Method and path | Purpose | Audience | Input and response | Validation and errors |
| --- | --- | --- | --- | --- |
| GET /admin/requests | Search all requests | Admin | page, limit, q by requestNumber or Customer name, requestStatus, paymentStatus, areaId, sort createdAt or requestNumber; RequestSummary list | Valid statuses and sort; 422 |
| POST /admin/requests/{id}/approve | Approve and assign | Admin | operatorId; RequestDetail | Active Operator, eligible request; 404, 409, 422 |
| POST /admin/requests/{id}/reject | Reject request | Admin | reason; RequestDetail | Reason required, before collection; exact eligible statuses open; 404, 409, 422 |
| POST /admin/requests/{id}/reassign | Change assignment | Admin | operatorId; RequestDetail | Active Operator, before collection; schedule handling open; 404, 409, 422 |
| GET /admin/operators | List Operators | Admin | page, limit, q by name or email, isActive, sort name or createdAt; Profile list | 422 |
| GET /admin/operators/{id} | View Operator details and statistics | Admin | id; Profile with assigned-work summary | 404 |
| GET /admin/operators/{id}/requests | List Operator assignments | Admin | page, limit, requestStatus, sort createdAt; RequestSummary list | 404, 422 |
| POST /admin/operators | Create Operator | Admin | name, email, phone, temporary password; Profile | Required fields and unique email; 409, 422 |
| PATCH /admin/operators/{id} | Update or activate/deactivate Operator | Admin | name, phone, image, isActive as applicable; Profile | 404, 422; handling existing assignments on deactivation is open |
| DELETE /admin/operators/{id} | Delete unused Operator | Admin | id; deletion result | Operators with collection history are deactivated; 404, 409 |

Approval saves the assignment and notifies the Customer and Operator. Rejection saves the reason and notifies the Customer. Account lifecycle details involving Better Auth remain unconfirmed.

## 7. Pickup scheduling and actual collection

| Method and path | Purpose | Audience | Input and response | Validation and errors |
| --- | --- | --- | --- | --- |
| GET /operator/requests | List assigned work | Operator | page, limit, q by requestNumber, requestStatus, sort createdAt or scheduled date; RequestSummary list | Assigned work only; 422 |
| POST /operator/requests/{id}/schedule | Confirm pickup | Operator | confirmedDate, timeSlot; RequestDetail | Assigned approved request, valid date and slot; 404, 409, 422 |
| POST /operator/requests/{id}/collection | Record actual collection | Operator | categoryId and actualKg for each selected category, collectionDate, optional notes and proofImage; RequestDetail | Assigned scheduled request, complete non-negative quantities; 404, 409, 422 |

Collection records actual quantities separately from estimates. The backend records `COLLECTED`, calculates and saves the final fee and advances the request to `AWAITING_PAYMENT`. No separate manually entered fee or price endpoint is planned. The precise representation of the intermediate state is an open decision.

## 8. Payment and SSLCommerz

| Method and path | Purpose | Audience | Input and response | Validation and errors |
| --- | --- | --- | --- | --- |
| POST /requests/{id}/payments | Start an SSLCommerz attempt | Customer | No client amount; PaymentSession | Own request awaiting payment with final fee, no successful payment already recorded; 404, 409, 503 |
| GET /me/payments | View own attempts | Customer | page, limit, attemptStatus, sort createdAt; PaymentAttempt list | 422 |
| GET /me/payments/{id} | View own attempt | Customer | id; PaymentAttempt | 404 |
| POST /payments/sslcommerz/notifications | Receive gateway result, proposed application path | Gateway | Provider-defined data; response format pending provider documentation | Gateway verification and duplicate-processing requirements apply; exact contract and errors remain unconfirmed |

The request-level payment field uses UNPAID, PENDING, PAID or FAILED. An attempt has its own proposed PENDING, SUCCEEDED, FAILED or CANCELLED outcome. The frontend result page is a display surface. Only a gateway-verified success changes the request to PAID. A request may have several attempts and one successful payment. Concurrent processing and callback handling require separate review. See section 3 of [06-workflow-and-status.md](06-workflow-and-status.md).

## 9. Recycling records and centers

| Method and path | Purpose | Audience | Input and response | Validation and errors |
| --- | --- | --- | --- | --- |
| GET /operator/recycling | List assigned paid requests for sorting | Operator | page, limit, requestStatus, sort createdAt; RequestSummary list | Paid assigned work; 422 |
| GET /recycling/requests/{id} | View recycling records | Admin, assigned Operator, owning Customer | id; RecyclingRecord list | Customer and Admin see available summaries; 404 |
| POST /operator/requests/{id}/recycling | Record processing for one category | Operator | categoryId, recyclableKg, nonRecyclableKg, optional centerId and notes; RecyclingRecord | Paid assigned request, category present, split equals actualKg, active center if supplied; 404, 409, 422 |
| POST /operator/requests/{id}/complete | Complete collection | Operator | No body; RequestDetail | Paid request and every category PROCESSED; 404, 409 |
| GET /recycling-centers | List selectable centers | Operator | page, limit, q by name, sort name; Center list | Active centers only; 422 |

No center management endpoints are defined. Ownership and sourcing of center data remain open. Whether a processed entry can be edited is also open.

## 10. Notifications

| Method and path | Purpose | Audience | Input and response | Validation and errors |
| --- | --- | --- | --- | --- |
| GET /me/notifications | Fetch recipient feed | Signed in | page, limit, sort createdAt; Notification list | Recipient's notifications; 422 |

Marking notifications read is not specified by the PDF. A write endpoint can be added only if that behavior is approved.

## 11. Dashboard statistics

| Method and path | Purpose | Audience | Input and response | Validation and errors |
| --- | --- | --- | --- | --- |
| GET /dashboard/customer | Customer overview | Customer | Optional date range when approved; Dashboard | Own records; 422 |
| GET /dashboard/operator | Operator overview | Operator | Optional date range when approved; Dashboard | Assigned records; 422 |
| GET /dashboard/admin | Platform overview and aggregates | Admin | Proposed from, to dates; Dashboard | Valid date range; 422 |

Customer cards cover total, pending, scheduled and completed requests, actual collected weight and paid amount, with recent requests and status overview. Operator cards cover total assigned, new assigned, scheduled, collected and completed, with category distribution and total weight. Admin cards cover Customers, Operators, requests, pending, scheduled, completed, collected and recycled weight and revenue.

Admin chart series include monthly requests, monthly collection weight, monthly revenue, category distribution, recyclable versus non-recyclable weight, area statistics, center performance and request status distribution. Data comes from stored requests, processed recycling records and successful payments. Definitions for pending, date boundaries and center performance require approval.

## 12. AI waste management assistant

| Method and path | Purpose | Audience | Input and response | Validation and errors |
| --- | --- | --- | --- | --- |
| POST /assistant/messages | Respond to waste guidance chat | Customer | messages with speaker and text; response contains assistant text | Non-empty messages, bounded length and count proposed for cost control; 422, 503 |

Express uses Gemini Free Tier only. The $0 constraint excludes paid fallbacks. Guidance covers accepted waste, recycling, reduction and the request process. The assistant must not invent operational records, payment data, collection status or actual platform statistics. Exact limits and provider error mapping remain open.

## 13. Image uploads

| Method and path | Purpose | Audience | Input and response | Validation and errors |
| --- | --- | --- | --- | --- |
| POST /uploads/images | Store an image with Cloudinary | Admin, Operator, Customer for their respective image purposes | Multipart file and purpose, Image | Allowed file type and size; category image required at category creation; 422, 503 |

Supported purposes are category, profile, waste and collection proof. Final file limits and the upload flow require confirmation. No other image service is planned.

## 14. Cross-cutting validation

The API validates business fields on the backend. Required fields, enum values, numeric ranges, active catalog references, request state and related records must agree with the schema and workflow. A 409 indicates a valid operation that conflicts with the current state. The client displays field errors and loading, empty and failure states. Use the same names and status values across API and storage.

## 15. Contract notes

Application API paths in this document are proposed. Frontend routes are documented in [01-requirements.md](01-requirements.md). Integration-defined authentication paths, payment callback details, exact limits and unresolved transition cases need confirmation. See [07-documentation-consolidation.md](07-documentation-consolidation.md) for the decision register.
## Phase 3 Steps 5 and 6 implementation status

The available HTTP catalog routes are `GET /api/v1/categories` and `GET /api/v1/categories/{id}`. Both return active categories. The list accepts `page`, `limit`, `q`, `sort=name` and `order=asc|desc`. Responses use `data` and, for lists, `meta`. Prices are decimal strings. Invalid inputs return 422 and unavailable categories return 404.

Master data business functions for categories, areas and recycling centers live in `src/services/master-data.service.ts`. They include listing, detail, creation, updates and reference checked deletion. They are not mounted as private HTTP routes. Operator provisioning and account management remain deferred until the identity integration is available.

`src/services/collection-request.service.ts` prepares and saves request snapshots, calculates estimates in integer scaled units and generates request numbers. It requires a customer snapshot from the future application identity integration. The creation input accepts category IDs and weights, area ID and pickup details. It rejects extra fields. No customer request HTTP routes or ownership operations are available yet.

The fee calculation uses approved ROUND_HALF_UP once on the total in BDT. Pickup dates use UTC midnight markers for the Asia/Dhaka calendar date. The approved slots are MORNING 09:00–12:00, AFTERNOON 12:00–15:00 and EVENING 15:00–18:00. Past local dates are rejected. Additional booking bounds remain optional and require a decision.

Request creation and reference checked deletion require MongoDB transaction support. They coordinate through writes to the referenced master records. Future recycling record creation must coordinate with center deletion in the same way before center deletion is enabled. The declared unique request number index must be applied before relying on collision detection in a deployment.

Run `npm run build` followed by `node --test tests/models.test.mjs tests/business.test.mjs` for the isolated checks. The business tests use mocked database operations and do not establish live transaction support. Private HTTP handling, ownership, cancellation persistence and the requested temporary 503 responses remain incomplete.

## Steps 7 and 8 implementation status

The Admin request service provides internal list and detail queries and approval, assignment, rejection, reassignment and cancellation operations. Updates compare the stored version, status and assignment before writing. Assignment checks the selected profile in a transaction. These operations have no HTTP routes.

Scheduling and collection have internal business planners. They validate the approved slot and date, require one actual weight per selected category, preserve estimates and saved prices, and calculate the BDT total. Internal persistence is available. Protected HTTP operations remain deferred. The planners alone do not establish who may act on a request.

The client loads the public category list and details from the API. The pickup form supports local draft review and an informational estimate. Collection area selection, submission, request history and role workspaces await protected services. No protected operation is available through the public catalog.

Run `npm run build` and `node --test tests/models.test.mjs tests/business.test.mjs tests/request-workflow.test.mjs` in the server. In the client, run `node --test tests/pickup-draft.test.mjs`. The workflow tests use isolated data and mocked persistence. Live transaction behavior remains unverified.

### Latest business implementation

Internal request operations now persist scheduling, collection and cancellation
with version checks. Customer and Operator list queries select records by their
business identifiers. Request detail is available through the internal
`readRequest` function. No protected HTTP routes are mounted. These internal
functions do not establish an acting identity. Public catalog routes remain
unchanged. Run `node --test tests/*.test.mjs` after building the server for the
complete isolated test suite.
