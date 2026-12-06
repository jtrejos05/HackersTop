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

### Cómo probar en 5 minutos

1. **Sin instalar nada: https://constancia.rodion.com.co**, la demo publicada, escribiendo en
   testnet. En «Donar» crea una cuenta de prueba, elige «Una fundación o empresa (KYB)», llena el
   formulario y envíalo; en «Revisión» entra como `demo-oficial` y aprueba, pulsa «Entrar como otro
   oficial», entra como `demo-oficial-2` y aprueba: la constancia queda en Stellar. Con otra cuenta,
   como persona (KYC) de riesgo bajo, la constancia queda en Stellar al enviar los datos, y puedes
   donar. Su
   [`stellar.toml`](https://constancia.rodion.com.co/.well-known/stellar.toml) anuncia SEP-10 y
   SEP-12. El verificador acreditado en `identity-registry` apunta a ese mismo dominio
   ([propuesta](https://stellar.expert/explorer/testnet/tx/fdf66b6eae6a3eaf3a6da168fd4b8a829c5ebf4c2ace5e7fe7c5338df74e4de5)
   y [aprobación](https://stellar.expert/explorer/testnet/tx/9d78c3c9dca77f99692a97d6f922118f27d564218118b59b1f6000b494db15b5)
   del consejo), así que cualquiera puede ir de la constancia en cadena al verificador que la
   firmó. La fundación publica su tesorería y su NIT en
   [su propio `stellar.toml`](https://fundacion.rodion.com.co/.well-known/stellar.toml): en
   «¿Esta fundación es real?» escribe `fundacion.rodion.com.co`
   ([enlace directo](https://constancia.rodion.com.co/?d=fundacion.rodion.com.co#/)): la página une
   dominio, tesorería y KYB sin pasar por el verificador, compara el NIT y comprueba que los
   administradores del tesoro apuntan en cadena a ese dominio (`home_domain`, transacciones
   [1](https://stellar.expert/explorer/testnet/tx/33d050213905cc79e9f484bce3586da3ca8b377518d93bd022430d99290c051d)
   y [2](https://stellar.expert/explorer/testnet/tx/fe82348b18af220d9ed53695dd16f0818b7ae4a8ea1e05c06e9c6617981e522c)),
   así que copiar el toml en otro dominio no sirve. Las transacciones de la demo también están en
   [En testnet, verificable ya](#en-testnet-verificable-ya), con enlaces al explorador.
2. **Con Node.js 20 o más, desde la terminal** (consulta pública en cadena, sin cuenta ni llaves):
   ver [Pruébalo desde la terminal](#pruébalo-desde-la-terminal).
3. **La demo web, con Node.js 20 o más y bash:** `scripts/demo-web.sh` y abre http://localhost:8642.
   Sin la llave del verificador corre en modo simulado: el flujo SEP-10, SEP-12 y la revisión
   funcionan igual, pero las constancias no se escriben en cadena, así que la
   donación la rechaza el tesoro. Oficiales: `demo-oficial` (Ana Gómez) y `demo-oficial-2`
   (Luis Pérez). Datos para probar:
   - nombre «Salvatore Mancuso»: aparece en la Lista Clinton (OFAC SDN);
   - «¿Persona expuesta políticamente?» → «Sí»: riesgo alto, pasa a verificación reforzada;
   - cédula `1000000001`: «Consultar antecedentes» muestra registros (simulados, y lo dice).
4. **Todo en testnet, con constancias reales:** `scripts/demo-identity.sh` (Stellar CLI 27) crea y
   acredita un verificador propio; después `scripts/demo-web.sh`.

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
| Verificador de referencia SEP-1, SEP-10 y SEP-12: dígito de verificación del NIT (DIAN), cédula como HMAC, listas restrictivas, aprobación de dos oficiales, expediente sellado para auditoría | [`services/sep12-kyc-server`](services/sep12-kyc-server) |
| Demo web: comprobar una fundación, verificarse y donar, y el escritorio del oficial de cumplimiento | [`apps/identity-web`](apps/identity-web) |
| Consulta sin cuenta: ¿esta dirección está verificada?, ¿puede donar o recibir pagos de este tesoro? | [`examples/identity-check`](examples/identity-check) |
| Demo completa en testnet, reproducible | [`scripts/demo-identity.sh`](scripts/demo-identity.sh) |
| Especificación, decisión de diseño y privacidad (Ley 1581, SARLAFT) | [`docs/identity.md`](docs/identity.md), [ADR 0004](docs/adr/0004-kyc-kyb-attestations.md) |

### En testnet, verificable ya

`identity-registry` [`CB72GM…DYA5`](https://stellar.expert/explorer/testnet/contract/CB72GMNP432TDNU3JDTNMYZKYNX6LPUJNXWNAFSFUYDGWZYV4USTDYA5) y el tesoro de una fundación de demo [`CAZ4KE…ODRP`](https://stellar.expert/explorer/testnet/contract/CAZ4KEUW4JPB4WQSEH7JWP4GCKCOJOJPAM3TSIY3YVDOFMQHSS2NODRP) (budget-treasury 0.5.0, en
XLM, exige donantes y beneficiarios verificados). Todos los datos son de demo; el NIT
`900123456-8` es inventado.

| Paso | Evidencia |
|---|---|
| El consejo acredita un verificador KYC/KYB (dos firmas) | [propuesta](https://stellar.expert/explorer/testnet/tx/8451100220278e9ada2796324909a2ba61a2a1e45e0827321b35a7dfac59e3ed) · [aprobación](https://stellar.expert/explorer/testnet/tx/0ce81ff574aea5bafa6048d4581e73e2c6adf41a3bbe13a36e6cafa80a105d28) |
| El verificador atesta al donante (KYC), a un proveedor (KYB) y al tesoro de la fundación (KYB, con el hash de su NIT) | [donante](https://stellar.expert/explorer/testnet/tx/55f65919ae21023ff374bed451cdbfa5c92244e8b26e91bd29e8a20995c055e5) · [proveedor](https://stellar.expert/explorer/testnet/tx/673663d94281afc5ad9a95e7af6c49d51cb1bf64eadeb54cad5af5896b1fd295) · [fundación](https://stellar.expert/explorer/testnet/tx/18fbc5d3fd0a748670d93bed87c82125c368baa0f4e639c2b1d55c3bfdebff8f) |
| Dos miembros de la fundación exigen donantes y beneficiarios verificados | [propuesta](https://stellar.expert/explorer/testnet/tx/49dac3e208496e5eeb8131048f5f91c83eff9f12983d2cb35e3c302d09651ea6) · [aprobación](https://stellar.expert/explorer/testnet/tx/853f72ef85ce7efc5e8484ebcd9011722fdc0497f6a55610bc4517185031c8ed) |
| Un donante verificado dona 20 XLM | [donación](https://stellar.expert/explorer/testnet/tx/adf6eb35f65853cb49fa01c11f2c2481e1f777f9207fd0775b62d2e7ad0b2d5f) |
| Un donante sin verificar intenta donar | Rechazado: `Error(Contract, #17)` `DonorNotVerified` |
| La fundación paga 5 XLM al proveedor verificado (dos firmas) | [propuesta](https://stellar.expert/explorer/testnet/tx/574dbc3e87adfd11a5bac1944ad1d40a6e8c99af01511c95db1ed1418da51216) · [pago](https://stellar.expert/explorer/testnet/tx/043a7fecb4128d639335c6c9f768be0eecf4cb899be5c5fa077bc80cd4275942) |
| Un pago a una dirección sin verificar | Rechazado al proponerlo: `Error(Contract, #19)` `PayeeNotVerified` |
| El consejo revoca al donante | [propuesta](https://stellar.expert/explorer/testnet/tx/a56c10a9d1fb3d6c503983d321c0e2aa18fab91ff28dabb3551394bf3ea2f3bd) · [aprobación](https://stellar.expert/explorer/testnet/tx/62830c9b054d53a6857d8e36ac116690ba656be0b5c806c0e39ae76d09640562) |
| El donante revocado intenta donar, y el verificador intenta atestarlo de nuevo | Rechazados: `#17` `DonorNotVerified` y `#14` `BlockedByCouncil` |
| El consejo apunta el verificador a su dominio real, `constancia.rodion.com.co` | [propuesta](https://stellar.expert/explorer/testnet/tx/fdf66b6eae6a3eaf3a6da168fd4b8a829c5ebf4c2ace5e7fe7c5338df74e4de5) · [aprobación](https://stellar.expert/explorer/testnet/tx/9d78c3c9dca77f99692a97d6f922118f27d564218118b59b1f6000b494db15b5) |
| En la demo publicada, dos oficiales aprueban a un donante y este dona 10 XLM | [constancia](https://stellar.expert/explorer/testnet/tx/84041c90bb8d4d61c4398f5a8ecf2686093dcb105ae42c2d69fb5c019bc0953b) · [donación](https://stellar.expert/explorer/testnet/tx/40a3a265d5911fa985c69ac033d5bb348d876cdcefbd0197ba5342380bcb7fa5) |

Los rechazos ocurren en la simulación, así que no llegan al ledger. Todo está registrado en
[`deployments/testnet.json`](deployments/testnet.json).

El mismo flujo, pasando por el servidor SEP-12 real (SEP-10, expediente SEP-12, aprobación de
dos oficiales) con `npm run e2e:testnet`: un donante nuevo es rechazado (`#17`); con la aprobación
del primer oficial no pasa nada en la cadena; con la del segundo, el verificador [lo atesta](https://stellar.expert/explorer/testnet/tx/27a357737a855c56690bda6feb450d2983841a51b85d12f016c14de574dc2d67),
[dona](https://stellar.expert/explorer/testnet/tx/0c6a9e6bdf0148db00ee69d2447b5580c2229019f954c55fb1696d21cb5f4a5c),
el oficial [revoca](https://stellar.expert/explorer/testnet/tx/f15a61454b4e92b6684ceab2a3df65361e9b4a4295e458adba238556241f17ce)
y vuelve a ser rechazado (`#17`).

**El código desplegado es el de este repositorio.** El WASM que compila el CI
([run 47487352259](https://github.com/jtrejos05/HackersTop/actions/runs/47487352259), artefacto
`wasm`) tiene el mismo SHA-256 que el instalado en testnet: `4d2586c8…88c2` (`identity-registry`)
y `efda868e…b406` (`budget-treasury`). Para comprobarlo:

```bash
stellar contract fetch --id CB72GMNP432TDNU3JDTNMYZKYNX6LPUJNXWNAFSFUYDGWZYV4USTDYA5 --network testnet -o registry.wasm
sha256sum registry.wasm   # 4d2586c804ddcf3e069a4fb36b2337464363c4514d1477b4e02c0d58491f88c2
```

Cada run de CI publica los hashes en su resumen.

### La demo web

[`apps/identity-web`](apps/identity-web) es la cara del producto, en español:

- **¿Esta fundación es real?** Cualquiera pega una dirección y ve su constancia leída de la
  cadena, con un sello. También puede comparar el NIT de la fundación con la huella registrada.
- **Donar.** El donante crea una cuenta de prueba, entra con SEP-10 y envía su expediente
  SEP-12, con su declaración de origen de fondos, si es persona expuesta políticamente (PEP) y
  la autorización de datos de la Ley 1581, que queda registrada con su fecha. Si intenta donar
  antes de verificarse, ve el rechazo del contrato. Cuando lo aprueban, dona, recibe el enlace
  de su transacción y su certificado de donación (artículo 125-2 del Estatuto Tributario).
  Una fundación declara además sus beneficiarios finales (DIAN, Resolución 164 de 2021), que
  también se cruzan con las listas.
- **Revisión.** Los oficiales de cumplimiento ven la cola de expedientes y las alertas de listas
  restrictivas: cada expediente se cruza con la Lista Clinton (OFAC SDN) y la lista consolidada de
  la ONU (18,726 registros, por nombre y por cédula o NIT colombianos; prueba con
  "Salvatore Mancuso"). Los datos de cada expediente se guardan cifrados (AES-256-GCM). Una persona de riesgo bajo se aprueba sola al
  enviar sus datos. Las fundaciones, y cualquiera de riesgo medio o alto, necesitan la aprobación de
  dos oficiales distintos (cuatro ojos); con la segunda, el verificador firma la constancia en testnet. Uno solo basta para rechazar o
  revocar. Cada expediente tiene un nivel de riesgo (bajo, medio, alto): uno alto, como un PEP o
  una coincidencia en listas, solo se aprueba con verificación reforzada, sin decirle a la persona
  por qué. La cola solo muestra iniciales y el nivel de riesgo, no datos personales; abrir un expediente, ver un documento y decidir
  queda en un registro de accesos encadenado con hashes. Los antecedentes judiciales (Policía) y
  disciplinarios (Procuraduría) se consultan por cédula con un botón, a través de Verifik, con la
  autorización de la persona; sin token, la demo usa resultados simulados y lo dice. Para otras
  fuentes sin API (RNMC, lista PEP de Función Pública, Rama Judicial) el oficial tiene enlaces.

```bash
scripts/demo-identity.sh   # una vez: crea y acredita al verificador (Stellar CLI 27)
scripts/demo-web.sh        # http://localhost:8642, oficiales: demo-oficial y demo-oficial-2
```

La demo web firma constancias con la llave de un verificador acreditado, que no se publica.
`scripts/demo-identity.sh` crea uno nuevo, despliega sus propios contratos y los anota en
`deployments/testnet.json`, de donde los lee la app.

![La constancia de la fundación de demo, sellada y leída de testnet](docs/img/constancia-web.png)

Sin navegador, `npm run e2e:testnet` en `services/sep12-kyc-server` recorre el mismo flujo SEP-10 →
SEP-12 → constancia en cadena → donación → revocación contra testnet.

### Pruébalo desde la terminal

Sin cuenta ni llaves, en tres comandos:

```bash
cd examples/identity-check && npm ci
npm run check -- CAZ4KEUW4JPB4WQSEH7JWP4GCKCOJOJPAM3TSIY3YVDOFMQHSS2NODRP --treasury CAZ4KEUW4JPB4WQSEH7JWP4GCKCOJOJPAM3TSIY3YVDOFMQHSS2NODRP
npm run check -- GAJ4YHCDG7BDX73V2KPIULSAXFNVBPJ7PXKQE2LUU37ATZVVEUPSEDYW --treasury CAZ4KEUW4JPB4WQSEH7JWP4GCKCOJOJPAM3TSIY3YVDOFMQHSS2NODRP
```

El primero muestra que el tesoro de la fundación tiene KYB verificado; el segundo, que el donante
revocado por el consejo ya no puede donar. Para repetir toda la historia con contratos y cuentas
nuevos: `scripts/demo-identity.sh` (Stellar CLI 27). Las pruebas: `make test` (contratos),
`npm test` en `services/sep12-kyc-server` y en `examples/identity-check`.

### Límites que declaramos

- **Los cuatro ojos los aplica el verificador, no el contrato.** `identity-registry` acepta la
  firma de un verificador acreditado; que dos oficiales distintos aprueben antes de firmar, o
  que el riesgo bajo se apruebe solo, es una regla del servidor de referencia, que queda registrada en la evidencia sellada.
- **Los oficiales entran con tokens fijos**, sin SEP-10 ni segundo factor. En producción
  entrarían con su propia cuenta y MFA.
- **La demo publicada es una sola instancia en un VPS**, sin alta disponibilidad, y la usa
  cualquiera con los tokens de oficial de demostración: no subas datos reales.
- **Antecedentes por cédula:** sin token de Verifik, los resultados son simulados y la app lo dice.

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
- **One attestation per subject and kind.** `identity-registry` keeps the latest one. A
  revoked attestation binds every other verifier until it would have expired: a second verifier
  cannot clear a donor that the first one revoked for fraud (`RevokedByAnotherVerifier`). While
  the attestation is valid, though, another accredited verifier can replace it, for example with
  a lower level. The council accredits few verifiers and can remove one, which voids everything
  it attested.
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
