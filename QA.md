# Release verification · 0.3

November 5, 2026. Synthetic fixtures only; real customer exports remain to be validated.

- 31 automated tests pass: parser boundaries, schema aliases, exact decimals, duplicate identifiers, escaped reports, saved-project validation, recheck evidence and 5,000-record round trips.
- Chrome browser: demo review note, expected-change status, corrected recheck, project download, report download, CSV download and reload/draft restoration exercised.
- Responsive check at 390px: no horizontal document overflow.
- No browser console errors observed in the tested flow.
- Safari/Firefox and real customer migration datasets have not been validated.

Run: `node --test tests.cjs project-tests.cjs reliability-tests.cjs`

## Workflow 0.4 verification

- 39 unit/integration checks pass (31 existing audit checks plus 8 workflow/provider checks).
- One additional HTTP integration test passes: same-origin/token enforcement, static allowlist, project creation, mapping approval, validation and snapshot download.
- Chrome: local workflow creation, mapping-review pause, empty-note rejection, approval, validation completion and reload persistence verified.
- Direct Catalog review → Plan this audit → Continue handoff verified.
- Mobile workflow at 390px has no horizontal document overflow.
- No live AI requests were made: API key/model are not configured. Provider failure/refusal/response-schema cases use a controlled fake transport.
- User file chooser interaction remains unverified because the browser extension does not allow file URLs. Project parsing and HTTP project ingestion are covered by tests.
- Migration and Launch are explicitly unavailable; real-store writes and multi-user deployment have not been tested or implemented.
