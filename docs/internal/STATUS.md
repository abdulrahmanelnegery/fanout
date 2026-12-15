# fanout: internal status

Work notes for whoever builds fanout next. They are kept out of the
README, which describes what the project does today.

## Known gaps

- Every authorized browser gets every tenant's events; the ws server does not
  filter on `tenant_id` yet.
- The two API endpoints have no authentication.
