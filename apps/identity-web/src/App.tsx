import { useEffect, useState } from "react";

import { addressUrl, REGISTRY, TREASURY } from "./lib/config";
import { shortAddr } from "./lib/text";
import { Check } from "./views/Check";
import { Donate } from "./views/Donate";
import { Review } from "./views/Review";

const ROUTES = [
  ["#/", "Comprobar una fundación"],
  ["#/donar", "Donar"],
  ["#/revision", "Revisión"],
] as const;

function useHash(): string {
  const [hash, setHash] = useState(() => window.location.hash || "#/");
  useEffect(() => {
    const on = () => {
      setHash(window.location.hash || "#/");
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return hash;
}

export function App() {
  const hash = useHash();
  const route = ROUTES.find(([r]) => r === hash)?.[0] ?? "#/";

  return (
    <>
      <a className="skip" href="#main">
        Ir al contenido
      </a>
      <header className="topbar">
        <a className="brand" href="#/">
          <svg viewBox="0 0 32 32" aria-hidden="true">
            <circle cx="16" cy="16" r="13" />
            <path d="M10 16.5l4 4 8-9" />
          </svg>
          Constancia
        </a>
        <nav aria-label="Principal">
          {ROUTES.map(([r, label]) => (
            <a key={r} href={r} aria-current={route === r ? "page" : undefined}>
              {label}
            </a>
          ))}
        </nav>
      </header>
      <p className="demobar">
        Esto es una demo: usa datos de prueba, no tu cédula ni documentos reales. Cualquiera puede entrar como oficial.
      </p>
      <main id="main">
        {route === "#/" && <Check />}
        {route === "#/donar" && <Donate />}
        {route === "#/revision" && <Review />}
      </main>
      <footer className="sitefoot">
        <p>
          Demo en la red de pruebas de Stellar: nada de lo que se mueve aquí es dinero real. Registro de identidad{" "}
          <a href={addressUrl(REGISTRY)} target="_blank" rel="noreferrer" className="hash">
            {shortAddr(REGISTRY)}
          </a>
          , tesorería de la fundación{" "}
          <a href={addressUrl(TREASURY)} target="_blank" rel="noreferrer" className="hash">
            {shortAddr(TREASURY)}
          </a>
          .
        </p>
        <p>
          Equipo IdentificacionDonantes, Legacy Ledger 2026.{" "}
          <a href="https://github.com/jtrejos05/HackersTop" target="_blank" rel="noreferrer">
            Código fuente
          </a>
        </p>
      </footer>
    </>
  );
}
