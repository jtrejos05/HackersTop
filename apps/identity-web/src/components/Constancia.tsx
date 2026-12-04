import { useState } from "react";

import type { Policy, Standing } from "../lib/chain";
import { addressUrl } from "../lib/config";
import { checkNit, formatNit, kybSubjectRef } from "../lib/nit";
import { dateEs, levelName, shortAddr } from "../lib/text";
import { Seal, type SealTone } from "./Seal";

function sealDate(secs: number): string {
  const d = new Date(secs * 1000);
  return `${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
}

const TONE: Record<Standing["status"], SealTone> = {
  Verified: "verified",
  Revoked: "revoked",
  Expired: "expired",
  VerifierRemoved: "revoked",
  None: "none",
};

/** The standing that speaks for an address: a verified one first, then any with history. */
export function mainStanding(kyc: Standing, kyb: Standing): Standing {
  return [kyb, kyc].find((s) => s.status === "Verified") ?? [kyb, kyc].find((s) => s.status !== "None") ?? kyc;
}

function headline(s: Standing, isContract: boolean): string {
  const who = s.kind === "Kyb" ? (isContract ? "Tesorería de una organización" : "Organización") : "Persona";
  switch (s.status) {
    case "Verified":
      return `${who} verificada`;
    case "Revoked":
      return `${who} con verificación revocada`;
    case "Expired":
      return `${who} con verificación vencida`;
    case "VerifierRemoved":
      return `${who} verificada por alguien que ya no está acreditado`;
    default:
      return isContract ? "Esta tesorería no tiene constancia" : "Esta cuenta no tiene constancia";
  }
}

function explanation(s: Standing): string {
  switch (s.status) {
    case "Verified":
      return s.kind === "Kyb"
        ? "Un verificador acreditado revisó sus documentos de constitución y su NIT. Lo que queda en la cadena es la huella del NIT, no los documentos."
        : "Un verificador acreditado revisó la identidad de esta persona. En la cadena no hay datos personales: solo la constancia.";
    case "Revoked":
      return "La constancia existió, pero se retiró. Sus donaciones y pagos se rechazan hasta que alguien la verifique de nuevo.";
    case "Expired":
      return "La constancia venció y debe renovarse.";
    case "VerifierRemoved":
      return "El consejo retiró la acreditación del verificador que la emitió, así que ya no cuenta.";
    default:
      return "Ningún verificador acreditado ha registrado esta dirección. Eso no prueba que sea falsa, pero tampoco que sea real.";
  }
}

export function Constancia({
  address,
  kyc,
  kyb,
  policy,
  land,
}: {
  address: string;
  kyc: Standing;
  kyb: Standing;
  policy?: Policy | null;
  land?: boolean;
}) {
  const s = mainStanding(kyc, kyb);
  const isContract = address.startsWith("C");
  return (
    <article className={`constancia constancia--${TONE[s.status]}`} aria-live="polite">
      <div className="constancia__seal">
        <Seal tone={TONE[s.status]} land={land} date={s.status === "Verified" && s.expiresAt ? `HASTA ${sealDate(s.expiresAt)}` : undefined} />
      </div>
      <div className="constancia__body">
        <h2 className="constancia__title">{headline(s, isContract)}</h2>
        <p className="constancia__lead">{explanation(s)}</p>
        <dl className="constancia__facts">
          <div>
            <dt>Dirección</dt>
            <dd>
              <a href={addressUrl(address)} target="_blank" rel="noreferrer" className="hash">
                {shortAddr(address)}
              </a>
            </dd>
          </div>
          {s.status !== "None" && (
            <>
              <div>
                <dt>Tipo</dt>
                <dd>{s.kind === "Kyb" ? "KYB de organización" : "KYC de persona"}, nivel {levelName(s.level)}</dd>
              </div>
              <div>
                <dt>{s.status === "Expired" ? "Venció el" : "Vigente hasta"}</dt>
                <dd>{dateEs(s.expiresAt)}</dd>
              </div>
              {s.verifier && (
                <div>
                  <dt>Verificador</dt>
                  <dd>
                    <a href={addressUrl(s.verifier)} target="_blank" rel="noreferrer" className="hash">
                      {shortAddr(s.verifier)}
                    </a>
                  </dd>
                </div>
              )}
            </>
          )}
          {policy && (
            <div className="constancia__policy">
              <dt>Reglas de esta tesorería</dt>
              <dd>
                Solo acepta donantes verificados
                {policy.payees ? " y solo paga a proveedores verificados" : ""}. Lo hace cumplir el contrato.
              </dd>
            </div>
          )}
          {policy === undefined && isContract && (
            <div className="constancia__policy">
              <dt>Reglas de esta tesorería</dt>
              <dd>Acepta dinero de cualquiera: no exige verificación.</dd>
            </div>
          )}
        </dl>
        {s.kind === "Kyb" && s.subjectRef && <NitCheck subjectRef={s.subjectRef} />}
      </div>
    </article>
  );
}

/** Lets anyone confirm the NIT behind a KYB constancia, without trusting this page. */
function NitCheck({ subjectRef }: { subjectRef: string }) {
  const [nit, setNit] = useState("");
  const [result, setResult] = useState<{ ok: boolean; text: string }>();

  async function check(e: React.FormEvent) {
    e.preventDefault();
    const c = checkNit(nit);
    if (!c.ok) {
      setResult({
        ok: false,
        text:
          c.reason === "digit"
            ? `El dígito de verificación de ese NIT debería ser ${c.expected}. Revísalo.`
            : "Escribe el NIT con su dígito de verificación, por ejemplo 900123456-8.",
      });
      return;
    }
    const match = (await kybSubjectRef(c.base)) === subjectRef;
    setResult({
      ok: match,
      text: match
        ? `Coincide. Esta constancia es de la organización con NIT ${formatNit(c.base, c.dv)}.`
        : `No coincide. Esta constancia no es del NIT ${formatNit(c.base, c.dv)}.`,
    });
  }

  return (
    <form className="nitcheck" onSubmit={check}>
      <label htmlFor="nit">¿Tienes el NIT de la fundación? Compáralo con la cadena</label>
      <div className="nitcheck__row">
        <input
          id="nit"
          inputMode="numeric"
          placeholder="900123456-8"
          value={nit}
          onChange={(e) => {
            setNit(e.target.value);
            setResult(undefined);
          }}
        />
        <button type="submit" className="btn btn--quiet">
          Comparar
        </button>
      </div>
      {result && (
        <p className={`nitcheck__result ${result.ok ? "is-ok" : "is-bad"}`} role="status">
          {result.text}
        </p>
      )}
      <p className="nitcheck__note">
        La cadena guarda <span className="hash">sha256("kyb:COL:" + NIT)</span>. El cálculo se hace en tu navegador:
        puedes buscar el NIT en el RUES y comprobarlo tú mismo.
      </p>
    </form>
  );
}
