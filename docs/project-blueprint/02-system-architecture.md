# Smart Waste Collection & Recycling Platform — System Architecture

## 1. Architectural scope

Two independent repositories share one product contract. `smart-waste-client` contains the Next.js App Router frontend. `smart-waste-server` contains the Express application and these planning documents. The frontend presents workflows, while the backend owns persisted business state, fee calculations, payment results and reporting. The source requirements are in the PDF pp. 1–31. The confirmed technology choices take precedence over its alternatives.

This is a conceptual design. No applications, packages, infrastructure or provider accounts have been initialized. Detailed cybersecurity design and verification remain outside the completed work and require separate review.

## 2. System context

```mermaid
flowchart LR
    U[Admin, Operator, Customer] --> W[Next.js client]
    W --> A[Express application]
    W --> I[Better Auth integration]
    A --> D[(MongoDB)]
    I --> D
    A --> P[SSLCommerz]
    A --> G[Gemini API Free Tier]
    A --> C[Cloudinary]
```

The identity integration is a logical component. Its hosting, adapter ownership and compatibility with Express must be checked against official Better Auth documentation before implementation. The diagram does not specify a token format, endpoint or library configuration. The Google login provider is part of the requested login experience and its configuration remains to be verified.

## 3. Responsibilities and communication

| Component | Responsibilities |
| --- | --- |
| Next.js, React, TypeScript | Public pages, role dashboards, forms and review steps, status timeline, payment result presentation, chat, notifications and responsive UI. Use Tailwind CSS and Shadcn UI for presentation, Framer Motion for subtle animation, React Hook Form and Zod for forms, and Recharts for charts. |
| Express, Node.js, TypeScript | Own the collection lifecycle, validate business inputs, calculate fees, record verified payment outcomes, manage categories, areas, Operators, recycling and notifications, and provide report data and the AI endpoint. |
| MongoDB and Mongoose | Store application documents and relationships. Mongoose represents application collections. Better Auth manages its own identity data through its MongoDB adapter. Confirm how the two access patterns coexist before implementation. |
| Better Auth | Supply the required identity and login experience, including email/password and Google login. JWT integration with Express and role/ownership behavior are required by the source and the user's confirmed stack. Implementation details need official-documentation verification and separate security review. |

The client communicates with Express for application data and actions. Group the interface around public catalog, profiles, requests, payments, recycling, notifications, administration, reporting, uploads and assistant conversations. Proposed resource paths and contracts are in `05-api-specification.md`. The frontend uses the returned state for display. Final prices, payment outcomes and statistics come from backend records.

The PDF requires a Bearer token for protected Express requests and verification by Express. It also requires role-based access and ownership checks for private resources. The precise Better Auth token issuance, verification, session lifecycle and middleware arrangement remain open for official-documentation verification and security review. No specific integration mechanism is assumed here. Frontend page visibility alone does not meet the source requirement.

## 4. Collection lifecycle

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

The diagram shows the normal path and the Customer cancellation window. Admin rejection and cancellation are permitted before collection begins. The exact status combinations for Admin rejection after approval and cancellation need confirmation. The PDF describes rejection before collection and does not enumerate every transition. `COLLECTED` records actual quantities. The backend then calculates and saves the final fee and advances to `AWAITING_PAYMENT`. The payment status remains a separate field. After successful payment, processing is recorded per category and the Operator can complete the request once all categories are processed. See `06-workflow-and-status.md` for transition details. (PDF pp. 10, 12–14, 17–24)

## 5. Payment, AI and images

```mermaid
sequenceDiagram
    participant C as Customer client
    participant B as Express
    participant G as SSLCommerz
    participant D as MongoDB
    C->>B: Request payment session for final fee
    B->>G: Create session
    G-->>B: Session result
    B-->>C: Gateway destination
    C->>G: Complete or cancel payment
    G-->>B: Payment result
    B->>G: Verify transaction outcome
    G-->>B: Verification result
    B->>D: Save transaction and resulting state
    C->>B: Retrieve result
```

Only a verified successful transaction may make the request paid. A failed or cancelled attempt leaves it unpaid and eligible for retry. The system must not process a transaction twice or record two successful payments for one request. Provider-specific callback formats and result mappings remain to be confirmed from SSLCommerz documentation. (PDF pp. 20–24, 28)

The client sends waste-guidance chat messages to a dedicated Express interface. Express calls Gemini using the Free Tier within a strict $0 budget. No paid fallback is allowed. Responses cover waste categories, recycling, reduction tips and the general request process. The assistant has no authority to report actual requests, payments, status or platform statistics. If the free service is unavailable or exhausted, show a usable error state. (PDF pp. 24–25; user constraints)

Cloudinary hosts category, profile, waste and collection proof images. Category images are mandatory and other images optional. The application records image references alongside the associated data and displays upload progress or errors. The precise upload workflow and media limits need confirmation. (PDF pp. 26–27)

## 6. Data, reporting and errors

Application collections and their relationships are detailed in `04-database-schema.md`. Request records retain price and category snapshots, so later catalog edits do not change historical fees. Store actual quantities by category and use them as the basis for recycling totals. Dashboard reports use MongoDB aggregation over actual records. Customer and Operator views use the relevant user's records. Revenue reports use successful payments. Proposed reporting date conventions and time zone require confirmation.

Return understandable validation and workflow errors for invalid inputs or transitions. Show loading, empty, success and failure states in the client, with custom 404 and 500 pages and the required unauthorized and access-denied pages. Payment and AI failures have dedicated user-facing states. Detailed error contracts and provider-specific mappings are implementation decisions. (PDF pp. 25–27, 30–31)

## 7. Configuration and deployment

| Configuration owner | Conceptual responsibilities |
| --- | --- |
| Client | Public application address and Express base address, plus the agreed identity integration configuration. |
| Server | Listening port, application environment, client origin, MongoDB connection, Better Auth configuration, SSLCommerz merchant configuration and return addresses, Gemini API key and model selection, Cloudinary account configuration. |
| Deployment | Provide environment-specific values for each service and public URLs for the client, server and payment return flows. Gemini configuration must use the free tier only. |

These are configuration responsibilities, not finalized variable names. Provider setup, identity configuration and deployment values require verification. No environment files are created in this phase.

```mermaid
flowchart TB
    B[Browser] --> F[Hosted Next.js frontend]
    F --> S[Hosted Express backend]
    S --> M[(MongoDB deployment)]
    S --> P[SSLCommerz]
    S --> G[Gemini Free Tier]
    S --> C[Cloudinary]
    F -. Identity integration pending verification .-> I[Better Auth]
    I --> M
```

Hosting vendors, database hosting and identity component placement are open. GitHub hosts the two repositories. Final submission requires live frontend and backend URLs, a GitHub URL and demo credentials for all three roles. The PDF leaves the choice of a single submission repository or separate repository links unclear. (PDF pp. 29–31)

## 8. Decisions and open questions

- Keep categories as the source for public services and request selection. The source explicitly excludes a separate service management system.
- Use SSLCommerz only and Gemini Free Tier only. No paid AI fallback is part of the design.
- Confirm Better Auth integration details against official documentation and arrange separate security review before implementation.
- Use the approved BDT currency, two-decimal money, ROUND_HALF_UP on the total, three-decimal kg and Asia/Dhaka pickup slots in [09-implementation-decisions.md](09-implementation-decisions.md). Payment cancellation display and additional booking bounds remain open.
- Admin manages recycling centers. Operators select active centers and historical references are preserved.
- Confirm how the two repository URLs should be represented in the final submission.
