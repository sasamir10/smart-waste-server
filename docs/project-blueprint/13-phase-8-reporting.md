# Phase 8 reporting

## API and interface

The Admin dashboard and `/admin/reports` display data from `GET /api/v1/admin/analytics`. The optional `from` and `to` parameters are inclusive Asia/Dhaka calendar dates. The default is the latest 365 days. A range may cover at most 366 days.

The response includes current platform counts, request status and area counts, collection weights and monthly volumes, completion events, category trends, payment attempts, verified revenue and processed recycling totals. Decimal weights and amounts are returned as strings. The dashboard uses numeric conversion only to draw bar lengths and display rates.

Request counts use `createdAt`. Collection figures use `collectionDate` and saved actual category weights. Completion counts use the `COMPLETED` history timestamp. Revenue uses `verifiedAt` on `PAID` BDT records, deduplicated by transaction and request before date filtering. This reports stored verification markers and does not independently verify a provider transaction. Processed recycling uses `processedAt`; pending records use `createdAt`.

Category names are the saved request snapshots. Area and center names are current labels when the referenced records still exist. Category revenue is omitted because a final rounded payment is not an independently recorded category allocation.

Admin request filters and pagination are reflected in the request-list URL.

## Database and verification

Reporting adds index declarations for request creation and collection dates, completion history, and payment creation and verification dates. Automatic index creation remains disabled. Review index build impact in staging before applying additive indexes through the deployment process. No index builds or migrations are executed by these changes.

Unit tests exercise date boundaries and pipeline construction. Live MongoDB aggregation, provider verification, authenticated browser QA and production deployment remain unverified in this work. Revenue deduplication scans successful attempts before applying the date range to avoid counting later duplicates in a different period. Measure this query against representative data before production use.

## Completion limits

This reporting work does not establish completion of the OAuth, security audit, provider integration, deployment or demo provisioning requirements. Final submission URLs and demonstration access remain unverified.
