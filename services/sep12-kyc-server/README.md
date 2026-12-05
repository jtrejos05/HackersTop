# sep12-kyc-server

Reference KYC/KYB server for Truway, specified in [Identity](../../docs/identity.md). Donors
verify who they are (KYC) and foundations verify that they exist (KYB) over the Stellar
standards wallets already speak; once two compliance officers approve a file, the server attests
the result in [`identity-registry`](../../contracts/identity-registry). Personal data never
leaves this server.

| Standard | Endpoint | What it does |
|---|---|---|
| SEP-1 | `GET /.well-known/stellar.toml` | Announces `SIGNING_KEY`, `WEB_AUTH_ENDPOINT`, `KYC_SERVER` and `IDENTITY_REGISTRY` |
| SEP-10 | `GET /auth`, `POST /auth` | Challenge signed by the account's key → JWT |
| SEP-12 | `GET /customer` | Status and the SEP-9 fields still needed, per `type` (`donor`, `donor-enhanced`, `organization`, `organization-enhanced`) |
| SEP-12 | `PUT /customer` | Sends fields (JSON, form or multipart for documents); automatic checks run at once. New data on an accepted file revokes its attestations (`updated`) and sends it back to review |
| SEP-12 | `PUT /customer/callback` | Status changes are POSTed to an https URL, signed with `SIGNING_KEY` |
| SEP-12 | `DELETE /customer/:account` | Erases the data and revokes the attestations (`erased`) |
| Public | `GET /identity/:address` | Whether an account or treasury is verified on chain (`kyc`, `kyb`) |
| Officers | `GET /admin/me` | The signed-in officer's name, how many approvals a file needs, and the sanctions lists in use |
| Officers | `GET /admin/customers?status=PROCESSING` | Review queue, with field errors, sanctions and watchlist warnings, and approvals so far |
| Officers | `GET /admin/customers/:id/files/:field` | Uploaded document |
| Officers | `POST /admin/customers/:id/decision` | `{"decision":"ACCEPTED"}` approves; the last approval needed attests on chain. `REJECTED` with a `message` |
| Officers | `POST /admin/customers/:id/revoke` | `{"reason":"fraud"}` revokes on chain |
| Officers | `GET /admin/customers/:id/evidence` | The sealed record behind `evidence_hash`, for auditors |

Each officer has a token of its own (`OFFICERS="Ana Gómez:<token>,Luis Pérez:<token>"`) and sends
it as `Authorization: Bearer <token>`. The names in the sealed evidence are the tokens' owners, so
nobody can decide in someone else's name.

**Four eyes.** A file is attested only when `APPROVALS` different officers (two by default) have
approved it, the same rule Truway applies to spending. The first approval writes nothing on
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
