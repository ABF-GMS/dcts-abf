# How the System Works — Plain-English Guide

*Written for anyone — no technical background needed.*

This guide explains **what the Drug & Controlled-substance Tracking System (DCTS)
does** and **how it works**, step by step. If you only read one document, read
this one.

---

## 1. What problem does this solve?

Certain medicines in India are **controlled substances** — drugs that can be
misused, so the government must know where every batch is at all times. Today
that tracking happens on paper and in disconnected spreadsheets, which makes it
slow and easy to lose track of stock.

**DCTS is a single online system** where:

- Drug **manufacturers** record every batch they produce.
- Every **movement** of stock — manufacturer to distributor, distributor back to
  manufacturer — is logged with an invoice.
- The **Drug Inspector** (the regulator) can see the whole picture: who holds
  what, where it came from, and where it went.
- When stock has to be **destroyed** (expired or damaged), it can only happen
  with the Inspector's written approval.

Think of it as a **digital logbook for controlled medicines** that everyone in
the supply chain writes into, and the regulator can read.

---

## 2. Who uses the system?

There are four kinds of users. Each one logs in at the same website and is
automatically taken to their own dashboard.

| User | Who they are | What they do |
|------|--------------|--------------|
| **Manufacturer** | A pharma company that *produces* the drugs | Registers production batches, ships stock to C&F agents and wholesalers, requests destruction of bad stock |
| **C&F Agent** | A "Carrying & Forwarding" agent — a warehouse/logistics partner that *holds and forwards* stock for a manufacturer | Receives shipments, dispatches onward to wholesalers and retailers, returns stock upstream |
| **Wholesaler** | A pharma wholesaler/distributor | Receives stock from manufacturers and C&F agents, dispatches onward to retailers, returns stock upstream |
| **Retailer** | A pharmacy / chemist / retail outlet | Receives stock from C&F agents and wholesalers, dispatches onward to hospitals / de-addiction centres, sells to walk-in customers, returns stock to its supplier |
| **Hospital** | A hospital pharmacy / dispensary | Receives controlled stock from retailers (consumes it — end of the chain) |
| **De-addiction Centre** | A de-addiction / rehab facility | Receives controlled stock from retailers (consumes it — end of the chain) |
| **Inspector** | A government Drug Inspector (Punjab State Drugs Controller) | Approves new firms (incl. hospitals & de-addiction centres), manages the official drug list, approves destruction of stock |
| **Admin** | The system administrator | Oversees everything — system-wide statistics and full control over all accounts |

Stock flows down the chain **Manufacturer → C&F Agent → Wholesaler → Retailer**,
and from the retailer outward to **hospitals, de-addiction centres, or walk-in
customers**. A retailer may be supplied by anyone except the manufacturer; each
step up to the retailer can also return stock back to whoever supplied it.
(C&F → Wholesaler additionally requires an approved partnership link between the
two firms.)

A retailer's outbound options:

- **Hospital / De-addiction centre** — registered firms with their own UFID.
  They sign up and are verified by an inspector (with a healthcare-specific
  document set — no CIN, GST optional), and the dispatch is acknowledged like
  any other shipment.
- **Customer** — a walk-in end consumer with no UFID and no account. This is a
  terminal, single-phase sale: the retailer's stock is decremented immediately
  and there is nothing to acknowledge.

Super-stockists are planned for a later phase.

```mermaid
graph LR
    M[Manufacturer<br/>makes the drugs] -->|ships stock| C[C&F Agent]
    M -->|ships stock| W[Wholesaler]
    C -->|ships stock| W
    C -->|ships stock| R[Retailer<br/>pharmacy / chemist]
    W -->|ships stock| R
    R -->|ships stock| H[Hospital]
    R -->|ships stock| D[De-addiction<br/>Centre]
    R -->|sells| Cu[Customer<br/>no UFID]
    C -.returns.-> M
    W -.returns.-> M
    W -.returns.-> C
    R -.returns.-> C
    R -.returns.-> W
    I[Inspector<br/>the regulator] -.watches everything.-> M
    A[Admin<br/>system owner] -.manages all accounts.-> M
```

---

## 3. The big picture — a batch's life

Here is the entire journey of a batch of medicine, from the day it's made to the
day it's used up or destroyed:

```mermaid
graph TD
    A[Manufacturer registers<br/>a new batch] --> B[Stock sits in the<br/>manufacturer's inventory]
    B --> C[Manufacturer ships packs<br/>to a C&F Agent or Wholesaler]
    C --> D{Receiver checks<br/>the delivery}
    D -->|Accepts| E[Stock is now in the<br/>receiver's inventory]
    D -->|Rejects| B
    E --> K[Receiver ships onward<br/>down the chain<br/>→ Wholesaler → Retailer]
    K --> D
    E --> F[Receiver returns<br/>some packs to its supplier]
    F --> G{Supplier checks<br/>the return}
    G -->|Accepts| E
    G -->|Rejects| E
    B --> H[Stock expires or<br/>is damaged]
    H --> I[Manufacturer requests<br/>destruction]
    I --> J[Inspector approves,<br/>stock is destroyed]
```

Every arrow in that diagram is a recorded event with a date, an invoice, and the
person who did it. Nothing moves silently.

---

## 4. Getting started — registering a firm

Before a company can do anything, it must be **registered and approved**.

### The self-service way

1. The company goes to the sign-up page and fills in a form: its legal name,
   trade name, drug licence number, GST number, address, contact person, and so
   on. It also uploads scanned documents (drug licence, GST certificate, photos
   of the premises).
2. The account is created in a **Pending** state. The company can log in, but it
   **cannot ship or receive stock yet**.
3. The system automatically checks the GST number against the government's GST
   database in the background.
4. An **Inspector reviews** the application — looks at the documents and the
   automated checks — and either **approves** or **rejects** it.
5. On approval, the firm is given a permanent **UFID** (Unique Firm ID), for
   example `MFR-20260514-A1B2C`. This is the firm's public identity in the
   system forever.
6. If rejected, the Inspector gives a reason, and the firm can fix the issues and
   **re-apply**.

### The in-person way

An Inspector can also register a firm directly — useful when a company applies in
person at the office. The Inspector enters the details, the firm is **approved
immediately**, and the system produces a one-time password to hand over.

```mermaid
graph TD
    S[Company fills in<br/>the sign-up form] --> P[Account created<br/>status: PENDING]
    P --> AC[Automatic GST &<br/>document checks run]
    AC --> R{Inspector<br/>reviews}
    R -->|Approve| AP[Status: APPROVED<br/>UFID assigned<br/>firm can now trade]
    R -->|Reject| RJ[Status: REJECTED<br/>reason given]
    RJ -->|firm fixes & resubmits| P
```

> **What is a UFID?** It's the firm's licence-plate inside DCTS. It's only handed
> out when a firm is *approved*, so every UFID belongs to a verified, legitimate
> firm. When one firm ships to another, it identifies the destination by UFID.

---

## 5. Recording stock — batches and packs

A **batch** is one production run of one drug — for example, "50,000 tablets of
Drug X, made on 1 March, expiring 1 March 2028."

Stock is counted in **packs**, not loose units. When a manufacturer registers a
batch, they enter:

- **Which drug** it is (chosen from the official list the Inspector maintains).
- The **pack size** — how many units are in one pack (e.g. 10 tablets per strip).
- The **number of packs** produced (e.g. 5,000 packs).

The system multiplies these: 5,000 packs × 10 = 50,000 total units.

From then on, **everything happens in whole packs**. You can ship 6 packs or
12 packs, but never "half a pack" or an odd number of loose tablets. This keeps
the counting clean and matches how medicines are actually boxed and moved.

---

## 6. Moving stock — the "two-person handshake"

This is the most important idea in the system, so it gets its own section.

When stock moves from one firm to another, **it is not instantly transferred**.
Instead it works like a **signed delivery** — the courier hands over the parcel,
but it only counts as "received" once the recipient signs for it.

DCTS does the same thing in two steps:

### Step 1 — the sender ships ("Initiated")

The manufacturer creates a dispatch: which batch, how many packs, the invoice
number, and the destination C&F Agent's UFID.

The moment they do this:
- The packs **leave the manufacturer's inventory**.
- The packs **do not yet appear** in the C&F Agent's inventory.
- They are shown as **"in transit"** — visible to both sides, owned by neither.

### Step 2 — the receiver responds

The C&F Agent sees the incoming shipment and chooses one of:

- **Accept** — "Yes, we got it." The packs now land in the C&F Agent's inventory.
  The handshake is complete.
- **Reject** — "We didn't get this / it's wrong." The packs **go straight back**
  into the manufacturer's inventory, with a reason recorded.

The sender also has an option while the shipment is still in transit:

- **Cancel** — the manufacturer can pull back a shipment the receiver hasn't acted
  on yet. The packs return to the manufacturer's inventory.

```mermaid
graph TD
    Start[Manufacturer creates<br/>a dispatch] --> Init[IN TRANSIT<br/>packs left sender,<br/>not yet with receiver]
    Init -->|C&F Agent accepts| Conf[DELIVERED<br/>packs now in<br/>C&F Agent inventory]
    Init -->|C&F Agent rejects| Rej[RETURNED<br/>packs back with<br/>manufacturer]
    Init -->|Manufacturer cancels| Can[CANCELLED<br/>packs back with<br/>manufacturer]
```

**Why do it this way?** Because at no point can stock "vanish." It is always
either fully with the sender, fully with the receiver, or clearly marked as in
transit. There is no moment where a batch is counted twice or counted by nobody.

### Returns work exactly the same way

When a C&F Agent sends stock **back** to a manufacturer (expired, overstocked,
damaged, etc.), it's the same two-step handshake — just in the opposite
direction. The C&F Agent initiates the return, and the manufacturer accepts or
rejects it.

---

## 7. The stock ledger — who holds what

Every firm has a **stock ledger**: a live list of every batch they currently
hold, and how many packs of each. For each batch it shows:

- **In hand** — packs the firm currently owns and can ship.
- **In transit (incoming)** — packs heading toward them, not yet accepted.
- **In transit (outgoing)** — packs they've shipped, not yet accepted by the
  receiver.

The Inspector and Admin can view **any** firm's ledger. A normal firm sees only
its own.

---

## 8. Destroying stock — a two-stage approval

Controlled drugs cannot just be thrown away. Destroying stock needs the
**Inspector's approval, twice**.

```mermaid
graph TD
    A[Manufacturer requests destruction<br/>which batch, how many packs, why] --> B[Status: PENDING]
    B -->|Manufacturer changes mind| X[CANCELLED]
    B --> C{Inspector reviews<br/>the request — Stage 1}
    C -->|Rejects| D[REJECTED — end]
    C -->|Approves the intent| E[APPROVED<br/>now upload proof]
    E --> F[Manufacturer uploads a<br/>destruction certificate<br/>letterhead + photos]
    F --> G[Status: DOC PENDING]
    G --> H{Inspector reviews<br/>the certificate — Stage 2}
    H -->|Rejects the document| I[DOC REJECTED<br/>manufacturer re-uploads]
    I --> G
    H -->|Approves| J[COMPLETED<br/>stock written off<br/>for good]
```

**Stage 1 — approve the intent.** The manufacturer says "I want to destroy
200 packs of this batch because they've expired." The Inspector approves or
rejects that *request*. Nothing is destroyed yet — the batch is just locked so it
can't be shipped while the request is open.

**Stage 2 — approve the proof.** Once Stage 1 is approved, the manufacturer
actually destroys the stock and uploads a **destruction certificate** (on company
letterhead, with photographs). The Inspector reviews that certificate. Only when
the Inspector approves it is the stock **permanently written off** the books.

If the certificate isn't good enough, the Inspector rejects it and the
manufacturer uploads a better one — without starting the whole request over.

---

## 9. What the Inspector does

The Inspector is the regulator inside the system. They can:

- **Review firm registrations** — approve or reject new manufacturers and C&F
  agents, with reasons.
- **Create firms in person** and approve them on the spot.
- **Edit any firm's details** and re-run GST verification.
- **Manage the official drug list** ("formulations") — add, edit, or remove the
  controlled drugs that manufacturers are allowed to register batches for.
- **View any firm's documents and stock ledger.**
- **Approve stock destruction** at both stages described above.

---

## 10. What the Admin does

The Admin sits above everyone. The admin dashboard shows **system-wide
statistics**:

- How many firms are enrolled, broken down by type and by status.
- Total stock held across the whole system, and the top manufacturers by volume.
- Transaction counts, including the last 30 days.
- **Alerts** — firms waiting for approval, batches expiring soon, low-stock
  batches, and destruction requests waiting for review.

The Admin can also **manage every account**: approve, reject, suspend, edit, or
permanently delete any firm.

---

## 11. Trust and safety — why the records can't be faked

A few rules are built into the system specifically so the logbook stays
trustworthy:

- **History is permanent.** Once a shipment or an approval is recorded, it can
  **never be edited or deleted** — not even by an administrator. Corrections are
  made by adding new records, never by erasing old ones.
- **Stock can never go negative.** The system refuses any action that would let a
  firm ship more than it holds.
- **No double-counting.** The two-person handshake guarantees a batch is always
  accounted for in exactly one place (or clearly marked in transit).
- **Every action is stamped.** Who did it, when, and from where — all recorded
  automatically in an audit trail.
- **Identities are verified.** Firms only get a UFID after an Inspector approves
  them, so every party in a transaction is a checked, legitimate firm.

---

## 12. Glossary

| Term | Meaning |
|------|---------|
| **Batch** | One production run of one drug, with its own manufacture and expiry dates |
| **Pack** | The unit of trade — a box/strip containing a fixed number of units. All stock moves in whole packs |
| **Pack size** | How many units are in one pack (set per batch) |
| **C&F Agent** | Carrying & Forwarding Agent — a warehouse partner that holds and forwards a manufacturer's stock |
| **UFID** | Unique Firm ID — a firm's permanent public identity, issued only on approval (e.g. `MFR-20260514-A1B2C`) |
| **In transit** | Stock that has left the sender but not yet been accepted by the receiver |
| **Stock ledger** | A firm's live list of batches held and pack quantities |
| **Formulation** | An entry in the official list of controlled drugs that can be tracked |
| **Destruction certificate** | The signed, photographed proof that stock was actually destroyed |
| **Inspector** | The government Drug Inspector who regulates firms and approves destruction |

---

*For the technical details — APIs, database design, how to run it — see
[TECHNICAL.md](./TECHNICAL.md).*
