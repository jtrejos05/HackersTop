# sep12-kyc-server

Reference KYC/KYB server for Truway, specified in [Identity](../../docs/identity.md). Donors
verify who they are (KYC) and foundations verify that they exist (KYB) over the Stellar
standards wallets already speak; once two compliance officers approve a file, the server attests
the result in [`identity-registry`](../../contracts/identity-registry). Personal data never
leaves this server.

| Standard | Endpoint | What it does |
|---|---|---|
| SEP-1 | `GET /.well-known/stellar.toml` | Announces `SIGNING_KEY`, `WEB_AUTH_ENDPOINT`, `KYC_SERVER`, the verifier in `ACCOUNTS` and `IDENTITY_REGISTRY` |
| SEP-10 | `GET /auth`, `POST /auth` | Challenge signed by the account's key → JWT. With `client_domain`, the wallet's `SIGNING_KEY` must sign too, and the JWT carries the domain. That stellar.toml is fetched over HTTPS from public addresses only (`src/public-fetch.ts`) |
| SEP-12 | `GET /customer` | Status and the SEP-9 fields still needed, per `type` (`donor`, `donor-enhanced`, `organization`, `organization-enhanced`) |
| SEP-12 | `PUT /customer` | Sends fields (JSON, form or multipart for documents); automatic checks run at once. New data on an accepted file revokes its attestations (`updated`) and sends it back to review |
| SEP-12 | `PUT /customer/callback` | Status changes are POSTed to an https URL, signed with `SIGNING_KEY` |
| SEP-12 | `DELETE /customer/:account` | Erases the data and revokes the attestations (`erased`) |
| Customer | `GET /customer/certificate` | The account's own name and id from its accepted file, for its donation certificate (not part of SEP-12) |
| Public | `GET /identity/:address` | Whether an account or treasury is verified on chain (`kyc`, `kyb`) |
| Public | `GET /access-log/anchor` | The access log's hash anchored on chain, and whether the log still contains it (`matches_chain`). Hashes and counts only |
| Officers | `GET /admin/me` | The signed-in officer's name, how many approvals a file needs, and the sanctions lists in use |
| Officers | `GET /admin/customers?status=PROCESSING` | Review queue: a person's initials (a legal entity's name), type, number of alerts, risk level and approvals so far. No personal data |
| Officers | `GET /admin/customers/:id` | Opens a file: fields, field errors, warnings, risk, consent. Logged |
| Officers | `GET /admin/customers/:id/access` | Who opened the file, its documents or its evidence, and every decision; `chain_intact` |
| Officers | `GET /admin/customers/:id/files/:field` | Uploaded document. Logged |
| Officers | `POST /admin/customers/:id/background-check` | Judicial (Policía) and disciplinary (Procuraduría) records by id number, through the configured provider. Needs the customer's authorization. Logged |
| Officers | `POST /admin/customers/:id/decision` | `{"decision":"ACCEPTED"}` approves; the last approval needed attests on chain. `REJECTED` with a `message` |
| Officers | `POST /admin/customers/:id/revoke` | `{"reason":"fraud"}` revokes on chain |
| Officers | `GET /admin/customers/:id/evidence` | The sealed record behind `evidence_hash`, for auditors |

Each officer has a token of its own (`OFFICERS="Ana Gómez:<token>,Luis Pérez:<token>"`) and sends
it as `Authorization: Bearer <token>`. The names in the sealed evidence are the tokens' owners, so
nobody can decide in someone else's name.

**Risk-based review.** A person whose automatic checks find nothing (low risk, no list match) is
accepted on submission, and the sealed record names `automatic (low risk)` as the approver.
Organizations, and anyone at medium or high risk, need **four eyes**: a file is attested only
when `APPROVALS` different officers (two by default) have approved it, the same rule Truway
applies to spending. `AUTO_APPROVE_LOW_RISK=0` sends every file to the officers. The first approval writes nothing on
chain; an officer cannot approve twice; new data from the customer drops the approvals given to
the old data. One officer is enough to reject or revoke, since stopping is always safe. The
sealed record (`version: 2`) lists every approving officer in order. If an acceptance writes the
representative's attestation but the treasury's fails, the first one is revoked (`aborted`), the
last approval is dropped and the file stays in review.

## Personal data at rest

Customer records and every uploaded document are encrypted with AES-256-GCM under `DATA_KEY`
(`src/vault.ts`), with a fresh nonce per write and associated data that names each blob, so one
cannot be swapped for another. A copy of `DATA_DIR` without the key reveals nothing; a changed
byte makes the server refuse the file instead of reading it. Documents are checked against their
SHA-256 on every read, and served to officers with `Cache-Control: no-store`. A folder with an
unencrypted `customers.json` from an older version is refused, not read. `DELETE /customer`
erases the record and its uploads.

## Checks

Automatic checks reject what is plainly wrong; they never accept anyone on their own.

- Colombian NIT check digit (DIAN, módulo 11), and formats of other registration numbers.
- Donors are adults; dates, emails, ISO 3166-1 alpha-3 country codes and id numbers are valid.
- **Sanctions lists.** Every file is screened against OFAC's SDN list ("Lista Clinton") and the UN
  Security Council Consolidated List, from a dated snapshot in [`sanctions/`](sanctions)
  (OFAC published 2026-12-02, UN 2026-12-05; 18,726 entries). A Colombian cédula
  or NIT that OFAC recorded matches exactly; a name matches in any order, without accents, when
  two or more words cover at least two thirds of the listed name (`Salvatore Mancuso` matches
  `MANCUSO GOMEZ, Salvatore`). Directors and shareholders of a foundation are screened too.
  A hit is a warning for the officers, never a rejection, and the sealed record names the lists
  and their dates (`screened_against`). `npm run sanctions:update` rebuilds the snapshot.
- Names on an extra watchlist (`WATCHLIST`, e.g. an internal PEP list) are flagged the same way,
  ignoring case, accents and extra spaces. In Colombia, SARLAFT procedures still apply on top.
- KYB with `stellar_treasury`: on acceptance the server reads `role(account)` from the treasury
  and attests it only if the authenticated account is one of its admins.

## Due diligence

What a Colombian onboarding asks for under SARLAFT, on top of the checks above.

- **Declarations.** Every type asks for `funds_origin` (origen de fondos, with
  `funds_origin_detail` when it is `other`), `pep` (persona expuesta políticamente, Decreto 830
  de 2021; for a foundation, whether any of its people is one), with `pep_role` when it is
  `yes`, and `data_consent`, the version of the data processing authorization the customer
  accepted (Ley 1581 de 2012, currently `ley1581-2026-12b`). The server records when it was given.
- **Beneficial owners.** `organization` types ask for `beneficial_owners` (beneficiarios
  finales, Resolución DIAN 164 de 2021): one per line as `name, id number, percentage`, adding up
  to 100 % or less. Each owner is screened against the sanctions lists by name and by cédula.
- **Risk rating** (`src/risk.ts`). High: a sanctions or watchlist match, a PEP, or a country on
  FATF's call-for-action list. Medium: funds of `other` or public origin. Low otherwise. A
  high-risk file needs enhanced due diligence: at a basic level it goes back to `NEEDS_INFO` with
  "This profile needs enhanced verification", without saying why (no tipping off), and officers
  cannot accept it. The sealed record keeps the rating, its reasons and the consent.
- **Access log** (`src/audit.ts`). Opening a file, viewing a document or the evidence, and every
  decision append a line to `DATA_DIR/access.log` with the officer, the action and the file id,
  never personal data. Each line carries the hash of the previous one, so a deleted or edited
  line shows: `GET /admin/customers/:id/access` returns `chain_intact: false`. Every
  `ANCHOR_EVERY_MINUTES` (15), the verifier account publishes the latest hash on chain (data
  entry `access_log` and a hash memo), so whoever controls the disk cannot rewrite the whole log
  either: `GET /access-log/anchor` returns `matches_chain: false`.

**Background checks by cédula** (`src/background.ts`). No Colombian authority offers a public
API for them, and the Policía's site forbids querying anyone but oneself and has a CAPTCHA, so
this server never queries the authorities itself. An officer runs the check
(`POST /admin/customers/:id/background-check`) through a provider that does it under contract:

- `VERIFIK_TOKEN` set: [Verifik](https://docs.verifik.co), `GET /v2/co/policia/consultar` and
  `GET /v2/co/procuraduria/antecedentes`. A sandbox token gives simulated answers.
- Otherwise a demo provider with made-up answers, marked as simulated in the result, the evidence
  and the app. The cédula `1000000001` has records; any other is clear.
- `BACKGROUND_CHECKS=off` disables checks.

A check needs the customer's data processing authorization, is recorded in the access log, and
the last one goes into the sealed evidence if it matches the current document. A source that does
not answer is reported as such, never as clean. The officer decides; a record does not reject
anyone by itself. For other sources (Registro Nacional de Medidas Correctivas, Función Pública's
PEP list, Rama Judicial by name) the web app links the officer to consult them by hand.

## Run

```bash
cp .env.example .env      # fill in the secrets
npm install
npm start                 # dry run unless SOROBAN_RPC_URL, IDENTITY_REGISTRY_ID and VERIFIER_SECRET are set
npm test                  # SEP-10 + SEP-12 flows, checks, and encoding against the contract spec
npm run typecheck
```

`npm start` reads the environment; load `.env` with your shell or `node --env-file=.env`.

## Try it

```bash
# 1. SEP-10 with the Stellar CLI's keys
stellar keys generate donor --no-fund
CHALLENGE=$(curl -s "localhost:8000/auth?account=$(stellar keys address donor)" | jq -r .transaction)
SIGNED=$(stellar tx sign --sign-with-key donor --network testnet <<< "$CHALLENGE")
TOKEN=$(curl -s localhost:8000/auth -H 'content-type: application/json' \
  -d "{\"transaction\":\"$SIGNED\"}" | jq -r .token)

# 2. SEP-12
curl -s localhost:8000/customer?type=donor -H "Authorization: Bearer $TOKEN"
curl -s -X PUT localhost:8000/customer -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"type":"donor","first_name":"Ana", ...}'

# 3. Review
curl -s localhost:8000/admin/customers?status=PROCESSING -H "Authorization: Bearer $OFFICER_TOKEN"
curl -s -X POST localhost:8000/admin/customers/<id>/decision -H "Authorization: Bearer $OFFICER_TOKEN" \
  -H 'content-type: application/json' -d '{"decision":"ACCEPTED"}'   # still PROCESSING: a second officer must approve
```

## Limits

- SEP-10 accepts the account's master key only: no multisig thresholds and no contract
  accounts (SEP-45).
- Customers behind a memo (shared accounts) are accepted off chain but never attested, since
  that would vouch for every user of the shared account.
- Storage is one sealed file and a folder, encrypted at rest (below): fine for a reference
  server. Production adds a database, a key manager that can rotate `DATA_KEY`, and access logs.
- SEP-12 `PUT /customer/verification` (confirmation codes) is not implemented.

## End to end on testnet

`npm run e2e:testnet` runs this server against the deployed `identity-registry` and the demo
treasury (`deployments/testnet.json`): a new donor is refused by the treasury, signs in with
SEP-10, sends its KYC file with SEP-12, is approved by two officers and attested on chain, funds
the treasury, and is refused again once the officer revokes it. It needs the key of an
accredited verifier, read at run time and never stored:

```bash
VERIFIER_SECRET=$(stellar keys secret ll-verifier) npm run e2e:testnet
```

`ll-verifier` is the verifier that `scripts/demo-identity.sh` creates and accredits.
