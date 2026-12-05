import { useEffect, useState } from "react";

import { certificate, type CertificateData } from "../lib/api";
import { identityOf, type Standing } from "../lib/chain";
import { FOUNDATION, txUrl } from "../lib/config";
import { apiMessage, dateEs, ID_TYPES } from "../lib/text";

export interface Donation {
  hash: string;
  amount: number;
  at: string;
}

/**
 * The donation certificate (art. 125-2 del Estatuto Tributario): who gave, to
 * whom, how much, how and for what, with both identities checked on Stellar.
 * The donor's name and id come from the verifier, to the donor only; the rest
 * anyone can check on the ledger with the transaction.
 */
export function Certificate({ token, donor, donation }: { token: string; donor: string; donation: Donation }) {
  const [data, setData] = useState<CertificateData>();
  const [foundation, setFoundation] = useState<Standing>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    certificate(token)
      .then(setData)
      .catch((e: Error) => setError(apiMessage(e.message)));
    identityOf(FOUNDATION.treasury)
      .then((id) => setFoundation(id.kyb))
      .catch(() => undefined);
  }, [token]);

  if (error) return <p className="notice notice--bad">{error}</p>;
  if (!data) return null;

  const day = new Date(donation.at).toLocaleDateString("es-CO", { day: "numeric", month: "long", year: "numeric" });
  const doc = data.document.type === "nit" ? "NIT" : (ID_TYPES[data.document.type] ?? data.document.type);

  return (
    <article className="certificate" aria-label="Certificado de donación">
      <header>
        <h2>Certificado de donación</h2>
        <p className="muted">
          {FOUNDATION.name}, NIT {FOUNDATION.nit}, certifica que recibió la siguiente donación.
        </p>
      </header>
      <dl>
        <div>
          <dt>Donante</dt>
          <dd>
            {data.name}, {doc} {data.document.number}
          </dd>
        </div>
        <div>
          <dt>Fecha</dt>
          <dd>{day}</dd>
        </div>
        <div>
          <dt>Monto</dt>
          <dd>{donation.amount.toLocaleString("es-CO")} XLM</dd>
        </div>
        <div>
          <dt>Forma</dt>
          <dd>Transferencia en la red Stellar (testnet) a la tesorería de la fundación</dd>
        </div>
        <div>
          <dt>Destinación</dt>
          <dd>Proyecto {FOUNDATION.project}</dd>
        </div>
        <div>
          <dt>Transacción</dt>
          <dd>
            <a className="hash" href={txUrl(donation.hash)} target="_blank" rel="noreferrer">
              {donation.hash.slice(0, 16)}…
            </a>
          </dd>
        </div>
      </dl>
      <ul className="certificate__checks">
        <li>
          Donante verificado ({data.kind === "Kyb" ? "KYB" : "KYC"} {data.level === 2 ? "reforzado" : "básico"}) en el
          registro de identidad de Stellar, cuenta <span className="hash">{donor.slice(0, 8)}…</span>
          {data.evidence_hash && (
            <>
              , evidencia <span className="hash">{data.evidence_hash.slice(0, 12)}…</span>
            </>
          )}
          .
        </li>
        <li>
          {foundation?.status === "Verified"
            ? `Fundación verificada (KYB) en el mismo registro, vigente hasta el ${dateEs(foundation.expiresAt)}.`
            : foundation
              ? "La fundación todavía no tiene constancia KYB vigente en el registro."
              : "Consultando la verificación de la fundación en Stellar…"}
        </li>
        <li>
          La tesorería solo aceptó el dinero después de comprobar en el contrato que el donante estaba verificado.
        </li>
      </ul>
      <p className="certificate__legal muted">
        Para el descuento del artículo 125-2 del Estatuto Tributario, la fundación entrega este certificado firmado por
        su revisor fiscal o contador. Los datos de la donación se pueden comprobar en Stellar con la transacción.
      </p>
      <button type="button" className="btn btn--quiet certificate__print" onClick={() => window.print()}>
        Imprimir o guardar en PDF
      </button>
    </article>
  );
}
