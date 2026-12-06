import { useEffect, useState } from "react";

import { Constancia } from "../components/Constancia";
import { identityOf, isAddress, policyOf, type Policy, type Standing } from "../lib/chain";
import { FOUNDATION, REVOKED_DONOR } from "../lib/config";

interface Result {
  address: string;
  kyc: Standing;
  kyb: Standing;
  policy: Policy | undefined | null;
}

/** "¿Esta fundación es real?": the answer comes from the ledger, not from this page. */
export function Check() {
  const [address, setAddress] = useState(FOUNDATION.treasury);
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function run(a: string) {
    const target = a.trim();
    setAddress(target);
    if (!isAddress(target)) {
      setError("Dirección no válida: empieza por G o C y tiene 56 caracteres.");
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const [id, policy] = await Promise.all([
        identityOf(target),
        target.startsWith("C") ? policyOf(target) : Promise.resolve(null),
      ]);
      setResult({ address: target, ...id, policy });
    } catch {
      setError("No se pudo leer la cadena. Intenta de nuevo.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void run(FOUNDATION.treasury);
  }, []);

  return (
    <div className="page page--check">
      <header className="hero">
        <h1 className="hero__title">¿Esta fundación es real?</h1>
        <p className="hero__lead">Pega la dirección de su tesorería. La respuesta sale de Stellar.</p>
        <form
          className="lookup"
          onSubmit={(e) => {
            e.preventDefault();
            void run(address);
          }}
        >
          <label htmlFor="address" className="sr-only">
            Dirección de Stellar
          </label>
          <input
            id="address"
            className="lookup__input hash"
            value={address}
            spellCheck={false}
            autoComplete="off"
            placeholder="C… o G…"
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
