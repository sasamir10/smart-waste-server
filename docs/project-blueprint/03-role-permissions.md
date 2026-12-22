# Smart Waste Collection & Recycling Platform — Role and Permission Matrix

## 1. Scope

The matrix records the business responsibilities and visibility specified in the PDF and the user's confirmed scope. Exactly three application roles exist. A visitor is an unauthenticated state, not a fourth role. The source requires backend authorization and ownership checks in addition to page protection. Detailed cybersecurity design and verification remain outstanding and require separate review. (PDF pp. 1, 3–4, 9–18, 28)

The proposed API contracts are in [05-api-specification.md](05-api-specification.md). The canonical transition rules are in [06-workflow-and-status.md](06-workflow-and-status.md).

## 2. Pages and visibility

| Page or area | Admin | Operator | Customer | Source |
| --- | --- | --- | --- | --- |
| Home, About Us, Services, Categories | Public | Public | Public | pp. 1–7 |
| `/admin/dashboard` | Yes | No | No | pp. 3–4, 14–15 |
| `/admin/categories` | Manage | No | No | pp. 15–16 |
| `/admin/operators` | Manage | No | No | p. 16 |
| `/admin/areas` | Manage | No | No | p. 17 |
| `/admin/requests` | All requests | No | No | pp. 17–18 |
| `/operator/dashboard` | No role-specific view specified | Assigned-work overview | No | pp. 11–12 |
| `/operator/requests`, `/operator/requests/[id]` | Platform request view via Admin pages | Assigned requests only | No | pp. 11–13 |
| `/operator/recycling` | View summaries through request details | Assigned paid requests | No | pp. 13–14, 21 |
| `/dashboard`, `/dashboard/request-pickup` | No | No | Own overview and new request | pp. 7–9 |
| `/dashboard/requests`, `/dashboard/requests/[id]` | Platform request view via Admin pages | No | Own requests | pp. 9–10 |
| `/dashboard/payments` | Platform revenue overview | No | Own transactions | pp. 10, 15 |
| `/dashboard/profile` | No role-specific view specified | No | Own profile | p. 10 |
| Notifications | Own notifications | Own notifications | Own notifications | p. 26 |

Public navigation and content are available without login. Login and Register appear while signed out. Signed-in users see their profile menu and Dashboard link. Dashboard landing pages are `/admin/dashboard`, `/operator/dashboard` and `/dashboard` respectively. The PDF requests a profile menu for every role but specifies a profile route only for Customers. Operator and Admin profile routes remain open. (PDF pp. 2–4, 10, 26)

## 3. Business actions

“No” means the source does not grant the role that action. Visibility is limited to the stated scope. System calculations and payment outcomes are not manually editable role actions.

| Action | Admin | Operator | Customer | Conditions |
| --- | --- | --- | --- | --- |
| Create collection request | No | No | Yes | Own request, active categories and area |
| View requests | All | Assigned only | Own only | Details and applicable status history |
| Approve and assign | Yes | No | No | Select an active Operator |
| Reject | Yes | No | No | Before collection, with reason |
| Reassign | Yes | No | No | Before collection starts |
| Cancel | Yes | No | Own only | Customer only in `REQUESTED`, `APPROVED` or `SCHEDULED`; Admin before collection |
| Confirm pickup schedule | No | Assigned only | No | Confirm date and slot after approval |
| Record collection | No | Assigned only | No | Record actual kg by category, date and optional notes or proof |
| Set category prices | Yes | No | No | Changes apply to future requests |
| Calculate estimated and final fees | No | No | No | Backend calculates; final uses actual kg and saved prices |
| Start payment | No | No | Own request | Final fee ready and request awaiting payment |
| Confirm payment outcome | No | No | No | System records the verified gateway outcome; one successful payment per request |
| Record recycling | No | Assigned paid request | No | Each category's split equals actual kg |
| Complete request | No | Assigned paid request | No | All selected categories are processed |
| Manage categories and areas | Yes | No | No | Deactivate records already used as applicable |
| Create and manage Operators | Yes | No | No | Deactivate Operators with collection history |
| View payments | Platform reporting and request context | No payment management specified | Own history and details | Payment and request statuses remain separate |
| View recycling summary | All | Assigned work | Own requests | Customer and Admin summaries are visible after processing |
| View dashboard statistics | Platform | Assigned work | Own records | Values come from stored records |
| Use waste assistant | No role-specific access specified | No role-specific access specified | Yes | General waste guidance only |

Public registration creates Customer accounts only. Admin accounts come from an initial setup, and only Admin creates Operators. Users cannot change their own roles. Account setup details are outside the completed security design. (PDF pp. 3–4, 16)

## 4. Backend operation inventory

The PDF requires authentication for private backend operations. The names below describe resource groups, with no fixed endpoint paths. Public catalog and public content are available without login. The operations reflect the business scope in section 3. Detailed security implementation is pending separate review.

| Resource group | Operations | Business audience |
| --- | --- | --- |
| Public catalog | List active categories and view details | Public |
| Customer requests | Create, list, view, cancel eligible requests | Customer, own records |
| Admin requests | List, search, filter, view, approve, reject, assign, reassign, cancel | Admin |
| Operator work | List, view, schedule, record collection, record recycling, complete | Operator, assigned requests |
| Payments | Start session, view history and details, show result | Customer, own requests and transactions; gateway results handled by the system |
| Categories | Create, list, view, update, delete unused or deactivate | Admin |
| Areas | Create, list, update, activate, deactivate, delete unused | Admin |
| Operators | Create, list, view, update, activate, deactivate, delete unused | Admin |
| Profiles | View and update profile | Customer for the specified page; other profile details remain open |
| Reporting | Overview and charts | Admin platform view, Operator assigned view, Customer own view |
| Notifications | Retrieve notifications | Recipient |
| Assistant | Send and receive guidance messages | Customer; other audiences are unspecified |

## 5. Workflow boundaries

1. Customer submits a request. The system saves prices and estimates with `REQUESTED` and `UNPAID`.
2. Admin approves and assigns, or rejects with a reason. The system notifies the relevant users.
3. The assigned Operator confirms the schedule and later records actual weights. The backend calculates the final fee and the request moves to `AWAITING_PAYMENT`.
4. The Customer pays through SSLCommerz. A verified success changes both statuses to `PAID`. Failed or cancelled attempts can be retried.
5. The assigned Operator records processing for every category. Once all are processed, the Operator can complete the request and the Customer receives a notification.

The source permits Admin rejection or cancellation before collection and reassignment before collection. It does not define every transition after approval or how schedule changes are displayed. Confirm these details before implementation. (PDF pp. 10, 12–14, 17–24)
