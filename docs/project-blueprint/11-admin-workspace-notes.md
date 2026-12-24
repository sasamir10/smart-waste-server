# Admin workspace notes

The overview uses request status counts and bounded recent results. Master-data
changes preserve request snapshots. Category and area deletion is limited to
unused records. Recycling centers are deactivated to preserve references.

## Database preparation

Model automatic index creation is disabled in this project. Before relying on
duplicate-name enforcement, review existing category names and area
city/name pairs for case-insensitive duplicates and resolve any conflicts.
Then provision the declared unique indexes through the project's database
deployment process. These indexes are additions to the existing models.
No database migration or data modification was run as part of this work.

Operator account provisioning, identity management and activation changes
remain outstanding. The current directory shows application profile phone
numbers, activity and assignment counts.
