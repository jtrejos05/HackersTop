import { useEffect, useState } from "react";

import { Constancia } from "../components/Constancia";
import {
  homeDomainOf,
  identityOf,
  isAddress,
  policyOf,
  treasuryAdmins,
  type Policy,
  type Standing,
} from "../lib/chain";
import { FOUNDATION, FOUNDATION_DOMAIN, REVOKED_DONOR } from "../lib/config";
import { isDomain, readFoundationToml, type Published } from "../lib/foundation-toml";

interface Result {
  address: string;
  kyc: Standing;
  kyb: Standing;
  policy: Policy | undefined | null;
  /** When the address came from a domain's stellar.toml. */
  published?: Published;
}

/** `?d=fundacion.org` opens the check for that domain. */
const START = new URLSearchParams(window.location.search).get("d") || FOUNDATION.treasury;

/** "¿Esta fundación es real?": the answer comes from the ledger, not from this page. */
export function Check() {
  const [address, setAddress] = useState(START);
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function run(a: string) {
    const input = a
      .trim()
      .replace(/^https?:\/\//, "")
      .replace(/\/.*$/, "");
    setAddress(input);
    let target = input;
    let published: Published | undefined;
    if (!isAddress(input) && !isDomain(input)) {
      setError("Escribe un dominio o una dirección G… o C… de 56 caracteres.");
      return;
    }
    setBusy(true);
    setError(undefined);
    if (isDomain(input)) {
      try {
        published = await readFoundationToml(input);
      } catch {
        setError(`No se pudo leer ${input}/.well-known/stellar.toml.`);
        setBusy(false);
        return;
      }
      if (!published.treasury || !isAddress(published.treasury)) {
        setError(`${input} no publica una tesorería (TREASURY) en su stellar.toml.`);
        setBusy(false);
        return;
      }
      target = published.treasury;
      const admins = await treasuryAdmins(target).catch(() => []);
      const homes = await Promise.all(admins.map((a) => homeDomainOf(a).catch(() => undefined)));
      published.confirmed = homes.includes(input.toLowerCase());
    }
    try {
      const [id, policy] = await Promise.all([
        identityOf(target),
        target.startsWith("C") ? policyOf(target) : Promise.resolve(null),
      ]);
      setResult({ address: target, ...id, policy, published });
    } catch {
      setError("No se pudo leer la cadena. Intenta de nuevo.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void run(START);
  }, []);

  return (
    <div className="page page--check">
      <header className="hero">
        <h1 className="hero__title">¿Esta fundación es real?</h1>
        <p className="hero__lead">Escribe su dominio o la dirección de su tesorería. La respuesta sale de Stellar.</p>
        <form
          className="lookup"
          onSubmit={(e) => {
            e.preventDefault();
            void run(address);
          }}
        >
          <label htmlFor="address" className="sr-only">
            Dominio o dirección de Stellar
          </label>
          <input
            id="address"
            className="lookup__input hash"
            value={address}
            spellCheck={false}
            autoComplete="off"
            placeholder="fundacion.org, C… o G…"
            onChange={(e) => setAddress(e.target.value)}
          />
          <button className="btn btn--primary" disabled={busy}>
            {busy ? "Consultando…" : "Comprobar"}
          </button>
        </form>
        <p className="lookup__examples">
          Ejemplos:{" "}
          <button type="button" className="link" onClick={() => void run(FOUNDATION.treasury)}>
            {FOUNDATION.name}
          </button>
          {", "}
          <button type="button" className="link" onClick={() => void run(FOUNDATION_DOMAIN)}>
            {FOUNDATION_DOMAIN}
          </button>
          {" o "}
          <button type="button" className="link" onClick={() => void run(REVOKED_DONOR)}>
            un donante revocado
          </button>
        </p>
      </header>

      {error && (
        <p className="notice notice--bad" role="alert">
          {error}
        </p>
      )}
      {result && !error && (
        <Constancia
          key={result.address}
          address={result.address}
          kyc={result.kyc}
          kyb={result.kyb}
          policy={result.policy}
          published={result.published}
          land
        />
      )}

      <section className="explainer" aria-labelledby="how">
        <h2 id="how">Por qué confiar</h2>
        <div className="explainer__grid">
          <p>
            <strong>Quién verifica.</strong> Un verificador acreditado por un consejo de dos firmas. En la cadena solo
            quedan hashes, no datos personales.
          </p>
          <p>
            <strong>Qué protege.</strong> La tesorería rechaza donantes y proveedores sin verificar. Nadie puede
            saltárselo.
          </p>
          <p>
            <strong>Qué no prueba.</strong> Que el verificador hizo bien su trabajo. Para eso hay un expediente sellado
            que un auditor puede pedir.
          </p>
        </div>
        <a className="btn btn--primary" href="#/donar">
          Verifícate y dona
        </a>
      </section>
    </div>
  );
}
