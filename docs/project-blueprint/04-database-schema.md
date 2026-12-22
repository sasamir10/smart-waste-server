# Smart Waste Collection & Recycling Platform — Database Schema

## 1. Model conventions

MongoDB stores the application data. Mongoose represents application collections. Better Auth owns its identity and session-related data through the MongoDB adapter. The exact Better Auth collections and identifier representation require verification against the official documentation. This design does not redefine them.

The schema below is a proposed logical design, not a set of implemented models. `R` means required, `O` means optional, and `null` means no value has been recorded yet. Application IDs are MongoDB `ObjectId` values. References use application IDs unless marked as identity references. Timestamps are UTC dates in storage. Proposed decimal storage is `Decimal128` for kg, unit prices and money. Confirm precision, currency and rounding before implementation. Keep amounts in one confirmed currency.

Reusable image reference fields are `publicId` (string, R) and `url` (string, R), with optional `width` and `height` (positive integers). These identify a Cloudinary image. Only store image references in application records. A category image is required; other image references are optional. (PDF pp. 26–27)

## 2. Relationships

```mermaid
erDiagram
    AUTH_IDENTITY ||--|| USER_PROFILE : identifies
    USER_PROFILE ||--o{ COLLECTION_REQUEST : submits
    USER_PROFILE o|--o{ COLLECTION_REQUEST : assigned_operator
    COLLECTION_AREA ||--o{ COLLECTION_REQUEST : serves
    COLLECTION_REQUEST ||--|{ REQUEST_CATEGORY : contains
    WASTE_CATEGORY ||--o{ REQUEST_CATEGORY : snapshots
    COLLECTION_REQUEST ||--o{ PAYMENT : has_attempts
    COLLECTION_REQUEST ||--o{ RECYCLING_RECORD : has
    WASTE_CATEGORY ||--o{ RECYCLING_RECORD : classifies
    RECYCLING_CENTER o|--o{ RECYCLING_RECORD : receives
    USER_PROFILE ||--o{ NOTIFICATION : receives
```

`REQUEST_CATEGORY` represents an embedded item in a collection request. `AUTH_IDENTITY` represents Better Auth-managed data, not an application collection. A recycling record refers to one category within a request. The request category snapshot preserves historical names and prices.

## 3. Identity and application profiles

### Better Auth-managed identity

Better Auth manages identity information such as name, email and login-related records. Its data layout and the Google login integration remain subject to official-documentation verification. Avoid duplicating identity fields in the application profile. No exact auth collection names or field layouts are assumed.

### `userProfiles`

| Field | Type | Requirement and validation |
| --- | --- | --- |
| `_id` | ObjectId | R, application identifier |
| `identityId` | Identity reference | R, unique reference to the Better Auth user; exact representation to verify |
| `role` | string | R, `ADMIN`, `OPERATOR` or `CUSTOMER` |
| `phone` | string | R for Customer and Operator; format and country rules to confirm |
| `image` | image reference | O, profile image |
| `isActive` | boolean | R, proposed application account state |
| `createdAt`, `updatedAt` | date | R |

Use a unique index on `identityId` and an index on `role, isActive` for Operator lists. Only Admin creates Operators. The initial Admin setup is an open operational decision. An Operator with collection history is deactivated. The source allows deletion of unused Operators. Identity lifecycle and the effect of deactivation on login need separate design review. (PDF pp. 3–4, 16, 26)

## 4. Catalog and service areas

### `wasteCategories`

| Field | Type | Requirement and validation |
| --- | --- | --- |
| `_id` | ObjectId | R |
| `name` | string | R, trimmed, non-empty |
| `description` | string | R, non-empty |
| `acceptedExamples` | string array | R, at least one example for public details |
| `image` | image reference | R |
| `pricePerKg` | Decimal128 | R, non-negative, in the confirmed currency |
| `isActive` | boolean | R |
| `createdAt`, `updatedAt` | date | R |

Index `isActive, name` for public lists. Whether names must be unique is open. Delete unused categories only. Deactivate categories referenced by requests and retain their snapshots. Inactive categories do not appear in new selections. (PDF pp. 5–7, 15–16)

### `collectionAreas`

| Field | Type | Requirement and validation |
| --- | --- | --- |
| `_id` | ObjectId | R |
| `name` | string | R, trimmed, non-empty |
| `cityOrDistrict` | string | R, non-empty |
| `description` | string | R, non-empty |
| `isActive` | boolean | R |
| `createdAt`, `updatedAt` | date | R |

Index `isActive, cityOrDistrict, name` for selection. A unique name within a city is a proposed rule requiring confirmation. Delete unused areas only. Deactivate referenced areas and keep historical pickup details. New requests require an active area. (PDF pp. 8, 17)

## 5. Collection requests

### `collectionRequests`

| Field | Type | Requirement and validation |
| --- | --- | --- |
| `_id` | ObjectId | R |
| `requestNumber` | string | R, unique human-readable number |
| `customerId` | ObjectId | R, reference to `userProfiles` |
| `customerSnapshot` | object | R, name and contact information at submission as needed for the pickup |
| `operatorId` | ObjectId or null | O until assignment, references `userProfiles` |
| `areaId` | ObjectId | R, active `collectionAreas` entry at submission |
| `pickup` | object | R, address, city or area snapshot, preferred date and slot; optional instructions |
| `schedule` | object or null | O, confirmed date and slot after scheduling |
| `categories` | embedded object array | R, one or more distinct category entries |
| `estimatedFee` | Decimal128 | R, calculated from saved prices and estimated kg |
| `finalFee` | Decimal128 or null | O until actual quantities are recorded and final fee is calculated |
| `currency` | string | R, confirmed currency code |
| `requestStatus` | string | R, one of the request statuses below |
| `paymentStatus` | string | R, one of the payment statuses below |
| `collectionDate` | date or null | O until collection |
| `collectionNotes` | string | O, Operator notes |
| `proofImage` | image reference | O |
| `rejectionReason` | string | Required for rejection |
| `statusHistory` | embedded object array | R, status and timestamp, with optional actor reference; proposed for timeline |
| `createdAt`, `updatedAt` | date | R |

Each `categories` entry contains the following fields.

| Field | Type | Requirement and validation |
| --- | --- | --- |
| `categoryId` | ObjectId | R, references `wasteCategories` |
| `categoryName` | string | R, name saved at submission |
| `unitPricePerKg` | Decimal128 | R, price saved at submission, non-negative |
| `estimatedKg` | Decimal128 | R, positive |
| `actualKg` | Decimal128 or null | O until collection, non-negative |
| `description` | string | O |
| `image` | image reference | O |

The embedded request objects have the following proposed fields.

| Object | Fields |
| --- | --- |
| `customerSnapshot` | `name` string R, `phone` string R for pickup contact |
| `pickup` | `address` string R, `cityOrArea` string R, `preferredDate` date R, `preferredSlot` string R, `instructions` string O |
| `schedule` | `date` date R, `slot` string R |
| `statusHistory` entry | `status` request-status string R, `at` date R, `actorId` ObjectId O referencing `userProfiles` |

The pickup area reference points to the selected service area. The city or area text preserves the displayed pickup context. Slot vocabulary and date interpretation need confirmation. A schedule is absent until the Operator confirms it.

Save the applicable category prices on submission. Later catalog edits leave the snapshots unchanged. The backend calculates the estimated fee from `estimatedKg × unitPricePerKg` and the final fee from `actualKg × unitPricePerKg`, summed across categories. Actual kg never replaces estimated kg. A proposed rule is to require a positive total actual weight before calculating the final fee. Confirm whether zero is allowed for individual categories. (PDF pp. 8–9, 12–13, 19–20)

Request statuses are `REQUESTED`, `APPROVED`, `REJECTED`, `SCHEDULED`, `COLLECTED`, `AWAITING_PAYMENT`, `PAID`, `COMPLETED` and `CANCELLED`. Payment statuses are `UNPAID`, `PENDING`, `PAID` and `FAILED`. A new request starts with `REQUESTED` and `UNPAID`. Keep the fields separate. See `02-system-architecture.md` for the normal sequence. (PDF pp. 22–24)

Use a unique index on `requestNumber`. Proposed query indexes include `customerId, createdAt`, `operatorId, requestStatus, createdAt`, `requestStatus, paymentStatus, createdAt` and `areaId, createdAt`. Add reporting indexes after confirming query patterns. Do not delete requests with collection or payment records. Customer ownership follows `customerId`; Operator work follows `operatorId`. Detailed security enforcement requires separate review. (PDF pp. 9–12, 17–18)

## 6. Payments

### `payments`

Each record represents a payment attempt. This allows failed or cancelled attempts to be retained when a Customer retries.

| Field | Type | Requirement and validation |
| --- | --- | --- |
| `_id` | ObjectId | R |
| `requestId` | ObjectId | R, references `collectionRequests` |
| `customerId` | ObjectId | R, references the request's Customer |
| `transactionId` | string | R, application transaction reference, unique |
| `gatewayReference` | string | O until returned by SSLCommerz |
| `amount` | Decimal128 | R, the request's final fee for the attempt |
| `currency` | string | R, matches the request |
| `attemptStatus` | string | R, proposed `PENDING`, `SUCCEEDED`, `FAILED` or `CANCELLED` |
| `method` | string | O until available from the gateway |
| `outcomeDetail` | string | O, may distinguish a cancelled attempt from a failed one |
| `verifiedAt` | date or null | O until a successful verification |
| `createdAt`, `updatedAt` | date | R |

Index `requestId, createdAt` and `customerId, createdAt`. The transaction reference is unique. A gateway reference, when present and confirmed unique by the provider, should also be unique. The business rule permits one successful payment per request and one processing of each transaction. Preserve attempts as transaction history. Only a verified success changes the request and request-level payment statuses to `PAID`. Failed or cancelled attempts permit retry. The attempt lifecycle is a proposed application vocabulary. Exact gateway field mappings and the request-level status after cancellation remain open. Database and concurrent-processing safeguards need separate review. (PDF pp. 20–24, 28)

## 7. Recycling

### `recyclingCenters`

| Field | Type | Requirement and validation |
| --- | --- | --- |
| `_id` | ObjectId | R |
| `name` | string | R, non-empty |
| `location` | string | O, proposed display information |
| `isActive` | boolean | R |
| `createdAt`, `updatedAt` | date | R |

Index `isActive, name` for selection. Names need not be unique unless confirmed. Deactivate centers that have been used and preserve historical references. The source permits choosing an active center where applicable but does not specify its management workflow or data source. (PDF pp. 13–14)

### `recyclingRecords`

| Field | Type | Requirement and validation |
| --- | --- | --- |
| `_id` | ObjectId | R |
| `requestId` | ObjectId | R, references a paid collection request |
| `categoryId` | ObjectId | R, category must occur in that request |
| `operatorId` | ObjectId | R, assigned Operator at recording |
| `actualKg` | Decimal128 | R, matches the request category's actual kg |
| `recyclableKg` | Decimal128 | R, non-negative |
| `nonRecyclableKg` | Decimal128 | R, non-negative |
| `centerId` | ObjectId or null | O, active `recyclingCenters` entry where applicable |
| `notes` | string | O, processing notes |
| `status` | string | R, `PENDING` or `PROCESSED` |
| `processedAt` | date or null | O until processed |
| `createdAt`, `updatedAt` | date | R |

Use a unique index on `requestId, categoryId` and indexes on `centerId, processedAt` and `status, processedAt`. For each category, `recyclableKg + nonRecyclableKg = actualKg`. Compare at the agreed weight precision. All selected categories must be processed before completion. The copy of actual kg is a reporting snapshot and must match the collection record. Whether to create `PENDING` records immediately after payment or only when processing begins remains open. Preserve records associated with completed requests. (PDF pp. 13–14, 21, 28)

## 8. Notifications

### `notifications`

| Field | Type | Requirement and validation |
| --- | --- | --- |
| `_id` | ObjectId | R |
| `recipientId` | ObjectId | R, references `userProfiles` |
| `type` | string | R, event such as request submitted, approved, rejected, scheduled, collected, paid or completed |
| `message` | string | R, readable notification text |
| `requestId` | ObjectId or null | O, related request |
| `readAt` | date or null | O, proposed read state |
| `createdAt` | date | R |

Index `recipientId, createdAt` for the notification feed. The recipient is the intended user. Normal fetching is sufficient. Retention and whether to support marking as read are open. (PDF p. 26)

## 9. Ownership and reporting

Customer requests, payments and dashboard figures belong to the Customer's profile. Operator work lists and actions refer to assigned requests. Admin reporting covers platform records. Notifications belong to their recipient. These are business visibility requirements. Backend authorization and ownership verification require separate security design and review. (PDF pp. 3–4, 7–14, 28)

Generate statistics from stored data. Collection totals use actual kg, category distribution uses request category records, recycling totals and center performance use processed recycling records, and revenue uses successful payments. Area statistics use the request's area. Request status distributions use `requestStatus`. Confirm the date basis for monthly reports and what constitutes center performance. (PDF pp. 14–15, 28)

## 10. Retention and open decisions

Keep historical snapshots and linked collection, payment and recycling records. Deactivate used catalog and Operator records as specified. Deactivate used areas as the proposed interpretation of the source's unused-area deletion rule. No automatic data expiry is specified.

Confirm identity identifier representation and profile setup, currency and rounding, kg precision, date and slot rules, unique catalog naming, payment cancellation mapping, recycling center ownership and the creation timing for pending recycling records. The source does not define retention periods or the complete account deletion workflow.

## 11. Phase 3 Step 2 implementation note

The application models are exported from `src/models/index.ts`. The files `user-profile.model.ts`, `waste-category.model.ts`, `collection-area.model.ts`, `collection-request.model.ts`, `payment.model.ts`, `recycling-center.model.ts`, `recycling-record.model.ts` and `notification.model.ts` map respectively to `userProfiles`, `wasteCategories`, `collectionAreas`, `collectionRequests`, `payments`, `recyclingCenters`, `recyclingRecords` and `notifications`. `shared.ts` contains shared field definitions and status values. `decimal.ts` contains decimal validation.

`identityId` is a unique string reference to the Better Auth user. The application models do not store identity credentials or define Better Auth collections. Payment attempts use `status` with `PENDING`, `PAID`, `FAILED` and `CANCELLED`, superseding the earlier proposed `attemptStatus` and `SUCCEEDED` terminology. Request-level `paymentStatus` retains its separate four values.

Money uses Decimal128 with at most two decimal places and kg uses Decimal128 with at most three. The models accept decimal strings or Decimal128 values and reject JavaScript numbers. Recycling reconciliation compares integer grams derived from decimal text. Fee calculation and total-level rounding remain the responsibility of later business logic.

Schemas declare the indexes above. Payments also declare a partial unique index on `requestId` for `PAID` attempts, expressing the application rule of one successful attempt per request. No gateway-reference uniqueness is assumed. Automatic collection and index creation are disabled for these models. In development, review the declared indexes and existing data before explicitly creating missing indexes. In production, review the index definitions and existing duplicates in a staging environment, then apply approved additive index changes through the deployment process. Do not run index synchronization or remove existing indexes as part of startup.

Later business logic must check reference existence and applicable roles, assignment and ownership, active selections, and legal state transitions. It must preserve saved snapshots, match recycling weights to the request category, and coordinate verified payment outcomes with request state without duplicate processing. Mongoose references do not enforce these cross-document rules. Document validation alone does not guarantee equivalent checks for partial updates.
