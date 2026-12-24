# Smart Waste Collection & Recycling Platform — Requirements

## 1. Scope and source

The platform connects households and businesses seeking waste pickup with a waste management company. Customers submit and track requests, Operators carry out assigned pickups and record sorting, and Admin manages the platform. The goal is easier collection, greater recycling awareness and less improper disposal. The application has exactly three roles, Admin, Operator and Customer. (PDF p. 1)

The source is `Assignment-10_CAT_0014.pdf`, pp. 1–31. Page references below use the PDF's physical page numbers. The user's confirmed stack takes precedence where the PDF offers alternatives. This blueprint covers planning only. Proposed details and unresolved choices are identified explicitly.

## 2. Mandatory functional requirements

| ID | Requirement | Source |
| --- | --- | --- |
| F01 | Provide public Home, About Us, Services and Categories navigation. Show Login and Register when signed out. When signed in, show profile information, Profile and Logout, and a role-appropriate Dashboard link. | pp. 1–4 |
| F02 | Provide a footer with logo, platform description, quick links, category links, contact details including email and phone, social links, Privacy Policy, Terms and Conditions, and copyright. | p. 2 |
| F03 | Register Customers with full name, email, password and phone. Support email/password and Google login, required-field validation, unique email and clear success/error messages. Admin initial setup and Admin-created Operators are required. Public registration creates Customers only, and users cannot change their own roles. | pp. 3–4 |
| F04 | Provide role-specific dashboards and private pages. Signed-out visitors to private pages go to Login. Dashboard destinations are `/dashboard`, `/operator/dashboard` and `/admin/dashboard`. Better Auth, MongoDB adapter, JWT integration with Express, role-based access and resource ownership are required. Technical security design remains subject to separate review. | pp. 3–4, 28–29 |
| F05 | Show active categories from the database across public pages and new requests. Category cards include image, name, description, accepted examples and price per kg where available. Provide details and Request Pickup. Services use the same categories and have no separate management system. | pp. 5–7 |
| F06 | Let Customers create a multi-category request with estimated kg per category, optional description and image, pickup address, active area, preferred date and time slot, and optional instructions. Review categories, estimates, current unit prices, estimated fee and pickup details before submission. Save a unique request number, Customer information, category price snapshots and pickup information. Start at `REQUESTED` and `UNPAID`. | pp. 7–9, 18–19 |
| F07 | Provide Customer request search by number, status filtering, date sorting, details and timeline. Show category estimates and actuals, address, scheduled date, Operator information, estimated and final fees, separate statuses, notes and recycling summary when available. Customer cancellation is limited to `REQUESTED`, `APPROVED` and `SCHEDULED`. | pp. 9–10 |
| F08 | Provide Customer payment history and transaction details, plus profile viewing and editing. History shows request number, transaction ID, amount, method, date and status. Email changes are not required. | p. 10 |
| F09 | Let Admin manage categories, Operators and collection areas. Preserve records already in use through deactivation. Areas include name, city or district, description and active state. | pp. 15–17 |
| F10 | Let Admin search requests by number or Customer name, filter by request and payment status, view details, approve and assign an active Operator, reject with a reason, and reassign before collection starts. Notify affected users. | pp. 17–18 |
| F11 | Let Operators view assigned requests, confirm a pickup date and slot, record actual kg per category, collection date, optional proof image and notes. The backend calculates and saves the final fee using actual kg and saved unit prices. | pp. 11–13 |
| F12 | After payment, let Operators record recyclable and non-recyclable kg per category, optional active recycling center and processing notes. Use `PENDING` and `PROCESSED` for processing. Completion follows processing of every selected category. Admin and Customer can view the recycling summary. | pp. 13–14, 20–21 |
| F13 | Use SSLCommerz for payment sessions, gateway redirection, result handling and gateway verification. Store transactions, show results, support retries after failed or cancelled attempts and allow only one successful payment per request. | pp. 20–22 |
| F14 | Provide a Gemini-powered waste and recycling assistant with multi-message chat, loading and error states. Explain accepted categories, sorting and recycling, request steps and waste reduction. AI must never invent operational records, payment information, collection status or platform statistics. | pp. 24–25 |
| F15 | Store user-specific in-app notifications for new requests, approval, rejection, scheduling, collection, payment and recycling completion. Normal fetch-based delivery is sufficient. | p. 26 |
| F16 | Support Cloudinary images for categories, Customer and Operator profiles, waste and collection proof. Category image is required, other uploads are optional. Validate file type and size. | pp. 26–27 |

### Public pages and layout

The home page has a waste-management hero with Request Waste Pickup and Explore Services actions, dynamic category cards with Learn More, Why Choose Us, an illustrated collection process, recycling awareness and two additional sections of the designer's choice. Request Pickup leads to login/registration or the Customer request form as appropriate. Explore Services leads to `/services`. `/waste-categories` shows active categories and details. `/about` is a proposed route for the required About Us navigation. (pp. 1–7)

The site must work on mobile, tablet and desktop without horizontal scrolling or broken layouts. Use a consistent environmental theme, readable typography, balanced spacing, aligned equal-size cards, uniform images, suitable icons and subtle animation. Use the current X logo if X is included. Dashboards require responsive sidebars, full-width content, summary cards, charts, paginated tables, search and filters, profile and notifications, and confirmation dialogs for destructive actions. (pp. 27, 30–31)

### Dashboard scope by role

| Role | Pages and required content | Source |
| --- | --- | --- |
| Customer | `/dashboard` shows total, pending, scheduled and completed requests, collected weight, amount paid, recent requests and status overview. `/dashboard/request-pickup`, `/dashboard/requests`, `/dashboard/requests/[id]`, `/dashboard/payments` and `/dashboard/profile` support the workflows above. Statistics use that Customer's records. | pp. 7–10 |
| Operator | `/operator/dashboard` shows assigned, new assigned, scheduled, collected and completed requests, category distribution and total collected weight. `/operator/requests` and `/operator/requests/[id]` show assigned work and collection details. `/operator/recycling` supports sorting after payment. | pp. 11–14 |
| Admin | `/admin/dashboard` shows Customer and Operator totals, request counts, pending, scheduled, completed, collected and recycled weight, and revenue. `/admin/categories`, `/admin/operators`, `/admin/areas` and `/admin/requests` support platform management. Charts cover monthly requests and revenue, category and status distributions, and recycled versus non-recycled weight. | pp. 14–18 |

## 3. Business rules and lifecycle

The normal request sequence is `REQUESTED → APPROVED → SCHEDULED → COLLECTED → AWAITING_PAYMENT → PAID → COMPLETED`. Admin may reject before collection with a reason. Customer or Admin may cancel before collection, with Customer limited to the three statuses above. Reassignment is allowed before collection starts. Request and payment status are separate fields. (pp. 10, 17–24)

Payment statuses are `UNPAID`, `PENDING`, `PAID` and `FAILED`. An `AWAITING_PAYMENT` request may be `UNPAID`. Successful gateway verification changes both the request and payment statuses to `PAID`. Failed or cancelled attempts do not make the request paid. Retry is allowed. No request may have two successful payments. (pp. 21–24)

Estimated kg support planning and estimated fees. Actual kg are recorded per category after collection. Save the unit price applicable at submission. The backend calculates the final fee as the sum of actual kg multiplied by the saved price per kg for each category. Operators cannot set prices or arbitrary final fees. For each category, recyclable kg plus non-recyclable kg must equal actual collected kg. Complete only after payment and processing of all categories. (pp. 8–9, 12–14, 19–24)

Customers access their own records. Operators work only on their assigned requests. Admin manages platform-wide records. Categories used in requests and Operators with collection history are deactivated instead of deleted. Unused categories, Operators and areas may be deleted. Do not delete requests with collection or payment records. Inactive categories and areas cannot be selected for new requests. (pp. 9–12, 15–18)

## 4. Quality and submission expectations

### Non-functional requirements

| Quality | Requirement and evidence |
| --- | --- |
| Usability and accessibility | Use readable typography, consistent controls, clear feedback and understandable status labels. The source specifies responsive layouts and friendly messages. Formal accessibility conformance is unspecified. (pp. 25–27, 30–31) |
| Responsiveness | Pages work on mobile, tablet and desktop without horizontal scrolling or broken layouts. (pp. 27, 30–31) |
| Reliability and consistency | Preserve request price history, separate request and payment states, prevent duplicate successful payments, and validate recycling totals. (pp. 9, 13–14, 21–24, 28) |
| Data integrity | Validate forms and business inputs on both client and server. Dashboard figures come from stored records. (pp. 27–28) |
| Security and privacy | The source requires authentication, role-based access and resource ownership, with backend checks. Detailed cybersecurity design needs separate review. (pp. 3–4, 28) |
| Maintainability | Use the confirmed TypeScript stack and the shared category source. No quantified performance, availability or recovery targets are specified. (pp. 6–7, 29–30) |
| Cost | Gemini remains on the free tier with a strict $0 budget and no paid fallback. This is a user-confirmed constraint. |

### Submission expectations

- Provide loading states for initial load, dashboards, tables, forms, uploads, payments and AI responses. Provide friendly custom 404, 500, unauthorized and access-denied pages. (pp. 25–26)
- Validate registration, login, requests, categories, pricing, Operator creation, recycling and payment information on both frontend and backend. The source also requires private dashboard/API access controls and JWT verification. Detailed cybersecurity design requires separate review. (pp. 3–4, 27–28)
- Use real database records for all dashboard statistics. Keep the AI within waste and recycling guidance and the AI budget at $0, with no paid fallback. (pp. 24–25, 28 and user-confirmed constraints)
- Submit live frontend and backend URLs, a GitHub repository URL and demo credentials for Admin, Operator and Customer. These are final submission deliverables, not Phase 1 outputs. (p. 31)

## 5. Challenges and scope boundaries

| Challenge | Expected outcome | Source |
| --- | --- | --- |
| 1 | Advanced search, sorting, filtering and pagination on relevant Admin and Operator pages. | p. 28 |
| 2 | The PDF calls for secure JWT verification, role-based middleware and resource ownership. Detailed cybersecurity implementation is outside this blueprint's completed work and needs separate review. | p. 28 |
| 3 | MongoDB aggregation for collected waste by category, recyclable and non-recyclable totals, monthly collection and revenue, area statistics, recycling center performance and status distribution. | p. 28 |
| 4 | Validate actual quantities and gateway transaction details, and prevent duplicate successful payments and duplicate transaction processing. | p. 28 |

Mandatory scope includes the chatbot, all four challenges, and the additional submission expectations even when not separately graded. AI image classification, image generation and advanced AI automation are optional. Real-time WebSockets, complicated batch management, automated transportation and external recycling center integration are unnecessary. The two extra home sections are required, with their content left open. (pp. 5, 14, 25–28)

For Challenge 1, the Admin request list supports request-number and Customer-name search plus request and payment status filters. The Operator list shows assigned requests. Date sorting and pagination are proposed for both lists. Confirm the remaining searchable fields and page sizes. For Challenge 3, verify chart values against stored records for each required grouping. For Challenge 4, verify that invalid weight splits and repeat successful payments do not produce a valid result. (pp. 9, 11–12, 17, 28)

## 6. Acceptance criteria

| Feature | Observable acceptance criteria |
| --- | --- |
| Public catalog | An active category created by Admin appears in public lists and request selection. An inactive category disappears from new selections while historical requests retain their snapshots. |
| Request submission | A Customer submits two categories with estimates and an active area. The result has a unique number, saved prices, calculated estimate, `REQUESTED` status and `UNPAID` payment status. |
| Review and scheduling | Admin approves with an active Operator or rejects with a reason. The assigned Operator confirms a date and slot. The corresponding statuses and notifications appear. |
| Collection and fee | Actual quantities are saved separately from estimates. The final fee uses actual quantities and the request's saved prices even if catalog prices changed. The Customer can view the amount. |
| Payment | A verified successful SSLCommerz payment produces one successful transaction and changes the two statuses to `PAID`. A failed or cancelled attempt leaves the request unpaid and can be retried. |
| Recycling | A split that does not equal the category's actual weight is rejected. Once every category is processed on a paid request, the Operator can complete it and the Customer can see the summary. |
| Reporting | Dashboard cards and charts agree with the applicable stored records. Search, filters, sorting and pagination return the expected records. |
| Chat | Multiple messages display with loading and error states. The assistant answers waste guidance questions and does not claim to know actual platform activity or payments. |
| Role workflows | Public registration creates only Customers; Admin creates Operators. Customer views contain their own records and Operator work lists contain assigned requests only. Technical security acceptance needs separate review. |

## 7. Stack and open decisions

Use Next.js App Router, React, TypeScript, Tailwind CSS, Shadcn UI, Framer Motion, React Hook Form, Zod and Recharts. Use Node.js, Express.js, TypeScript, MongoDB and Mongoose. Use Better Auth with its MongoDB adapter and JWT integration, SSLCommerz only, Google Gemini API Free Tier only, Cloudinary, Git and GitHub. These user-confirmed choices override PDF alternatives. No paid AI fallback is permitted.

The owner has approved BDT, two-decimal money with ROUND_HALF_UP on the total, three-decimal kg, Asia/Dhaka and the MORNING, AFTERNOON and EVENING pickup slots. Remaining decisions include additional booking bounds, cancellation and payment-attempt display details, Google login setup, and the two extra home sections. See [09-implementation-decisions.md](09-implementation-decisions.md) for the decision register.
