# Phase I — Test Plan

Everything built for **Summary of Changes (21 Oct 2026), Phase I**, with where to
exercise it, which login to use, and what counts as a pass.

Point 1's "roles and responsibilities of administrators" is **out of scope** —
the reply never came, so no inspector hierarchy was introduced.

## Before you start

| | |
|---|---|
| Stack | `docker compose up -d` — site at `http://localhost:3101`, API at `http://localhost:8101` |
| Admin | `admin@dcts.gov.in` / `SecurePass123!` |
| Inspector | `inspector@dcts.punjab.gov.in` / `Inspector@2025` — covers **Ludhiana** and **Gurdaspur** only |
| Firms | every `test_*@gmail.com` account uses `Sky@2025` |
| Prescription reading | needs `GEMINI_PROJECT_ID` set and a key at `~/.gcp/dcts-gemini.json`. Leave the project id empty and prescriptions are accepted unread — the rules still run on whatever is typed in |
| Dispensable stock | only **Test Retail Pharmacy 1** holds any (Alprazolam, Schedule H, batches `RX-TEST-01` and `BT 2026-01`). The hospital and de-addiction logins need stock shipped to them first |

Automated tests: `docker compose exec backend uv run pytest tests -q` — **198 pass**.

Tabs inside Inventory are client-side, so a tab can't be linked directly;
"→ *Tab*" means open the page and click that tab.

**Reach every `/inspector/*` and `/admin/*` page through the sidebar, not by
typing the URL.** A cold load of a staff sub-route currently bounces to the
portal dashboard — the layout checks the token before the persisted store has
rehydrated. Logged separately; it predates this work. Firm (`/dashboard/*`)
URLs load directly.

## Run of 29 Oct 2026

Carried out in the browser against the local stack, as the inspector, the C&F
agent, the retailer and the admin in turn.

| | |
|---|---|
| Passed | P1-01, P1-03 … P1-09, P2-01 … P2-06, P4-01 … P4-04, P4-06 |
| Partly passed | **P4-05** — the payload carries the payment fields, the inspector table renders none of them |
| Not demonstrable | **P1-02** — all 4 `transaction_log` rows involve a Ludhiana or Gurdaspur firm, so there is no out-of-district movement to exclude. Covered by `test_inspector_scope.py::test_transaction_list_only_shows_movements_in_scope` |
| Point 3 | verified live on the same stack, see the prescription entry in `CHANGES.md` |

Defects found, all logged separately: the staff deep-link bounce above; the
C&F **Batches** tab never listing an on-behalf batch; `chk_batch_qty` and
`chk_batch_dates` missing from the schema; retailers absent from every
firm-management screen; `transactionPage.dispensing` rendering as a raw key and
every non-manufacturer firm labelled "C&F"; document uploads audited with no
actor and batch registrations with no summary; mojibake punctuation in
`en.json`.

Test data left behind in the dev database: external manufacturer **Probe
Formulations** (`MFR-20261029-76WM3`, Gujarat), its pending Tramadol molecule
approval, batch **PROBE-OB-01** (60 units in Test C&F Agent 1's ledger), and
the inactive district **Vadodara**. Also batch `RX-TEST-01` and three
dispensing sales from the point 3 run.

---

## Point 1 — Inspector module

District bonding is now actually enforced. Before this, an inspector with two
districts could only work in one, and three endpoints ignored districts
entirely.

| ID | Change | Where to test | Account | What to test |
|---|---|---|---|---|
| P1-01 | Firm list and every act-on-a-firm gate read the `inspector_district` join table instead of a single primary-district column | `/inspector/firms` | Inspector | Firms from **both** Ludhiana and Gurdaspur are listed, and both can be approved/rejected. Nothing from Bathinda appears — `test_cfa2@gmail.com` (Test C&F Agent 2) is the control: it must be absent |
| P1-02 | `GET /v1/inventory/transactions` was returning **every** transaction in the state to any inspector | `/inspector/transactions` | Inspector | Only movements with a Ludhiana or Gurdaspur firm on one end. Cross-check against the same page as Admin, which should show strictly more |
| P1-03 | `GET /v1/inventory/stock?target_node_id=` let an inspector read **any** firm's ledger | API only — no UI uses this parameter: `curl -H "Authorization: Bearer <inspector token>" "http://localhost:8101/v1/inventory/stock?target_node_id=<a Bathinda firm's node_id>"` | Inspector | 403. The same call with a Ludhiana firm's id returns its ledger |
| P1-04 | `GET /v1/inspector/documents/view` signed a CloudFront URL for **any** S3 key. New `services/inspector_documents.py` resolves the owning firm first | `/inspector/firms` → any firm's document links | Inspector | Licence/GST documents of in-district firms open. Hand-edit the `key=` parameter to a Bathinda firm's document and it must be refused, as must an unknown key |
| P1-05 | Inspectors could create, rename, deactivate and **delete districts** — the master defining their own scope. Create/update/delete and the full (active + inactive) listing are now admin-only | `/admin/geography` | Both | Admin can edit districts. The inspector has no Masters nav entry, and the four write routes under `/v1/admin/districts` refuse them. The public `GET /v1/geography/districts` still works for everyone — sign-up dropdowns need it — and lists **active** districts only |
| P1-06 | Inspectors could mutate the state-wide product master. The create/update/delete routes are now admin-only; reading stays open to inspectors, which is what their own screens need | `/admin/formulations` | Both | Admin can add, edit and delete a molecule. An inspector can still **see** the list (`GET /v1/inspector/formulations`) but `POST` / `PUT` / `DELETE` must be refused |
| P1-07 | New `PATCH /v1/admin/inspectors/{id}` with an **Edit details** modal. Name and phone were the only inspector fields with no edit path | `/admin/inspectors` | Admin | Edit an inspector's name and phone; the row updates. District assignment is unchanged by this |
| P1-08 | New `GET /v1/inspector/me/districts` — an inspector could not previously see their own covered set | `/inspector` | Inspector | The **My districts** card and the sidebar both list Ludhiana and Gurdaspur, with the primary one marked |
| P1-09 | `proxy.ts` sends inspectors to `/inspector` instead of bouncing them through `/admin` | `/sign-in` | Inspector | Signing in lands on `/inspector` directly, with no flash of an admin page or a redirect loop |

Automated: `backend/tests/test_inspector_scope.py` (9 tests).

**By design:** `inspector_district`'s primary key is the district alone, so a
district cannot be assigned to two inspectors. `/admin/inspectors` states the
rule — "each district has at most one inspector, while one inspector may cover
multiple districts" — so this is intended, not a modelling slip.

**Not covered by this module:** wholesalers and retailers never appear in
`/inspector/firms` (`INSPECTOR_MANAGED_TYPES`), and the inspector's transaction
list omits patient dispensing, which the admin's includes. Both are
pre-existing and both are decisions rather than bugs, but they bear on what an
inspector can actually supervise.

---

## Point 2 — Production verification & MFCR tracking

Punjab's tracked chain now starts at its C&F agents, so stock entering from an
out-of-state manufacturer has a traceable origin.

| ID | Change | Where to test | Account | What to test |
|---|---|---|---|---|
| P2-01 | A C&F records an **out-of-state manufacturer** as an ordinary `node_registry` row flagged `is_external_manufacturer` — no Cognito account, non-Punjab state, `created_by_node_id` = the recording C&F | `/dashboard/inventory` → **Manufacturers** | `test_cfa1@gmail.com` | Record one (there is already *Himalaya Formulations*, Solan, Himachal Pradesh). It appears in the C&F's own list only. Its district is created inactive, so it must **not** appear in any Punjab district dropdown. It can never sign in |
| P2-02 | **Molecule approvals on behalf** — create, re-upload, withdraw, add SKUs, via an `mfr_node_id` on the existing `/v1/firms/me/molecule-approvals*` endpoints | `/dashboard/molecule-approvals` | `test_cfa1@gmail.com` | The manufacturer selector drives every call. Submit an approval for a recorded manufacturer, add a SKU, withdraw it. A C&F must not be able to act for a manufacturer it did not record |
| P2-03 | Review routing follows the **recording C&F's** district, not the manufacturer's out-of-state one — otherwise it falls to admins instead of the local inspector | `/inspector/firms` → *Review queues* → Molecule approvals | Inspector | The approval filed by Test C&F Agent 1 (Gurdaspur) reaches this inspector, even though the manufacturer is in Himachal Pradesh |
| P2-04 | **Batch registration on behalf.** `register_batch` now separates the *principal* (whose batch-number namespace it is) from the *holder* (whose ledger is credited) | `/dashboard/inventory` → **Batches** | `test_cfa1@gmail.com` | The manufacturer picker filters the SKU list. Registering credits the C&F's ledger, not the manufacturer's. A C&F with no valid licence, or not authorized for the drug, must be refused — the same bar as receiving a shipment |
| P2-05 | `qty_released` stays 0 on those batches — the goods never sat with the manufacturer inside DCTS, and the full quantity would trip `chk_batch_qty` on any later destruction | after P2-04 | — | `select batch_no, qty_released from batch_registry where batch_no = '<yours>'` → 0. Then put the batch through destruction and confirm it does not fail |
| P2-06 | The audit row names **both** the acting C&F and the principal | `/admin/audit-trail` | Admin | The batch-registration entry identifies who acted and whose batch it is |

Automated: `backend/tests/test_cf_inventory.py` (15 tests).

---

## Point 3 — Prescription management

A prescription cannot be dispensed against twice, expires after 30 days, and
cannot be re-used too soon. It is read when the sale is **previewed**, every
rule runs before it is saved, and **nothing about the patient is kept** — not
the name, not the drugs, not the image.

Seeded rules: Schedule H, H1 and X all at **30 days validity / 15 days re-use
gap** (`prescription_validity_rule`, editable in the table).

Dispensing lives at `/dashboard/inventory` → **Patient dispensing**, account
`test_ret1@gmail.com`.

> The real prescription already used in testing is **spent** — it will block.
> Use fresh prescription photos for anything expecting a pass.

| ID | Change | Where to test | Account | What to test |
|---|---|---|---|---|
| P3-01 | The prescription is read by Gemini 2.5 Flash on Vertex AI (`asia-south1`) at preview, and the reading is shown to the pharmacist | Patient dispensing → fill the form → **Preview** | `test_ret1@gmail.com` | The panel shows patient, prescriber, clinic, date and the drugs read, so the paper can be checked against what the system understood. These values live for that one request only |
| P3-02 | **Layer 1 — what the page says.** Four fields (patient, date, drugs, doctor); three of four agreeing is a match. All four three-field combinations are stored as digests, so it is one indexed lookup, not a scan | Preview the **same** prescription twice | `test_ret1@gmail.com` | Second attempt is blocked: *"… was already dispensed against this prescription on …"*, Confirm disabled. Re-photograph the page (tilt, re-crop, brighten) and it should still catch it — measured at 6 of 8 with layer 2 |
| P3-03 | **Layer 2 — what is on the page.** A DISPENSED stamp means another pharmacy filled it, whatever the digests say. Its (pharmacy, date) digest identifies which dispensing | Preview a stamped prescription | `test_ret1@gmail.com` | A stamp is detected and reported. Many prescriptions sharing one stamp is a pad stamped in bulk — that is flagged to an inspector, **not** blocked |
| P3-04 | **30-day expiry**, measured from the prescription's own date | Patient dispensing | `test_ret1@gmail.com` | A prescription dated 31+ days ago is refused; 30 days exactly passes. Inside 5 days of expiry (`NEAR_EXPIRY_DAYS`) gives a warning, not a block |
| P3-05 | **15-day re-use gap**, scoped by `drug_code` from the batch — not by the transcribed drug list, which agreed on only 1 of 16 re-readings | Patient dispensing | `test_ret1@gmail.com` | The same molecule inside 15 days is refused. A **different** drug on the same prescription is allowed, so a multi-drug prescription can legitimately be split between pharmacies, and a second prescription written the same day for something else is not refused |
| P3-06 | A dispense now **requires** a prescription date; where it cannot be read the form asks for it, and `date_source` records whether a human or the reading supplied it | Patient dispensing | `test_ret1@gmail.com` | Upload a prescription whose date will not read — the form demands the date. A future date is refused. `select date_source from prescription` distinguishes the two sources |
| P3-07 | **Nothing identifying is stored.** Digests are HMAC keyed by `PRESCRIPTION_HASH_PEPPER` — a patient name or a clinic name is small enough to enumerate, so an unkeyed digest would be reversible by anyone holding the table | after any dispense | — | `select * from prescription` — dates, legibility, counters and digests only. No patient name, no doctor, no clinic, no drug list, no model response |
| P3-08 | **The image is deleted once read**, every S3 version of the key. The bucket is versioned, so an ordinary delete would leave it retrievable behind a delete marker | after any dispense | — | The S3 key is gone: 0 versions, 0 delete markers. A lifecycle rule expiring `documents/prescription/` after a day is the backstop for an abandoned preview |
| P3-09 | A firm's prescriptions are no longer served by `/v1/firms/documents/view` — this was the actual "view prescription" capability | `/dashboard/transactions` | `test_ret1@gmail.com` | No prescription view link anywhere. Calling the endpoint with a prescription key is refused |
| P3-10 | Poor legibility and low model confidence **warn**, they do not block — a pharmacist with the paper in hand is the better judge | Patient dispensing with a washed-out photo | `test_ret1@gmail.com` | A warning appears and Confirm stays enabled |
| P3-11 | A drug not found among those read off the prescription warns rather than blocks, since the drug list is the least stable field | Patient dispensing, dispensing a drug the prescription does not name | `test_ret1@gmail.com` | *"… was not found among the drugs read off this prescription"*, Confirm still enabled |
| P3-12 | A document is never read twice — the file hash short-circuits it | Preview the same file twice without confirming | `test_ret1@gmail.com` | The second preview returns instantly and the reading panel says *"Already on record — read when it was first presented. The patient's details are not kept."* rather than claiming the fields were unreadable |

Automated: `test_prescription_identity.py` (22), `test_prescription_rules.py`
(26), `test_prescription_flow.py` (22), `test_prescription_analysis.py` (34).
The Gemini and S3 stubs count their calls, because not reading one document
twice is the design, not an optimisation.

**Verified live** on 29 Oct 2026: first dispense passed, the same paper was
blocked on re-presentation, the image was gone from S3, and the stored row held
no plaintext.

---

## Point 4 — Transaction & payment management

| ID | Change | Where to test | Account | What to test |
|---|---|---|---|---|
| P4-01 | `PaymentModeEnum` (**UPI, RTGS, NEFT, CHEQUE**) replaces an unvalidated `String(30)`. Retired values (BANK_TRANSFER / CARD / CASH / OTHER) still read back on historical rows — `transaction_log` is append-only — but are no longer offered or accepted | `/dashboard/inventory` → **Outward** / **Outbound** → dispatch form | `test_manu1`, `test_cfa1`, `test_whl1` | The dropdown offers exactly those four. Posting any other value to the API is rejected. Old rows still render |
| P4-02 | **Cheque capture** — `cheque_no` + `cheque_image_s3_key`, with `chk_txn_cheque_details` keeping both empty for every other mode | same dispatch form | any dispatching firm | Pick Cheque: number and photo both become required. Switch away: both clear and are not saved. The photo uploads on **confirm**, not preview — preview relaxes only the photo |
| P4-03 | A **Payment** section split out from Documents on the admin transaction detail page, and every document is a working **View** link (invoice, e-way bill, payment proof, cheque photo) instead of the text "Attached" | `/admin/transactions/01M60TJJ19Q9EQJ34CCFQVSXBF` — the existing cheque transaction | Admin | Payment mode, reference and cheque number appear in their own section. All four document links open |
| P4-04 | A **Payment** column on the admin transactions table plus a payment-mode legend beneath it; the detail page lists the modes. Mode labels moved out of hardcoded English into `en.json` / `pa.json` | `/admin/transactions` | Admin | The column and legend render. Switch to Punjabi — the mode labels translate |
| P4-05 | Payment mode / reference / cheque number added to the admin **and inspector** transaction payloads — inspectors previously saw no payment data at all | `/inspector/transactions` | Inspector | Payment data is present for in-district transactions |
| P4-06 | `/v1/firms/documents/view` now whitelists a firm's own **invoice** and **e-way bill**. It only allowed the payment proof, so a firm got 403 on its own invoice | `/dashboard/transactions` | any dispatching firm | A firm can open its own invoice and e-way bill. Another firm's documents are still refused |

Automated: `backend/tests/test_payment_cheque.py` (9 tests).

---

## Still open

Not defects — decisions that have not been made yet.

| | |
|---|---|
| **Schedule X retention** | Schedule X prescriptions may have to be kept two years, unlike H and H1. Deleting the scan would breach that, so retention needs settling per schedule before production |
| **`customer_sale.customer_name` and the encrypted Aadhaar** | Untouched, pending the same question about the Schedule H1 register |
| **No override for a false block** | Two prescriptions for one patient, by one doctor, on one day, for the same drug would be refused |
| **Layer 2 depends on pharmacies stamping** | The lever that would make duplicates detectable by design is DCTS marking the paper itself at dispense time |
| **Terraform not applied** | The `documents/prescription/` lifecycle rule and `s3:DeleteObjectVersion` / `s3:ListBucketVersions`. Deletion works in dev on developer credentials; a production role would fail the version delete |
| **Who owns retailers** | Overlaps the excluded part of point 1. Retail pharmacies appear in no firm-management screen in either portal, yet they hold stock and dispense to patients |
