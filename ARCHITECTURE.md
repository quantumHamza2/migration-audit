# Migration workspace · 0.4

## Implemented now

One deterministic orchestrator coordinates three implemented specialist workers: Discovery, Mapping, and Validation. Each worker has a separate role prompt, a restricted evidence-producing tool and a structured result contract. The optional AI provider interprets that evidence; it cannot modify checks, approve plans, call external tools or perform store writes. This is a bounded agent workflow, not an autonomous full-store migration system.

Execution: Discovery → Mapping → human approval → Validation. Migration and Launch are registered but blocked because their connectors and recovery controls do not exist. Validation uses supplied source/destination exports, so it can run without transferring records. The final status is `analysis_complete`, never `migration_complete`.

- Discovery inventories supported records, skipped types and coverage limitations.
- Mapping documents recognized comparison fields, missing fields, unhandled columns and pricing assumptions. It does not transform import records.
- Validation recomputes the existing audit from raw exports, preserving validated review decisions from the project format.
- AI mode makes one separate Responses API call per specialist, with its own role instructions, schema and evidence. Local mode executes deterministic workers and makes no AI calls.

## Run locally

Requires Node.js 22 or later. No package installation is needed.

```sh
npm start
```

Open http://127.0.0.1:8766/workflow.html. The original audit is at http://127.0.0.1:8766/ . A simple Python static server can run the audit but cannot run the workflow API.

Workflows are saved in `~/.migration-audit/workflows`, or the directory named by `MIGRATION_DATA_DIR`. They include raw audit project exports and notes. Back up this directory to preserve checkpoint history. Workflow JSON downloads are evidence records, not importable checkpoints. Download the source audit to reuse its review in Catalog review.

Only one server process should use a data directory. This is a local single-user development server, not a multi-tenant SaaS service. It has loopback binding, strict Host/origin checks and a per-process mutation token, but no user accounts or cross-device permissions. Do not expose it through a public proxy.

## Enable AI

Set `OPENAI_API_KEY` and `OPENAI_MODEL` in the server environment, then restart. Do not paste secrets into frontend code or commit them. Choose a model available to your API project that supports Responses structured outputs. The browser shows an explicit opt-in checkbox when both variables are configured. Checking it authorizes evidence disclosure and potential API charges for that workflow.

The provider receives aggregate counts, warnings, field names, skipped-type descriptions and scope limitations. It does not receive raw product rows, product titles, SKUs, prices or reviewer notes. Export column names/type descriptions themselves may contain sensitive text; inspect the local evidence before using AI on confidential exports. Requests use `store:false`; this is not a claim of zero retention by the provider. Model output remains advisory, escaped before display, with evidence IDs validated against the worker's output. Valid citations do not guarantee correct reasoning.

Reference: [OpenAI structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs).

No live model call has been verified in this environment because no API key/model is configured. Provider tests use controlled responses, including refusals, malformed evidence and incomplete outputs.

## Reliability model

- Immutable project snapshot and SHA-256 fingerprint per workflow; changed exports require a new workflow and new approval.
- Atomic JSON checkpoint replacement after task start and completion; files have owner-only permissions.
- Per-workflow in-process lock and optimistic revision checking prevent duplicate advance/approval requests.
- Completed tasks are skipped on resume. An interrupted task is marked failed at startup and requires explicit retry.
- Maximum three attempts per worker. No invisible automatic paid retries. A timed-out request may still have been billed.
- Mapping approval includes the exact plan hash, input hash, timestamp and reviewer note. This is local consent, not an authenticated customer signature.
- Events record starts, completion, approval, failure and interruption.
- Engine tests verify gates, restart recovery, stale revisions, concurrency and retry limits.

## Next increments

1. Validate AI advice quality against representative anonymized migration cases and adversarial export metadata.
2. Add authenticated client workspaces, a database-backed queue and per-tenant secrets before hosting for clients.
3. Implement source inventory and Shopify destination connectors, dry-run transfer manifests, idempotency keys, rate limits and reconciliation.
4. Enable the Migration worker only after approved writes, interrupted-batch recovery and rollback limitations are tested.
5. Add Launch tools for redirects, live availability and checkout checks, followed by explicit launch approval.

Customer/order migration, payments, subscriptions, media integrity, taxes, inventory, variant transformations and redirect writes are not implemented in this release.
