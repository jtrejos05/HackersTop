import { useEffect, useState } from "react";

import type { Policy, Standing } from "../lib/chain";
import { addressUrl } from "../lib/config";
import type { Published } from "../lib/foundation-toml";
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
      return `${who} con verificador ya no acreditado`;
    default:
      return isContract ? "Esta tesorería no tiene constancia" : "Esta cuenta no tiene constancia";
  }
}

function explanation(s: Standing): string {
  switch (s.status) {
    case "Verified":
      return s.kind === "Kyb"
        ? "Un verificador acreditado revisó sus documentos y su NIT. En la cadena solo está el hash del NIT."
        : "Un verificador acreditado revisó su identidad. En la cadena no hay datos personales.";
    case "Revoked":
      return "Se retiró. Sus donaciones y pagos se rechazan.";
    case "Expired":
      return "Venció y debe renovarse.";
    case "VerifierRemoved":
      return "El consejo retiró al verificador que la emitió. Ya no cuenta.";
    default:
      return "Ningún verificador la ha registrado. No prueba que sea falsa ni real.";
  }
}

export function Constancia({
  address,
  kyc,
  kyb,
  policy,
  published,
  land,
}: {
  address: string;
  kyc: Standing;
  kyb: Standing;
  policy?: Policy | null;
  /** The domain whose stellar.toml names this treasury. */
  published?: Published;
  land?: boolean;
}) {
  const s = mainStanding(kyc, kyb);
  const isContract = address.startsWith("C");
  return (
    <article className={`constancia constancia--${TONE[s.status]}`} aria-live="polite">
      <div className="constancia__seal">
        <Seal
          tone={TONE[s.status]}
          land={land}
          date={s.status === "Verified" && s.expiresAt ? `HASTA ${sealDate(s.expiresAt)}` : undefined}
        />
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
          {published && (
            <div>
              <dt>Publicada por</dt>
              <dd>
                <a href={`https://${published.domain}/.well-known/stellar.toml`} target="_blank" rel="noreferrer">
                  {published.domain}
                </a>
                {published.confirmed ? (
                  <span className="muted"> (confirmado en cadena)</span>
                ) : (
                  <span className="flag"> Sin confirmar: ningún administrador del tesoro apunta a este dominio</span>
                )}
              </dd>
            </div>
          )}
          {s.status !== "None" && (
            <>
              <div>
                <dt>Tipo</dt>
                <dd>
                  {s.kind === "Kyb" ? "KYB de organización" : "KYC de persona"}, nivel {levelName(s.level)}
                </dd>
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
                {policy.payees ? " y solo paga a proveedores verificados" : ""}. Lo aplica el contrato.
              </dd>
            </div>
          )}
          {policy === undefined && isContract && (
            <div className="constancia__policy">
              <dt>Reglas de esta tesorería</dt>
              <dd>Acepta dinero de cualquiera.</dd>
            </div>
          )}
        </dl>
        {s.kind === "Kyb" && s.subjectRef && <NitCheck subjectRef={s.subjectRef} initial={published?.nit} />}
      </div>
    </article>
  );
}

/** Lets anyone confirm the NIT behind a KYB constancia, without trusting this page. */
function NitCheck({ subjectRef, initial }: { subjectRef: string; initial?: string }) {
  const [nit, setNit] = useState(initial ?? "");
  const [result, setResult] = useState<{ ok: boolean; text: string }>();

  // The NIT the foundation publishes on its domain is compared at once.
  useEffect(() => {
    if (initial) void compare(initial);
  }, [initial]);

  async function check(e: React.FormEvent) {
    e.preventDefault();
    await compare(nit);
  }

  async function compare(nit: string) {
    const c = checkNit(nit);
    if (!c.ok) {
      setResult({
        ok: false,
        text: c.reason === "digit" ? `El dígito debería ser ${c.expected}.` : "Ejemplo: 900123456-8.",
      });
      return;
    }
    const match = (await kybSubjectRef(c.base)) === subjectRef;
    setResult({
      ok: match,
      text: match
        ? `Coincide con el NIT ${formatNit(c.base, c.dv)}.`
        : `No coincide con el NIT ${formatNit(c.base, c.dv)}.`,
    });
  }

  return (
    <form className="nitcheck" onSubmit={check}>
      <label htmlFor="nit">Compara un NIT con la cadena</label>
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
        La cadena guarda <span className="hash">sha256("kyb:COL:" + NIT)</span>; se calcula en tu navegador. NIT en el{" "}
        <a href="https://www.rues.org.co/" target="_blank" rel="noreferrer">
          RUES
        </a>
        .
      </p>
    </form>
  );
}
