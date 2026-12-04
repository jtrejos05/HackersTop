# Truway Soroban Contracts

[![CI](https://github.com/jtrejos05/HackersTop/actions/workflows/ci.yml/badge.svg)](https://github.com/jtrejos05/HackersTop/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Docs](https://img.shields.io/badge/docs-truway.gitbook.io-1E42D8.svg)](https://truway.gitbook.io/docs)

Proof of Spend for [Truway](https://truway.xyz): an open standard for budget execution on
Stellar, and the contract that implements it. Truway traces how funds are budgeted, distributed
and spent down to the last mile; these contracts keep that record on Stellar, where any funder,
auditor or public official can check it without asking Truway.

> **Status: pre-release, testnet only.** `budget-treasury` and `identity-registry` run on testnet
> (see [`deployments/testnet.json`](deployments/testnet.json)). Interfaces may change before
> `v1.0.0`.

## Legacy Ledger: KYC/KYB (equipo IdentificacionDonantes)

Entrega del equipo **IdentificacionDonantes** para el bounty KYC/KYB de
[Legacy Ledger](https://www.thebafnetwork.com/hackathons/co/legacy-ledger) (Truway, The BAF
Network, Stellar). Este repositorio es un fork de
[truway-xyz/soroban-contracts](https://github.com/truway-xyz/soroban-contracts): Proof of Spend y
el tesoro base vienen de ahí. Lo que construyó el equipo responde la pregunta del reto, *¿cómo
sabe una fundación quién le dona, y cómo sabe un donante que la fundación es real?*

- **La fundación sabe quién le dona.** Un verificador acreditado revisa al donante con SEP-12
  (KYC si es persona, KYB si es empresa) y lo atesta en `identity-registry`. El tesoro de la
  fundación rechaza en cadena el dinero de direcciones no verificadas.
- **El donante sabe que la fundación es real.** El tesoro de la fundación tiene su propio KYB,
  con `sha256("kyb:COL:<NIT>")`, que cualquiera recalcula desde el RUES o el RUT. El verificador de
  referencia solo lo atesta si la cadena confirma que quien hizo el KYB administra ese tesoro.
- **Todos saben a quién se le paga.** El tesoro puede exigir además que cada proveedor que recibe
  un pago esté verificado.

```
Donante o representante de la fundación (billetera)
  │ 1. SEP-10: firma un reto → token
  │ 2. SEP-12: GET /customer → qué datos se piden (SEP-9)
  │ 3. SEP-12: PUT /customer → revisiones automáticas (NIT, cédula, listas) → PROCESSING
  ▼
Verificador (servidor SEP-12)          los datos personales y documentos se quedan aquí
  │ 4. Un oficial de cumplimiento revisa → ACCEPTED
  │ 5. attest(sujeto, {KYC|KYB, nivel, hash del NIT o HMAC de la cédula, hash de la evidencia, vencimiento})
  ▼
identity-registry ──── identity_attested ────► billeteras, exploradores, auditores, la demo web
  ▲
  │ 6. is_verified(donante, KYC|KYB, nivel mínimo)
budget-treasury.fund(...)    ── DonorNotVerified (#17) si no
budget-treasury.propose(Pay) ── PayeeNotVerified (#19) si el proveedor no está verificado
```

| Qué construyó el equipo | Dónde |
|---|---|
| Registro de verificaciones: un consejo de dos firmas acredita verificadores; niveles, vencimiento, revocación y bloqueo por el consejo; sin datos personales en el ledger | [`contracts/identity-registry`](contracts/identity-registry) |
| Política de cumplimiento del tesoro: solo donantes verificados (`DonorNotVerified`, 17) y, si se pide, solo beneficiarios verificados (`PayeeNotVerified`, 19) | [`contracts/budget-treasury`](contracts/budget-treasury) 0.5.0 |
| Verificador de referencia SEP-1, SEP-10 y SEP-12: dígito de verificación del NIT (DIAN), cédula como HMAC, listas restrictivas, revisión por un oficial, expediente sellado para auditoría | [`services/sep12-kyc-server`](services/sep12-kyc-server) |
| Demo web: comprobar una fundación, verificarse y donar, y el escritorio del oficial de cumplimiento | [`apps/identity-web`](apps/identity-web) |
| Consulta sin cuenta: ¿esta dirección está verificada?, ¿puede donar o recibir pagos de este tesoro? | [`examples/identity-check`](examples/identity-check) |
| Demo completa en testnet, reproducible | [`scripts/demo-identity.sh`](scripts/demo-identity.sh) |
| Especificación, decisión de diseño y privacidad (Ley 1581, SARLAFT) | [`docs/identity.md`](docs/identity.md), [ADR 0004](docs/adr/0004-kyc-kyb-attestations.md) |

### En testnet, verificable ya

`identity-registry` [`CBJDEH…UVCX`](https://stellar.expert/explorer/testnet/contract/CBJDEHAIIJA4QC4USEY4Z7GY5WA3T3V56KH74TMHXGUHERHMU27EUVCX) y el tesoro de una fundación de demo [`CBUZAD…3EH6`](https://stellar.expert/explorer/testnet/contract/CBUZADQPT5S4PJEXRJPI6QCJ2PIRSSK3ZIUCPBLH7XCVBDQTYL433EH6) (budget-treasury 0.5.0, en
XLM, exige donantes y beneficiarios verificados). Todos los datos son de demo; el NIT
`900123456-8` es inventado.

| Paso | Evidencia |
|---|---|
| El consejo acredita un verificador KYC/KYB (dos firmas) | [propuesta](https://stellar.expert/explorer/testnet/tx/1dc5018ef2fa280780ae4afaf6c87bff036804873e42f80687d764e10969911c) · [aprobación](https://stellar.expert/explorer/testnet/tx/f9d1fbd36a32209339d03ee8c3c4ce2fb0251c37f9e7358ec7f3cb664ab739be) |
| El verificador atesta al donante (KYC), a un proveedor (KYB) y al tesoro de la fundación (KYB, con el hash de su NIT) | [donante](https://stellar.expert/explorer/testnet/tx/34f2d5d3f047993db6410c3e543175777ca50aa1fe730ef86263121b782427de) · [proveedor](https://stellar.expert/explorer/testnet/tx/e096c0937924f5780d7a1aff960fa1e0d43119d02f1a8fc31a5c12b0adbcc6c9) · [fundación](https://stellar.expert/explorer/testnet/tx/01fab7007adca465ac4f361f266bffaf30e7daf7e0ee2f9072863590f9307f3a) |
| Dos miembros de la fundación exigen donantes y beneficiarios verificados | [propuesta](https://stellar.expert/explorer/testnet/tx/6b80bde316448989e4ea0b5ac6160116f61af47c8a38e235956bf35307ad7934) · [aprobación](https://stellar.expert/explorer/testnet/tx/9f14e3f9c92830a0b17e4e6719e76eefead7a5d678c42571c2e4ecb43675b691) |
| Un donante verificado dona 20 XLM | [donación](https://stellar.expert/explorer/testnet/tx/fa72db5465688d37a7d4728cb2b95a21397e8ed0b9269efffbb4be0e53d97c16) |
| Un donante sin verificar intenta donar | Rechazado: `Error(Contract, #17)` `DonorNotVerified` |
| La fundación paga 5 XLM al proveedor verificado (dos firmas) | [propuesta](https://stellar.expert/explorer/testnet/tx/372438804c9e2584f0b86ece4b9fe4222f5a6a370e7973adf9d4c217327839ba) · [pago](https://stellar.expert/explorer/testnet/tx/7a813d98f842074d0672a73beff15d9854c7517b766544747f9f62d294f9a458) |
| Un pago a una dirección sin verificar | Rechazado al proponerlo: `Error(Contract, #19)` `PayeeNotVerified` |
| El consejo revoca al donante | [propuesta](https://stellar.expert/explorer/testnet/tx/0e31f0b93cf8c392a2c09a64cdc89822db7fcc07d6b1639a32d546390c6757a2) · [aprobación](https://stellar.expert/explorer/testnet/tx/4c4832287862b2415abed052d34a1f9fbc8ca5737beff2f0102d9276a3c2cdc2) |
| El donante revocado intenta donar, y el verificador intenta atestarlo de nuevo | Rechazados: `#17` `DonorNotVerified` y `#14` `BlockedByCouncil` |

Los rechazos ocurren en la simulación, así que no llegan al ledger. Todo está registrado en
[`deployments/testnet.json`](deployments/testnet.json).

El mismo flujo, pasando por el servidor SEP-12 real (SEP-10, expediente SEP-12, aprobación del
oficial) con `npm run e2e:testnet`: un donante nuevo es rechazado (`#17`), el oficial lo aprueba y
el verificador [lo atesta](https://stellar.expert/explorer/testnet/tx/0b3b4ada21b62547e6c8012dc7587c4fef124e53002ccc992b84073b71cbf930),
[dona](https://stellar.expert/explorer/testnet/tx/854dac134b084f8fb78ad02a6bed00cdaf446abfe86736b23aa8a50536b06982),
el oficial [revoca](https://stellar.expert/explorer/testnet/tx/8b7edb4e6aab2110e49309cd8ec4b55629116ed52494167c324576ea92e10ef5)
y vuelve a ser rechazado (`#17`).

**El código desplegado es el de este repositorio.** El WASM que compila el CI
([run 47245186753](https://github.com/jtrejos05/HackersTop/actions/runs/47245186753), artefacto
`wasm`) tiene el mismo SHA-256 que el instalado en testnet: `eab054e4…7d86` (`identity-registry`)
y `efda868e…b406` (`budget-treasury`). Para comprobarlo:

```bash
stellar contract fetch --id CBJDEHAIIJA4QC4USEY4Z7GY5WA3T3V56KH74TMHXGUHERHMU27EUVCX --network testnet -o registry.wasm
sha256sum registry.wasm   # eab054e431cc53402c06a4301aa329893f30c508a203492313fcb11e93fb7d86
```

Cada run de CI publica los hashes en su resumen.

### La demo web

[`apps/identity-web`](apps/identity-web) es la cara del producto, en español:

- **¿Esta fundación es real?** Cualquiera pega una dirección y ve su constancia leída de la
  cadena, con un sello. También puede comparar el NIT de la fundación con la huella registrada.
- **Donar.** El donante crea una cuenta de prueba, entra con SEP-10 y envía su expediente
  SEP-12. Si intenta donar antes de verificarse, ve el rechazo del contrato. Cuando lo aprueban,
  dona y recibe el enlace de su transacción.
- **Revisión.** El oficial de cumplimiento ve la cola de expedientes y las alertas de listas
  restrictivas. Al aprobar, el verificador firma la constancia en testnet; también puede
  rechazar o revocar.

```bash
scripts/demo-identity.sh   # una vez: crea y acredita al verificador (Stellar CLI 27)
scripts/demo-web.sh        # http://localhost:8642, token del oficial: demo-oficial
```

La demo web firma constancias con la llave de un verificador acreditado, que no se publica.
`scripts/demo-identity.sh` crea uno nuevo, despliega sus propios contratos y los anota en
`deployments/testnet.json`, de donde los lee la app. No hagas commit de ese cambio si quieres
conservar la evidencia de arriba.

![La constancia de la fundación de demo, sellada y leída de testnet](docs/img/constancia-web.png)

El guion de 3 minutos está en [`apps/identity-web/README.md`](apps/identity-web/README.md). Sin
navegador, `npm run e2e:testnet` en `services/sep12-kyc-server` recorre el mismo flujo SEP-10 →
SEP-12 → constancia en cadena → donación → revocación contra testnet.

### Pruébalo desde la terminal

Sin cuenta ni llaves, en tres comandos:

```bash
cd examples/identity-check && npm ci
npm run check -- CBUZADQPT5S4PJEXRJPI6QCJ2PIRSSK3ZIUCPBLH7XCVBDQTYL433EH6 --treasury CBUZADQPT5S4PJEXRJPI6QCJ2PIRSSK3ZIUCPBLH7XCVBDQTYL433EH6
npm run check -- GAJ4YHCDG7BDX73V2KPIULSAXFNVBPJ7PXKQE2LUU37ATZVVEUPSEDYW --treasury CBUZADQPT5S4PJEXRJPI6QCJ2PIRSSK3ZIUCPBLH7XCVBDQTYL433EH6
```

El primero muestra que el tesoro de la fundación tiene KYB verificado; el segundo, que el donante
revocado por el consejo ya no puede donar. Para repetir toda la historia con contratos y cuentas
nuevos: `scripts/demo-identity.sh` (Stellar CLI 27). Las pruebas: `make test` (contratos),
`npm test` en `services/sep12-kyc-server` y en `examples/identity-check`.

## Proof of Spend

A payment on Stellar proves that money moved. [Proof of Spend](docs/proof-of-spend.md)
(`proof-of-spend/1`) proves what it bought: against which budget line, from which funder, booked
to which account, backed by which document and approved by whom. Any contract can implement it,
and anyone can rebuild a budget execution report or a general ledger from the events alone.

## Contracts

| Contract | Status | What it does | Reference |
|---|---|---|---|
| `budget-treasury` | Active, testnet | Reference implementation of Proof of Spend: budget lines per funder, expenses and payments with two signers and a supporting document; optionally, only verified donors | [README](contracts/budget-treasury/README.md) |
| `identity-registry` | New, testnet | KYC/KYB attestations: accredited SEP-12 verifiers attest donors and foundations, with no personal data on the ledger | [README](contracts/identity-registry/README.md) |
| `fund-tracker` | Legacy | Budget allocated to each project, attested by the platform | [README](contracts/fund-tracker/README.md) |
| `expense-anchor` | Legacy | Expenses anchored by the platform with the hash of their receipt | [README](contracts/expense-anchor/README.md) |
| `sbt-badge` | Legacy | Non-transferable reputation badges | [README](contracts/sbt-badge/README.md) |

Legacy contracts follow the server-attested model of ADR 0002, superseded by
[ADR 0003](docs/adr/0003-members-sign-proof-of-spend.md). They get no new deployments and will be
removed once the platform no longer calls them.

## Know your donor, know your foundation

[Identity](docs/identity.md) answers two questions with SEP-12 and on-chain attestations
([ADR 0004](docs/adr/0004-kyc-kyb-attestations.md)):

- **How does a foundation know who donates?** Donors complete KYC (or KYB for a company) with an
  accredited verifier, which attests their address in `identity-registry`. A treasury whose
  admins set a compliance policy refuses funds from anyone else.
- **How does a donor know the foundation is real?** The foundation completes KYB and its
  treasury contract is attested, with a hash of its NIT anyone can recompute from public records.
- **How does a funder know who gets paid?** With `payees` in its policy, the treasury pays only
  suppliers the registry verifies.

The reference verifier is [`services/sep12-kyc-server`](services/sep12-kyc-server): SEP-10
authentication, SEP-12 customer files with SEP-9 fields, NIT check digits, officer review and
on-chain attestation. [`examples/identity-check`](examples/identity-check) checks any address
against the registry and a treasury's policy, without an account.

## How it fits together

```
Organisation members (admins, approvers, field operators)
  │  each signs with their own key
  ▼
Truway platform (closed source)
  │  builds transactions, stores documents; deploys but is never a member
  ▼
budget-treasury   propose · approve · reject · fund        (one instance per organisation)
  │
  └── Proof of Spend events ──► funders, auditors, oversight bodies, public explorer
```

Every budget line, expense, payment, membership change and upgrade is proposed by one member and
approved by a different one. By design Truway cannot move funds, approve or upgrade: it is never a
member. Details in [`docs/architecture.md`](docs/architecture.md).

> **On testnet today**, while per-person signing is being built, the members of the demo instance
> are demo signers whose keys the platform holds ([ADR 0003](docs/adr/0003-members-sign-proof-of-spend.md),
> point 4). They are labelled as such in the app and are never used on mainnet.

## Verify a record

No account and no permission are needed. With the [Stellar CLI](https://developers.stellar.org/docs/tools/cli):

```bash
# 1. The contract claims to follow Proof of Spend
stellar contract info meta --contract-id <CONTRACT_ID> --network testnet   # event_schema = proof-of-spend/1

# 2. The supporting document is the one that was approved
shasum -a 256 invoice.pdf                                                   # compare with receipt_hash in the event

# 3. That document backs exactly one record
stellar contract invoke --id <CONTRACT_ID> --network testnet -- receipt_use --receipt_hash <HASH>
```

The current instance is listed in [`deployments/testnet.json`](deployments/testnet.json). The
[documentation site](https://truway.gitbook.io/docs/desarrolladores/arquitectura) has the
architecture, signing and deployment diagrams. To find
events, check the WASM against its source and read the approvals, follow
[`docs/verification-spec.md`](docs/verification-spec.md).

## Known limits

Published on purpose, so nobody has to discover them in the code.

- **A supporting document is single use within one treasury**, not across treasuries. Each
  organisation has its own instance, so the same invoice could be filed in two organisations. A
  shared registry is planned (see the roadmap).
- **`receipt_hash` identifies the file, not the invoice.** Two photos of the same paper invoice
  hash differently. The shared registry will also index electronic invoices by their tax
  authority identifier (the CUFE in Colombia).
- **An expense paid outside the ledger is attested, not proven.** `RecordExpense` proves that two
  members approved it, against which budget line and with which document; not that the bank
  transfer or cash payment happened. `payment_ref` links the external evidence for auditors.
- **Binding an address to a real person happens off the ledger**, by an accredited verifier.
  The ledger records that it happened (`identity-registry`), and treasuries can require it of
  donors and payees; treasury members are not checked on chain yet.
- **The last attestation of a subject wins.** `identity-registry` keeps one attestation per
  subject and kind, and any accredited verifier can replace it: a second verifier can renew a
  subject that the first one revoked for fraud, or lower its level. Only a council revocation
  blocks the subject until `Unblock`. The council accredits few verifiers and can remove one,
  which voids everything it attested; refusing to replace another verifier's revoked
  attestation needs a contract change and a new deployment.
- **One officer decides a KYC file** in the reference verifier. Spending needs two signatures;
  a second review before attesting is not implemented.
- **Governance is not final:** one admin approver besides the proposer can add members or
  replace the code; there is no timelock, no proposal expiry and no pause yet. Readers see every
  upgrade through `contract_upgraded`, emitted before the code changes.

Findings and their status: [internal review of 2026-11-07](audits/2026-11-07-budget-treasury-internal-review.md).
It is an internal review, not an independent audit.

## Repository layout

```
.
├── contracts/
│   ├── budget-treasury/  Proof of Spend reference implementation
│   ├── identity-registry/  KYC/KYB attestations (SEP-12 verifiers)
│   └── fund-tracker/, expense-anchor/, sbt-badge/   legacy
├── packages/
│   └── common/           truway-common: TTL policy and identity client shared by every contract
├── services/
│   └── sep12-kyc-server/ Reference SEP-10 + SEP-12 KYC/KYB server (TypeScript)
├── docs/                 Proof of Spend, architecture, events, storage, verification, ADRs
├── deployments/          Contract IDs and WASM hashes per network
├── scripts/              Build, deploy and bindings scripts
├── bindings/             Generated TypeScript client
├── examples/             Read-only integration examples
└── audits/               Security reviews and their status
```

## Getting started

Requirements:

- Rust through [rustup](https://rustup.rs). The toolchain and the `wasm32v1-none` target are
  pinned in [`rust-toolchain.toml`](rust-toolchain.toml) and install on first use.
- [Stellar CLI](https://developers.stellar.org/docs/tools/cli) 27 (pinned in CI).

```bash
make test    # unit tests for every contract
make lint    # rustfmt and clippy, warnings as errors
make build   # release WASM in target/wasm32v1-none/release/
```

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md). Design decisions are recorded as ADRs in
[`docs/adr/`](docs/adr/). Changes are listed in [CHANGELOG.md](CHANGELOG.md).

## Security

Please do not open public issues for vulnerabilities. See [SECURITY.md](SECURITY.md) for how
to report one, and [`audits/`](audits/) for past reviews.

## Roadmap to mainnet

- [x] `budget-treasury`: two signers on every change, budgets per funding source, single-use
  supporting documents, typed errors, events that follow Proof of Spend
- [x] Testnet deployment under Truway-controlled keys, with the deployer outside the treasury
- [x] Internal review of `budget-treasury` ([report](audits/2026-11-07-budget-treasury-internal-review.md))
- [x] Generated TypeScript client and deploy script
- [x] KYC/KYB of donors and foundations: `identity-registry`, compliance policy in
  `budget-treasury`, reference SEP-12 server ([Identity](docs/identity.md))
- [x] Testnet deployment of `identity-registry` and an accredited verifier
  ([`scripts/demo-identity.sh`](scripts/demo-identity.sh))
- [x] KYB of payees (`Pay.to`)
- [ ] KYB of treasury members
- [ ] Per-person signing in the platform (no demo signers)
- [ ] Approval by several admins and a timelock for membership and code changes; proposal
  expiry; pause
- [ ] Shared supporting-document registry across treasuries, indexing electronic invoices by
  their tax authority identifier
- [ ] Proof of Spend `v1.0` with public feedback, and a read-only reference indexer
- [ ] Reproducible builds with source verification (SEP-55)
- [ ] Independent security review
- [ ] Mainnet deployment
- [ ] Removal of the legacy contracts

## Use of AI

We use AI coding assistants to draft code, tests and documentation. Every change is reviewed
and tested by the team before merge. Commits written with substantial AI assistance carry a
`Co-Authored-By` trailer.

## Maintainers

[@emanuelbenavile](https://github.com/emanuelbenavile) · [@angel1901](https://github.com/angel1901) ·
[@jairoamayac](https://github.com/jairoamayac)

## License

[Apache-2.0](LICENSE).
