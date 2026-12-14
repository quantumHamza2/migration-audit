# Migration Audit

**Check that your store's products came across correctly after a platform switch.**

**[Try the live demo](https://quantumhamza2.github.io/migration-audit/try/)** · [Website](https://quantumhamza2.github.io/migration-audit/) · [Sample report](https://quantumhamza2.github.io/migration-audit/sample-report.html) · [Get your store audited from $15](https://www.fiverr.com/s/qbj8l5p)

Moving to Shopify from WooCommerce, Square or Adobe Commerce (Magento)? Migration Audit compares the old platform's product export with your new Shopify export, product by product, matched by SKU. It shows you exactly what went wrong:

- **Missing products:** in the old store but not in the new one
- **Price changes:** prices that changed during the import, including slipped decimal points
- **Hidden products:** products that were live before but are unpublished or in draft now
- **SKU problems:** duplicate or blank SKUs that break matching and inventory

You get a ranked list of problems, a report you can share with your team or client, and a corrected Shopify CSV for price fixes. After you fix things, re-check against a fresh export to confirm every issue is cleared.

> **Status: early access (v0.4).** Tested with synthetic data. Looking for first merchants and migration freelancers to try it on real migrations. Need a catalog checked? [Open an issue](../../issues) or contact me through [my GitHub profile](https://github.com/quantumHamza2).

### Supported platforms

| Source (old store) | Destination |
|---|---|
| WooCommerce, Square, Adobe Commerce, or any CSV with custom column mapping | Shopify |

### Quick start

Requires Node.js 22+.

```sh
npm install
npm start          # open http://127.0.0.1:8766/
```

The app opens on demo data. Drop in your own two CSV exports to audit your store. Your files are processed on your own computer.

**Optional AI assistant:** ask questions about your audit in plain English ("which products are missing?"). It answers from your audit data offline. To get fuller answers from Claude, set `ANTHROPIC_API_KEY` before `npm start`. The guided migration workflow (`/workflow.html`) can optionally use OpenAI (`OPENAI_API_KEY`, `OPENAI_MODEL`); see [ARCHITECTURE.md](ARCHITECTURE.md).

## License

Copyright © 2026 Mohammad Hamza Khan. All rights reserved. The source is visible for evaluation. Using, copying or reselling it requires permission; see [LICENSE](LICENSE).

---

## Detailed guide: catalog audit

A local, read-only WooCommerce → Shopify catalog comparison prototype. Use the hosted app or serve this directory locally with `python3 -m http.server 8765` and open `http://localhost:8765`. No API key or third-party package installation is required. The page starts with clearly labeled synthetic demo data. `sample-report.html` is the downloadable report generated from those same fixtures.

## What works

- Upload two UTF-8 product CSV exports (10 MB and 5,000 data records maximum per file).
- Match simple products and variations by exact, case-sensitive SKU, trimming outer whitespace.
- Flag unmatched/blank/duplicate SKUs for human review; duplicates block field comparisons.
- Compare exact decimal regular prices after confirming equivalent currency and pricing basis. Sale-priced source items are held for review.
- Assess publication fields for matched source records marked published. Destination metadata is inherited by handle across variant records.
- Filter/search findings, inspect evidence, record notes and mark intentional changes as expected.
- Download a standalone HTML report, including notes, all findings, coverage and skipped records. Open that report and use the browser Print command to save a PDF if desired.

## Save, reopen and recheck

1. Run an audit and add review notes. Expected changes require a note.
2. Choose **Save project** to download a JSON file containing both raw exports and review decisions. **Open project** restores that file and recalculates findings from the exports. Project files may be up to 50 MB; each embedded export is still limited to 10 MB.
3. Choose **Recheck updated Shopify CSV** after correcting the destination. The original WooCommerce export and pricing assumptions stay fixed. Confirm that the new export belongs to the same migration and pricing basis.
4. Review what is new, unchanged, reopened, or cleared by checks. A disappeared finding is reported separately when a fix cannot be verified—for example when a record is missing or its check is disabled.
5. Save again and download the updated HTML report for handover.

Review decisions carry forward only for unchanged evidence with a stable, nonblank SKU and matching source/settings context. Changed evidence reopens the finding and shows its previous note. Blank-SKU findings always require fresh review. A project stores the current audit and its immediately preceding baseline, not an unlimited history; save separate files to retain earlier versions.

For a quick walkthrough, select **Try demo fixes** in the initial demo: the corrected tote price and cap publication settings clear two checks. `sample-project.json` and `sample-recheck-report.html` show this workflow with synthetic data. Saved projects contain the raw catalog data and notes; share a report when recipients only need the findings.

## Input requirements

WooCommerce headers: `Type`, `SKU`, `Name`, `Regular price`. Optional `Published`, `Sale price`.

Shopify headers: `URL handle` / `Handle`, `Title`, `SKU` / `Variant SKU`, `Price` / `Variant Price`. Optional `Published on online store` / `Published`, `Status`, `Product image URL` / `Image Src`. Both modern and legacy schemas are supported; duplicate aliases are rejected rather than silently choosing one.

Use standard English-header product exports, not inventory exports, translated schemas or custom plugin schemas. Missing prices or publication values are never assumed to be valid. Keep source and destination exports complete and close in time. SKU renaming can produce unmatched records even when a product was transferred successfully.

Variable/grouped parent records and other unsupported WooCommerce product types are listed as skipped. Shopify extra image-only rows are excluded from variant counts. Blank-SKU records cannot be matched. Record numbers refer to nonempty CSV data records, excluding the header, not physical text line numbers.

## Deliberate limits

This is a prototype tested with synthetic fixtures, not validated on customer migrations. It does not inspect live stores, check redirects, compare images, test checkout, verify variant options, assess inventory, import records, correct a store or certify a launch. It does not use fuzzy matching, and the optional AI assistant only explains audit findings; it never changes them. Field differences are observations, not proof of a migration defect. Source publication checks cover only records explicitly marked `1`; parent publication semantics are not reconstructed.

Pricing intent, tax treatment, currency and scheduled sales need customer context. Price checks are disabled unless the reviewer confirms a comparable basis. The prototype compares WooCommerce regular prices with Shopify variant prices, and sends any source record with a sale price to manual review.

All processing is browser-local. No files or telemetry are sent to a server. No image URLs from exports are fetched. Save a project before reloading or replacing inputs. The app warns before discarding unsaved reviews; optional “Keep a draft on this browser” saves the current completed audit in IndexedDB. Restore it after reloading, or clear it using the draft control. Drafts stay on that browser and origin and may be removed by browser cleanup; keep downloaded JSON backups. Browser downloads contain catalog information; save them where appropriate for the project.

## Development

The only dependency is the Anthropic SDK, used by the optional assistant. Run tests with Node.js 22+:

```sh
npm test           # audit engine, projects, workflow and assistant (51 tests)
npm run test:api   # local server API (2 tests)
```

Files: `core.js` is the CSV parser and audit engine; `project.js` handles project persistence and rechecks; `report.js` generates escaped standalone reports; `demo.js` contains synthetic fixtures; `workspace.js` handles coverage notices, CSV export and opt-in draft storage; `app.js` controls the paginated browser interface.

To regenerate demo exports and report:

```sh
node build-sample.cjs
```

## Format references

- [WooCommerce product CSV documentation](https://woocommerce.com/document/product-csv-importer-exporter/)
- [Shopify current and legacy product CSV documentation](https://help.shopify.com/en/manual/products/import-export/using-csv)

Checked November 5, 2026. These documents describe platform formats, not endorsement of this prototype.
