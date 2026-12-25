# Phase 7 progress

## Recycling business logic

The internal recycling workflow uses the existing per-category `RecyclingRecord` model. It copies actual weight from the saved request and reconciles recyclable and non-recyclable quantities in integer grams. Records begin as `PENDING` and can move to `PROCESSED`. A paid request can be completed only when every saved category has one processed record with matching weights.

The internal persistence service supports listing, creating and updating pending records, processing records and completing requests. It uses the existing transaction helper. The existing unique request/category index must be present for duplicate prevention; index creation and live transaction behavior have not been verified here. Center selection is optional and requires an active center at selection time.

The summary service groups processed weights by center and category and counts pending records separately. Its aggregation has not been exercised against a live database.

## Integration status

These services are not mounted as HTTP endpoints and no new workspace UI is connected to them. Payment, notifications, Gemini and Cloudinary integrations remain incomplete. No external provider or live database verification was performed. Phase 7 is not ready for acceptance.

## Verification limits

Unit tests cover weight reconciliation, center selection, completion and the summary pipeline using in-memory fixtures or a mocked aggregation. They do not establish live database behavior. No existing data was migrated or modified.
