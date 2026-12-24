# Smart Waste Collection & Recycling Platform — Workflow and Status

## 1. Scope

This is the canonical business lifecycle for the blueprint. Request, request-level payment and recycling processing statuses are separate. The PDF's sequence is on pp. 18–24. The status values below take precedence over any informal labels in UI descriptions.

## 2. Collection workflow

```mermaid
sequenceDiagram
    participant C as Customer
    participant A as Admin
    participant O as Operator
    participant B as Backend
    participant G as SSLCommerz
    C->>B: Submit categories, estimates and pickup details
    B-->>A: New request notification
    A->>B: Approve and assign or reject with reason
    B-->>C: Review outcome
    B-->>O: Assignment notification on approval
    O->>B: Confirm date and slot
    B-->>C: Schedule notification
    O->>B: Record actual weights and collection date
    B->>B: Calculate and save final fee
    B-->>C: Final fee available
    C->>B: Request payment session
    B->>G: Create session for final fee
    G-->>B: Session result
    B-->>C: Payment destination
    C->>G: Continue to payment
    G-->>B: Payment result
    B->>G: Verify outcome
    B-->>C: Verified result notification
    O->>B: Record recycling per category after payment
    O->>B: Complete when all categories are processed
    B-->>C: Completion notification
```

The diagram shows the successful path. Payment session creation and gateway interaction follow the SSLCommerz integration contract, which requires separate verification. Notification details beyond the recipients explicitly named in the PDF are proposed.

1. Customer selects active categories and an active area, enters estimated kg and pickup details, reviews the estimate and submits. The backend saves the Customer, category and unit-price snapshots, generates the request number, calculates the estimated fee and sets REQUESTED and UNPAID.
2. Admin reviews the request. Approval includes assignment to an active Operator and sets APPROVED. Rejection requires a reason and sets REJECTED. On approval, notify the Customer and Operator. On rejection, notify the Customer.
3. The assigned Operator confirms a pickup date and slot. The backend saves the schedule and sets SCHEDULED. Notify the Customer.
4. The assigned Operator records actual kg for each selected category, collection date and optional proof and notes. The backend records COLLECTED.
5. The backend calculates and saves the final fee using actual kg and the saved unit prices, then sets AWAITING_PAYMENT. Notify the Customer that the fee is ready.
6. Customer starts a payment for the final fee through SSLCommerz. A verified success sets both the request status and request-level payment status to PAID. Notify the Customer.
7. The assigned Operator records recyclable and non-recyclable kg, optional active center and notes per category. Processing status is PENDING or PROCESSED.
8. Once every selected category is PROCESSED, the Operator can complete the paid request. Set COMPLETED and notify the Customer. Recycling summaries are visible to Admin and Customer.

## 3. Request states and transitions

```mermaid
stateDiagram-v2
    [*] --> REQUESTED
    REQUESTED --> APPROVED
    APPROVED --> SCHEDULED
    SCHEDULED --> COLLECTED
    COLLECTED --> AWAITING_PAYMENT
    AWAITING_PAYMENT --> PAID
    PAID --> COMPLETED
    REQUESTED --> REJECTED
    REQUESTED --> CANCELLED
    APPROVED --> CANCELLED
    SCHEDULED --> CANCELLED
```

| From | To | Trigger | Conditions |
| --- | --- | --- | --- |
| New | REQUESTED | Customer | Valid submission, active categories and area |
| REQUESTED | APPROVED | Admin | Assign active Operator |
| APPROVED | SCHEDULED | Assigned Operator | Confirm date and slot |
| SCHEDULED | COLLECTED | Assigned Operator | Actual kg for each selected category and collection date |
| COLLECTED | AWAITING_PAYMENT | Backend | Final fee calculated and saved |
| AWAITING_PAYMENT | PAID | Backend | Successful gateway verification |
| PAID | COMPLETED | Assigned Operator | All selected categories processed |
| REQUESTED, APPROVED, SCHEDULED | CANCELLED | Owning Customer | Customer cancellation window |
| Before collection starts | CANCELLED | Admin | Exact eligible status combinations need confirmation |
| Before collection starts | REJECTED | Admin | Reason required, exact eligible status combinations need confirmation |

Admin may reassign an Operator before collection starts. Reassignment is not a separate request status. The effect on an existing schedule remains open. The diagram shows rejection from REQUESTED, the unambiguous review case. Whether and how rejection applies after approval or scheduling needs confirmation from the Project Owner. No other transitions are assumed. Customers cannot manage another Customer's requests and Operators cannot manage requests assigned to someone else.

## 4. Payment lifecycle

Request-level §paymentStatus§ has exactly four values.

| Value | Meaning |
| --- | --- |
| UNPAID | No successful payment, initial state |
| PENDING | A payment attempt is in progress |
| PAID | A successful payment has been verified |
| FAILED | The attempt failed and the request is not paid |

An individual payment attempt is a separate record. The proposed §attemptStatus§ vocabulary is PENDING, SUCCEEDED, FAILED and CANCELLED. CANCELLED is an attempt outcome only. It is never a request-level payment status. The source does not define how cancellation maps to request-level status. A return to UNPAID is proposed for approval. A failed attempt is proposed to set FAILED until a retry begins.

```mermaid
stateDiagram-v2
    [*] --> PENDING
    PENDING --> SUCCEEDED: verified success
    PENDING --> FAILED: failed attempt
    PENDING --> CANCELLED: cancelled attempt
    SUCCEEDED --> [*]
    FAILED --> [*]
    CANCELLED --> [*]
```

A retry creates a new attempt and retains earlier attempts. A failed or cancelled attempt never changes the request to PAID. Only a verified successful outcome changes the request and request-level payment statuses to PAID. The browser result page does not establish success. The exact provider result mapping requires confirmation.

The business requirements call for unique transaction references, one successful payment per request and no repeated processing of a transaction. Duplicate callbacks and concurrent results must leave the same business outcome without creating a second success. Idempotency and concurrency safeguards require separate technical review; no implementation design is supplied here.

## 5. Fees and recycling

The backend calculates the final fee as the sum of actual kg multiplied by saved price per kg for each category. Estimated kg and actual kg remain separate. The estimate uses the saved unit prices and estimated kg. Catalog price changes do not change the request's saved prices. The Operator does not enter prices or final fees.

Both fees use BDT and ROUND_HALF_UP to two decimal places once after summing. Pickup slots are MORNING 09:00–12:00, AFTERNOON 12:00–15:00 and EVENING 15:00–18:00 in Asia/Dhaka. Compare pickup dates with the current Dhaka calendar date and preserve the selected date and slot.

For each category, recyclable kg plus non-recyclable kg must equal the actual collected kg. The split must use the agreed weight precision. A center, if selected, must be active. Use only PENDING and PROCESSED for recycling records. A request cannot be completed until every selected category is processed and payment is PAID.

## 6. Notifications

| Event | Recipient | Basis |
| --- | --- | --- |
| Request submitted | Admin | Proposed recipient for the new-request event |
| Approved | Customer and assigned Operator | PDF pp. 18–19 |
| Rejected | Customer | PDF p. 18 |
| Scheduled | Customer | PDF p. 19 |
| Collected | Customer | Event listed on p. 26, recipient proposed |
| Fee ready | Customer | PDF p. 20 |
| Payment completed | Customer | PDF pp. 20–21 |
| Recycling completed | Customer | PDF p. 21 |

Store notifications with their recipient and related request. The interface fetches the feed through the normal API. Real-time delivery is outside scope. Whether reassignment sends additional notifications is open.

## 7. Steps 7 and 8 business implementation

The internal Admin service uses version and state checks for changes. Approval starts at REQUESTED. Rejection is currently limited to REQUESTED. Cancellation covers REQUESTED, APPROVED and SCHEDULED. Reassignment covers APPROVED and SCHEDULED and retains an existing schedule pending an owner decision.

The scheduling planner moves APPROVED to SCHEDULED. The collection planner requires SCHEDULED, validates every selected category and a positive total weight, and records COLLECTED and AWAITING_PAYMENT history entries together. Individual zero weights are accepted. The final fee uses the saved unit prices and total-level ROUND_HALF_UP. Internal persistence is available. Protected integration remains deferred.

The client provides a local pickup draft and public catalog views. Protected operations and live workspace records remain unavailable. No payment, recycling or notification workflow is implemented in this step.

### Latest implementation status

Scheduling, collection and cancellation now have internal persistence operations
in `request-operations.service.ts`. They use the existing planners and compare
the stored version, state and assignment when saving. Customer and Operator list
queries select records by the supplied business identifier. These functions do
not resolve an acting identity and have no HTTP routes. Protected integration
and live database transaction verification remain pending.
