# Smart Waste Collection & Recycling Platform — Documentation Consolidation

## 1. Review outcome

The blueprint now separates source requirements, architectural responsibilities, business roles, stored data, proposed API contracts and lifecycle transitions. The PDF is the requirements source. The user's confirmed stack resolves its technology alternatives. No application implementation has started.

The workflow document is the reference for status transitions. The schema document is the reference for stored fields. The API specification is the reference for proposed application paths and response views. The role matrix describes business audiences. If a decision changes, update the relevant reference and its cross-references together.

## 2. Changes and consistency

- The architecture links to the proposed API and workflow documents. Client and server responsibilities remain separate.
- The payment schema distinguishes request-level `paymentStatus` from per-attempt `attemptStatus`. A cancelled attempt can be retained without adding CANCELLED to request-level payment statuses.
- The workflow preserves all nine request statuses, the four request-level payment statuses and the two recycling processing statuses. The normal path and source-defined alternatives are documented together.
- Fee calculation uses actual kg and saved unit prices. Recycling uses the same actual kg per category. The API does not accept a manually entered final fee.
- The API lists business audiences and scopes from the role matrix. Identity integration paths remain unconfirmed. Detailed cybersecurity design and verification are outstanding.
- Recycling centers have a read view for active selections. No center-management CRUD is specified. The data source and owner remain undecided.
- Notifications are stored per recipient and fetched through the API. Some event recipients are proposed where the PDF lists an event without naming the recipient.

## 3. Source requirements and proposals

The PDF specifies the collection workflow, role responsibilities, status values, reporting groups, chatbot, payment behavior and final submission items. Proposed details include API paths, list defaults, response views, decimal storage, attempt vocabulary, notification recipient choices where unspecified and the data model's supporting fields. These proposals require Project Owner approval before implementation.

The PDF requires Better Auth with JWT integration and backend authorization. The exact integration is unverified. Detailed cybersecurity design, including the requested Express pipeline and ownership enforcement, is not completed here. Payment callback, idempotency and concurrency safeguards also need separate technical review. The blueprint records the required business outcomes.

## 4. Decision register

| Decision | Current position | Open question |
| --- | --- | --- |
| Currency and monetary precision | Decimal storage proposed | Which currency and number of decimal places apply? |
| Rounding | Sum of per-category actual kg × saved unit price | At what step and with which rule should amounts be rounded? |
| Weight precision | Decimal storage proposed | What kg precision and zero-weight rules apply? |
| Pickup slots | Preferred and confirmed slots are distinct | Which slots are available and may they change? |
| Time zone | UTC storage proposed | Which local zone defines pickup dates and report months? |
| Payment cancellation | Retain a CANCELLED attempt, keep request-level status within the four PDF values | Should cancellation return the request to UNPAID or another allowed value? |
| Payment integration | SSLCommerz only; verified success and one successful payment per request | Confirm provider fields, result mapping, callback contract and technical consistency safeguards. |
| Recycling centers | Active selection only | Who supplies and maintains center data? |
| Better Auth | Identity managed by Better Auth with MongoDB adapter and JWT integration required | Verify supported integration, identity mapping and session behavior against official documentation. |
| Admin initialization | Initial setup required | What approved setup process will be used? |
| Google login | Required by the PDF | Confirm provider configuration and how required phone data is collected. |
| Repository links | Two independent repositories, one GitHub URL requested in the PDF | Will the submission include both repository links or a designated entry point? |
| Review and reassignment | Admin may act before collection starts | Confirm exact rejection/cancellation transitions after approval and effect of reassignment on a schedule. |
| Reporting | Actual records and successful payments | Define pending counts, date basis and center performance measures. |
| Other UI and data choices | Two additional home sections required | Choose their content, image limits, notification read behavior and catalog name uniqueness. |

## 5. Source alignment

The PDF permits several stack alternatives. The confirmed stack selects TypeScript, Shadcn UI, Framer Motion, SSLCommerz, Gemini Free Tier, React Hook Form and Zod. The strict $0 AI budget and absence of a paid fallback remain binding. No separate service management system, advanced AI automation or external recycling-center integration is required.

## 6. Maintenance

Keep status names consistent with the workflow and schema. Record a new decision here when a proposal is approved, then update the affected document and links. Preserve PDF page references in the requirements document. Keep the README as an index and avoid duplicating full contracts there. Review business acceptance criteria and unresolved items when changing a workflow.
