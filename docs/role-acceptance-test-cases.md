# Role Acceptance Test Cases

## Test Scope

Run these tests against the local stack at `http://localhost:3000`.
Use a new invoice number and batch number for every movement test.

## Role Login Coverage

| ID | Role | Portal | Acceptance test | Expected result |
|---|---|---|---|---|
| AUTH-01 | Admin | `/admin` | Sign in and open Monitoring, Registry, Approvals, Stocks, and Masters. | Admin dashboard and all grouped sub-tabs are available. |
| AUTH-02 | Inspector | `/inspector` | Sign in and open firms and review tabs. | District-scoped review queues are available. |
| AUTH-03 | Manufacturer | `/dashboard` | Open Molecule approvals and Inventory. | Can manage molecule documents/SKUs and register batches when the selected molecule approval is active. |
| AUTH-04 | C&F agent | `/dashboard` | Open Drug authorizations, Inventory, and Partners. | Can manage multi-drug licences and trade only when both its distribution licence and the selected drug's authorization are valid. |
| AUTH-05 | Wholesaler | `/dashboard` | Open Drug authorizations and Inventory. | Can transact only drugs with active, unexpired authorizations. |
| AUTH-06 | Retailer | `/dashboard` | Open Inventory and record a customer sale. | Can sell only authorized, non-expired batches held in stock. |
| AUTH-07 | Hospital | `/dashboard` | Sign in and open the dashboard. | Approved destination account can view its portal and receive permitted stock. |
| AUTH-08 | De-addiction centre | `/dashboard` | Sign in and open the dashboard. | Approved destination account can view its portal and receive permitted stock. |

## Licence and Transaction Coverage

| ID | Role(s) | Steps | Expected result |
|---|---|---|---|
| LIC-01 | Manufacturer | Set the firm-level licence expiry to the past while leaving a molecule approval active; register a batch for that molecule. | Batch registration succeeds. |
| LIC-02 | Manufacturer | Expire the approval document for Drug A; try to register or dispatch a Drug A batch. | Drug A is blocked with an approval-expired message. |
| LIC-03 | Manufacturer | Keep Drug B approval active and transact Drug B after Drug A expires. | Drug B remains available. |
| LIC-04 | C&F | Set the C&F distribution licence expiry to the past; attempt receive, accept, dispatch, and return. | All C&F stock movements are blocked. |
| LIC-04A | C&F | Open Drug authorizations, create one licence, select two or more drugs, enter its number/authority/expiry, and upload the document. | One submission creates linked pending authorizations for every selected drug, all carrying the same licence number. |
| LIC-04B | C&F + Inspector/Admin | Approve the C&F authorization(s), then receive or dispatch one selected drug and one unselected drug. | The selected drug can move; the unselected drug is blocked until added to an active C&F drug licence. |
| LIC-05 | Wholesaler/Retailer | Expire an authorization for Drug A and keep Drug B authorization active. | Drug A is blocked; Drug B remains available. |
| LIC-06 | All trading roles | Attempt movement of a batch whose batch expiry is in the past. | Dispatch and sale are blocked; destruction workflow remains available. |
| TXN-01 | Manufacturer/C&F/Wholesaler | Dispatch a valid batch with vehicle number, logistics partner, and phone. | All three transport details are required and appear in transaction views. |
| TXN-02 | Receiver | Accept an initiated shipment. | Stock is credited only after acceptance and transaction status becomes confirmed. |
| TXN-03 | Admin | Search Transactions with part of a batch number. | Matching movements and transport details are returned. |
| TXN-04 | Admin | In Insights, enter a batch number in Batch trace. | Ordered batch movement history is displayed. |

## Monitoring and Compliance Coverage

| ID | Role | Steps | Expected result |
|---|---|---|---|
| MON-01 | Admin | Open Monitoring > Insights. | Dispatched quantity, Accepted quantity, Destroyed quantity, and Expired stock are the only trend metrics. |
| MON-02 | Admin | Open Expiry watch and switch between Expired and Within 30 days. | Drug, batch, stockholder, in-hand quantity, and expiry details are shown. |
| MON-03 | Admin | Accept a controlled-drug shipment that changes a recipient holding from at/below its cap to above the cap. | An alert-only Suspicious movements row shows batch, sender, recipient, holding before, holding after, and cap. |
| MON-04 | Admin | Open the dashboard Action Center after MON-03. | Suspicious movements count reflects cap-crossing alerts, not rejected/cancelled transactions. |
| MON-05 | Admin | Open Monitoring > Audit trail, perform a document view/download and a profile/action change, then filter/export. | Activity is recorded; CSV export works and is itself audited. |
| MON-06 | Inspector | Open expiry stock and approval queues. | Data is limited to the inspector's assigned district scope. |

## Document Feedback Audit

| Document item | Current result |
|---|---|
| Monitoring: batch trace, expiry watch, district flow, transaction discovery, audit trail | Implemented. |
| Suspicious movement = recipient stock cap crossing, alert-only | Implemented for newly accepted qualifying movements. |
| Trend: dispatched and accepted quantity, district flow | Implemented; Destroyed quantity and Expired stock are also available. |
| Remove anomaly rate and Schedule-X share | Implemented. |
| GSTIN/document verification | Implemented in code. Live external GSTIN verification additionally requires configured provider credentials. |
| Bilingual English/Punjabi support | Implemented; test key pages in both languages. |
| CIN optional / XLN wording removed / optional custom dosage-strength input | Implemented. |
| Molecule-approval document expiry optional | Superseded by the later approved requirement: expiry is mandatory. |
| Fixed unit list only | Superseded by the later approved Other/custom-value requirement. |
| Per-drug licence for every stakeholder | Implemented for manufacturers, wholesalers, retailers, and C&F agents. C&F keeps its general distribution licence and can create one additional drug licence covering multiple selected molecule names. |
| 2FA and encryption for production | Deployment/security configuration work; not covered by local application acceptance tests. |

## Execution Record

Automated verification completed:

- One real Cognito account seeded and authenticated for every role above.
- Authentication API returned the expected role for all eight roles.
- Targeted inventory licence tests passed.
- Frontend type check, translation consistency check, backend compilation, and database migrations passed.
