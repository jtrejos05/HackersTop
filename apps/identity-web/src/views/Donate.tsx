import { Keypair } from "@stellar/stellar-sdk";
import { useCallback, useEffect, useRef, useState } from "react";

import { Certificate, type Donation } from "../components/Certificate";
import { Constancia } from "../components/Constancia";
import { Stepper } from "../components/Stepper";
import { CustomerForm } from "../components/CustomerForm";
import { getCustomer, signIn, type CustomerView } from "../lib/api";
import {
  ContractError,
  donate,
  friendbot,
  identityOf,
  projectFunds,
  xlmBalance,
  type Progress,
  type Standing,
} from "../lib/chain";
import { FOUNDATION, txUrl } from "../lib/config";
import { apiMessage, CONTRACT_ERRORS, shortAddr } from "../lib/text";

const KEY = "constancia.secret";
const TYPE = "constancia.type";
export type Profile = "donor" | "organization";

const STEPS = ["Tu cuenta", "Tus datos", "Revisión", "Tu donación"];

export function Donate() {
  const [kp, setKp] = useState<Keypair | undefined>(() => {
    const s = localStorage.getItem(KEY);
    return s ? Keypair.fromSecret(s) : undefined;
  });
  const [token, setToken] = useState<string>();
  const [type, setType] = useState<string>(() => localStorage.getItem(TYPE) ?? "donor");
  const [view, setView] = useState<CustomerView>();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string>();

  const refresh = useCallback(
    async (t = token, ty = type) => {
      if (!t) return;
      const v = await getCustomer(t, ty);
      setView(v);
      return v;
    },
    [token, type],
  );

  // Returning visitors: sign in again with the key kept in this browser.
  useEffect(() => {
    if (!kp || token) return;
    signIn(kp)
      .then(async (t) => {
        setToken(t);
        await refresh(t);
      })
      .catch((e: Error) => setError(apiMessage(e.message)));
  }, [kp, token, refresh]);

  const step =
    !kp || !token ? 0 : editing || !view || view.status === "NEEDS_INFO" ? 1 : view.status === "ACCEPTED" ? 3 : 2;

  function reset() {
    localStorage.removeItem(KEY);
    localStorage.removeItem(TYPE);
    setKp(undefined);
    setToken(undefined);
    setView(undefined);
    setEditing(false);
    setError(undefined);
  }

  return (
    <div className="page page--donate">
      <header className="pagehead">
        <h1>Dona a {FOUNDATION.name}</h1>
        <p>
          Su tesorería solo recibe dinero de donantes verificados. Verifícate una vez, con el estándar SEP-12, y tu
          constancia queda en Stellar para donar a cualquier fundación que lo exija.
        </p>
      </header>
      <Stepper steps={STEPS} current={step} />
      {error && (
        <p className="notice notice--bad" role="alert">
          {error}
        </p>
      )}

      {step === 0 && (
        <AccountStep
          onReady={(k, t) => {
            setKp(k);
            setToken(t);
            void refresh(t);
          }}
        />
      )}

      {step === 1 && kp && token && (
        <div className="split">
          <CustomerForm
            token={token}
            type={type}
            view={view}
            onType={(t) => {
              setType(t);
              localStorage.setItem(TYPE, t);
              void refresh(token, t);
            }}
            onSubmitted={(v) => {
              setView(v);
              if (v.status !== "NEEDS_INFO") setEditing(false);
            }}
          />
          <TryUnverified kp={kp} />
        </div>
      )}

      {step === 2 && kp && view && (
        <ReviewStep
          view={view}
          poll={() => refresh()}
          onFix={() => setEditing(true)}
          aside={<TryUnverified kp={kp} />}
        />
      )}

      {step === 3 && kp && token && <DonateStep kp={kp} token={token} />}

      {kp && (
        <footer className="pagefoot">
          <span>
            Tu cuenta de prueba: <span className="hash">{shortAddr(kp.publicKey())}</span>, guardada solo en este
            navegador.
          </span>
          <button className="link" onClick={reset}>
            Empezar de nuevo con otra cuenta
          </button>
        </footer>
      )}
    </div>
  );
}

// ---- Step 1 ----

type Phase = "idle" | "key" | "funds" | "signin" | "done";

function AccountStep({ onReady }: { onReady: (kp: Keypair, token: string) => void }) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string>();

  async function create() {
    setError(undefined);
    try {
      setPhase("key");
      const kp = Keypair.random();
      localStorage.setItem(KEY, kp.secret());
      setPhase("funds");
      await friendbot(kp.publicKey());
      setPhase("signin");
      const token = await signIn(kp);
      setPhase("done");
      onReady(kp, token);
    } catch (e) {
      localStorage.removeItem(KEY);
      setPhase("idle");
      setError(apiMessage((e as Error).message));
    }
  }

  const order: Phase[] = ["key", "funds", "signin", "done"];
  const reached = (p: Phase) => phase !== "idle" && order.indexOf(phase) >= order.indexOf(p);
  const items: [Phase, string][] = [
    ["key", "Creamos una llave de Stellar en tu navegador"],
    ["funds", "Friendbot le pone 10.000 XLM de prueba"],
    ["signin", "Firmas un reto SEP-10 para entrar, sin contraseña"],
  ];

  return (
    <section className="panel">
      <h2>Crea tu cuenta de prueba</h2>
      <p>
        En la demo no necesitas billetera: creamos una cuenta en la red de pruebas de Stellar. El dinero no es real. En
        producción entrarías con tu propia billetera, de la misma forma.
      </p>
      <ul className="checklist">
        {items.map(([p, label]) => (
          <li key={p} className={reached(p) ? (phase === p ? "is-busy" : "is-done") : ""}>
            {label}
          </li>
        ))}
      </ul>
      {error && <p className="notice notice--bad">{error}</p>}
      <button className="btn btn--primary" onClick={create} disabled={phase !== "idle"}>
        {phase === "idle" ? "Crear mi cuenta de prueba" : "Creando tu cuenta…"}
      </button>
    </section>
  );
}

// ---- Before verification ----

function TryUnverified({ kp }: { kp: Keypair }) {
  const [state, setState] = useState<"idle" | "busy" | "refused" | "ok" | "error">("idle");
  const [hash, setHash] = useState<string>();

  async function attempt() {
    setState("busy");
    try {
      setHash(await donate(kp, 1));
      setState("ok");
    } catch (e) {
      setState(e instanceof ContractError && e.code === 17 ? "refused" : "error");
    }
  }

  return (
    <aside className="aside">
      <h3>¿Y si dono sin verificarme?</h3>
      <p>Inténtalo: enviamos 1 XLM de prueba a la tesorería de la fundación.</p>
      <button className="btn btn--quiet" onClick={attempt} disabled={state === "busy"}>
        {state === "busy" ? "Enviando…" : "Intentar donar 1 XLM"}
      </button>
      {state === "refused" && (
        <div className="refusal" role="status">
          <strong>{CONTRACT_ERRORS[17]!.title}</strong>
          <p>{CONTRACT_ERRORS[17]!.body}</p>
          <p className="refusal__code">Respuesta del contrato: DonorNotVerified, error 17. No se movió ningún XLM.</p>
        </div>
      )}
      {state === "ok" && hash && (
        <p className="notice notice--ok">
          Se aceptó: tu cuenta ya está verificada.{" "}
          <a href={txUrl(hash)} target="_blank" rel="noreferrer">
            Ver la transacción
          </a>
        </p>
      )}
      {state === "error" && <p className="notice notice--bad">La red no respondió. Intenta de nuevo.</p>}
    </aside>
  );
}

// ---- Step 3 ----

function ReviewStep({
  view,
  poll,
  onFix,
  aside,
}: {
  view: CustomerView;
  poll: () => Promise<unknown>;
  onFix: () => void;
  aside: React.ReactNode;
}) {
  useEffect(() => {
    if (view.status !== "PROCESSING") return;
    const t = setInterval(() => void poll(), 4000);
    return () => clearInterval(t);
  }, [view.status, poll]);

  if (view.status === "REJECTED") {
    return (
      <section className="panel panel--bad">
        <h2>Tu verificación no fue aprobada</h2>
        <p>{view.message ?? "El oficial de cumplimiento no aprobó el expediente."}</p>
        <button className="btn btn--primary" onClick={onFix}>
          Corregir mis datos y reenviar
        </button>
      </section>
    );
  }

  return (
    <div className="split">
      <section className="panel">
        <h2>Tu expediente está en revisión</h2>
        <p>
          Un oficial de cumplimiento del verificador revisa tus datos y los cruza con listas restrictivas. Cuando lo
          apruebe, el verificador deja tu constancia en Stellar y esta página avanza sola.
        </p>
        <p className="waiting" role="status">
          <span className="waiting__dot" aria-hidden="true" />
          Esperando la decisión del oficial
        </p>
        <div className="callout">
          <p>
            <strong>En esta demo, tú también eres el oficial.</strong> Abre la revisión en otra pestaña, revisa tu
            expediente y apruébalo.
          </p>
          <a className="btn btn--quiet" href="#/revision" target="_blank" rel="noreferrer">
            Abrir la revisión en otra pestaña
          </a>
        </div>
      </section>
      {aside}
    </div>
  );
}

// ---- Step 4 ----

const AMOUNTS = [5, 10, 25];
const PROGRESS: Record<Progress, string> = {
  simulating: "Comprobando con el contrato de la fundación…",
  signing: "Firmando con tu llave…",
  sending: "Enviando a Stellar…",
  confirming: "Esperando la confirmación de la red…",
};

const DONATIONS = "constancia.donations";

function DonateStep({ kp, token }: { kp: Keypair; token: string }) {
  // Hash, amount and date of each donation, never personal data: enough to reissue its certificate.
  const [donations, setDonations] = useState<Donation[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(DONATIONS) ?? "[]") as Donation[];
    } catch {
      return [];
    }
  });
  const [certFor, setCertFor] = useState<Donation>();
  const [identity, setIdentity] = useState<{ kyc: Standing; kyb: Standing }>();
  const [amount, setAmount] = useState(10);
  const [progress, setProgress] = useState<Progress>();
  const [receipt, setReceipt] = useState<{ hash: string; amount: number; total: number }>();
  const [balance, setBalance] = useState<number>();
  const [error, setError] = useState<string>();
  const landed = useRef(false);

  useEffect(() => {
    // The attestation can take a ledger or two to be readable: retry briefly.
    let stop = false;
    (async () => {
      for (let i = 0; i < 8 && !stop; i++) {
        const id = await identityOf(kp.publicKey()).catch(() => undefined);
        if (id && (id.kyc.status === "Verified" || id.kyb.status === "Verified")) {
          setIdentity(id);
          return;
        }
        if (id && i === 7) setIdentity(id);
        await new Promise((r) => setTimeout(r, 2500));
      }
    })();
    void xlmBalance(kp.publicKey()).then(setBalance);
    return () => {
      stop = true;
    };
  }, [kp]);

  async function give() {
    setError(undefined);
    setReceipt(undefined);
    try {
      const hash = await donate(kp, amount, setProgress);
      const total = Number(await projectFunds()) / 1e7;
      setReceipt({ hash, amount, total });
      const next = [{ hash, amount, at: new Date().toISOString() }, ...donations];
      setDonations(next);
      localStorage.setItem(DONATIONS, JSON.stringify(next));
      void xlmBalance(kp.publicKey()).then(setBalance);
    } catch (e) {
      setError(
        e instanceof ContractError
          ? `${CONTRACT_ERRORS[e.code]?.title ?? "El contrato rechazó la donación"}. ${CONTRACT_ERRORS[e.code]?.body ?? ""}`
          : (e as Error).message,
      );
    } finally {
      setProgress(undefined);
    }
  }

  const land = !landed.current && !!identity;
  if (identity) landed.current = true;

  return (
    <div className="donate">
      {identity ? (
        <Constancia address={kp.publicKey()} kyc={identity.kyc} kyb={identity.kyb} land={land} />
      ) : (
        <p className="waiting" role="status">
          <span className="waiting__dot" aria-hidden="true" />
          Leyendo tu constancia en Stellar…
        </p>
      )}

      <section className="panel panel--give">
        <h2>Ya puedes donar</h2>
        <p>
          Tu donación va a la tesorería de {FOUNDATION.name}, para el proyecto {FOUNDATION.project}. Cada peso queda
          registrado con Proof of Spend: en qué se gasta, con qué factura y quién lo aprobó.
        </p>
        <fieldset className="amounts">
          <legend>¿Cuánto quieres donar?</legend>
          {AMOUNTS.map((a) => (
            <label key={a} className={`amount ${amount === a ? "is-on" : ""}`}>
              <input type="radio" name="amount" value={a} checked={amount === a} onChange={() => setAmount(a)} />
              {a} XLM
            </label>
          ))}
        </fieldset>
        {balance !== undefined && (
          <p className="muted">Tienes {balance.toLocaleString("es-CO", { maximumFractionDigits: 2 })} XLM de prueba.</p>
        )}
        <button className="btn btn--primary btn--big" onClick={give} disabled={!!progress}>
          {progress ? PROGRESS[progress] : `Donar ${amount} XLM`}
        </button>
        {error && <p className="notice notice--bad">{error}</p>}
        {receipt && (
          <div className="receipt" role="status">
            <p className="receipt__title">
              Donaste {receipt.amount} XLM a {FOUNDATION.name}
            </p>
            <p>
              El contrato comprobó tu constancia antes de aceptar el dinero. El proyecto lleva{" "}
              {receipt.total.toLocaleString("es-CO")} XLM recibidos en total.
            </p>
            <a href={txUrl(receipt.hash)} target="_blank" rel="noreferrer">
              Ver tu donación en el explorador de Stellar
            </a>
          </div>
        )}
        {donations.length > 0 && (
          <div className="donations">
            <h3>Tus certificados de donación</h3>
            <ul>
              {donations.map((d) => (
                <li key={d.hash}>
                  <button type="button" className="link" onClick={() => setCertFor(d)}>
                    {d.amount} XLM,{" "}
                    {new Date(d.at).toLocaleDateString("es-CO", { day: "numeric", month: "short", year: "numeric" })}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
      {certFor && <Certificate key={certFor.hash} token={token} donor={kp.publicKey()} donation={certFor} />}
    </div>
  );
}
