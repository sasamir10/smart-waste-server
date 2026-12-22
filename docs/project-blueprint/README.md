# Smart Waste Collection & Recycling Platform — Phase 1 Blueprint

## Project overview

The platform lets Customers request waste collection, Admins manage the platform and assign Operators, and Operators collect and record recycling for assigned work. Payments use SSLCommerz. A Gemini assistant provides general waste and recycling guidance. The original requirements are in the assignment PDF, pp. 1–31.

## Reading order

| Order | Document | Purpose |
| --- | --- | --- |
| 1 | [01-requirements.md](01-requirements.md) | Source requirements, page references, scope and acceptance criteria |
| 2 | [02-system-architecture.md](02-system-architecture.md) | Component responsibilities and conceptual architecture |
| 3 | [03-role-permissions.md](03-role-permissions.md) | Business roles, page scope and operations |
| 4 | [04-database-schema.md](04-database-schema.md) | Proposed collections, fields and relationships |
| 5 | [05-api-specification.md](05-api-specification.md) | Proposed REST paths, contracts and business audiences |
| 6 | [06-workflow-and-status.md](06-workflow-and-status.md) | Canonical lifecycle, payment attempts and notifications |
| 7 | [07-documentation-consolidation.md](07-documentation-consolidation.md) | Consistency notes and decisions awaiting approval |
| 8 | [08-final-architecture-review.md](08-final-architecture-review.md) | Final checklist, risks and readiness decision |
| 9 | [09-implementation-decisions.md](09-implementation-decisions.md) | Phase 3 business recommendations and open decisions |
| 10 | [10-phase-3-execution-plan.md](10-phase-3-execution-plan.md) | Phase 3 six-prompt roadmap and acceptance conditions |

## Confirmed stack

- Frontend, in `smart-waste-client` — Next.js App Router, React, TypeScript, Tailwind CSS, Shadcn UI, Framer Motion, React Hook Form, Zod and Recharts.
- Backend, in `smart-waste-server` — Node.js, Express.js, TypeScript, MongoDB and Mongoose.
- Identity — Better Auth, MongoDB adapter, JWT integration with Express, role-based access and resource ownership. Integration details remain unverified.
- Services — SSLCommerz only, Google Gemini Free Tier only with a strict $0 AI budget and no paid fallback, Cloudinary for images, and Git and GitHub.

## Important business rules

- Exactly three roles exist — Admin, Operator and Customer.
- Customers see their own records. Operators work on assigned requests. Admin manages platform records.
- Requests retain category and unit-price snapshots. Estimated and actual kg remain separate. The backend calculates the final fee from actual kg and saved prices.
- Request status and request-level payment status are separate. A request can have multiple payment attempts and at most one successful payment.
- Per category, recyclable kg plus non-recyclable kg equals actual collected kg. Completion requires payment and processing of every selected category.
- AI supplies general guidance only. It cannot invent collection status, payment data, operational records or platform statistics.

## Outstanding decisions

The decision register is in [07-documentation-consolidation.md](07-documentation-consolidation.md). It covers currency, rounding, kg precision, pickup slots and time zone, payment cancellation mapping, recycling center ownership, identity integration, Admin setup, Google login and submission links. Detailed cybersecurity design and payment consistency safeguards need separate review.

## Maintenance

Use the PDF and confirmed decisions as the source of scope. Update the workflow when transitions change, the schema when stored fields change, and the API specification when contracts change. Keep role scope and cross-references aligned. Label proposals until approved and record decisions in the consolidation register. Keep shared planning documents in this folder. Phase 2 has not started.
