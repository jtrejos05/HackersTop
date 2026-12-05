# Sanctions lists snapshot

`snapshot.json.gz` is what the server screens every customer file against. It keeps, from two
public lists, only what screening needs: names and aliases of people and organisations, the
sanctions program, and the Colombian cédula and NIT numbers that OFAC records in its remarks.
Vessels and aircraft are left out.

| List | Source | Published | Entries |
|---|---|---|---|
| OFAC Specially Designated Nationals ("Lista Clinton") | [SDN.CSV](https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.CSV) and [ALT.CSV](https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/ALT.CSV), US Treasury | 2026-12-02 | 17,718 |
| UN Security Council Consolidated List | [consolidated XML](https://unsolprodfiles.blob.core.windows.net/publiclegacyxmlfiles/EN/consolidatedLegacyByPRN.xml) | 2026-12-05 | 1,008 |

315 OFAC entries carry a Colombian cédula or NIT, which the server matches exactly.

Rebuild it from the live lists with `npm run sanctions:update` (in `services/sep12-kyc-server`),
then commit the new file: the publication dates go into every sealed evidence record
(`screened_against`), so an auditor knows which version of each list a decision relied on.
Both lists are public; OFAC's is a work of the US Government.
