import { useCallback, useEffect, useState } from "react";

import {
  accessLog,
  backgroundCheck,
  decide,
  fileUrl,
  listCustomers,
  me,
  openCustomer,
  revoke,
  type AccessEntry,
  type BackgroundCheck,
  type Officer,
  type OfficerCustomer,
  type QueueItem,
} from "../lib/api";
import { txUrl } from "../lib/config";
import {
  apiMessage,
  CHOICES,
  COUNTRIES,
  dateEs,
  FIELD_LABELS,
  ID_TYPES,
  RISK_LEVELS,
  riskReason,
  shortAddr,
} from "../lib/text";

const TOKEN = "constancia.officer";

const QUEUES = [
  ["PROCESSING", "Por revisar"],
  ["ACCEPTED", "Aprobados"],
  ["REJECTED", "Rechazados"],
] as const;

const TYPE_NAMES: Record<string, string> = {
  donor: "Persona, básica",
  "donor-enhanced": "Persona, reforzada",
  organization: "Organización, básica",
  "organization-enhanced": "Organización, reforzada",
};

const REASONS: Record<string, string> = {
  fraud: "Fraude o suplantación",
  sanctions: "Aparece en una lista restrictiva",
  docs_exp: "Documentos vencidos",
};

/** The compliance officer's desk: review each file, then accept (attest on chain) or reject. */
export function Review() {
  // The token in use, set only when the officer signs in; `draft` is what is being typed.
  const [token, setToken] = useState(() => sessionStorage.getItem(TOKEN) ?? "");
  const [draft, setDraft] = useState("");
  const [customers, setCustomers] = useState<QueueItem[]>();
  const [who, setWho] = useState<Officer>();
  const [queue, setQueue] = useState<string>("PROCESSING");
  const [selected, setSelected] = useState<string>();
  const [error, setError] = useState<string>();

  const signOut = () => {
    sessionStorage.removeItem(TOKEN);
    setToken("");
    setDraft("");
    setWho(undefined);
    setCustomers(undefined);
  };

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const [officer, list] = await Promise.all([me(token), listCustomers(token)]);
      setWho(officer);
      setCustomers(list.sort((a, b) => b.updated_at.localeCompare(a.updated_at)));
      setError(undefined);
    } catch (e) {
      setError(apiMessage((e as Error).message));
      if (/token/i.test((e as Error).message)) {
        sessionStorage.removeItem(TOKEN);
        setToken("");
        setWho(undefined);
        setCustomers(undefined);
      }
    }
  }, [token]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [load]);

  if (!customers) {
    return (
      <div className="page page--review">
        <header className="pagehead">
          <h1>Revisión de cumplimiento</h1>
          <p>
            Aquí los oficiales del verificador revisan cada expediente y deciden. Cuando dos lo aprueban, la constancia
            queda en Stellar.
          </p>
        </header>
        <form
          className="panel signin"
          onSubmit={(e) => {
            e.preventDefault();
            sessionStorage.setItem(TOKEN, draft);
            setToken(draft);
          }}
        >
          <label htmlFor="officer">Token del oficial</label>
          <input
            id="officer"
            type="password"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            autoComplete="off"
          />
          <p className="field__hint">
            Cada expediente necesita la aprobación de dos oficiales distintos. En la demo son Ana Gómez, con{" "}
            <span className="hash">demo-oficial</span>, y Luis Pérez, con <span className="hash">demo-oficial-2</span>.
          </p>
          {error && <p className="notice notice--bad">{error}</p>}
          <button className="btn btn--primary" disabled={!draft}>
            Entrar a la revisión
          </button>
        </form>
      </div>
    );
  }

  const shown = customers.filter((c) => c.status === queue);
  const current = customers.find((c) => c.id === selected) ?? shown[0];

  return (
    <div className="page page--review">
      <header className="pagehead">
        <h1>Revisión de cumplimiento</h1>
        <p>
          {who?.approvals_required === 1
            ? "Revisa cada expediente y decide. Al aprobar, el verificador firma la constancia en Stellar."
            : "Revisa cada expediente y decide. Cuando dos oficiales distintos lo aprueban, el verificador firma la constancia en Stellar."}
        </p>
        {who && (
          <p className="whoami">
            Revisas como <strong>{who.name}</strong>.{" "}
            <button type="button" className="link" onClick={signOut}>
              Entrar como otro oficial
            </button>
          </p>
        )}
        {who && who.sanctions_lists.length > 0 && (
          <p className="whoami muted">
            Cada expediente se cruza con{" "}
            {who.sanctions_lists
              .map((s) => `${LIST_NAMES[s.list] ?? s.list}, publicada el ${dayEs(s.published)}`)
              .join(", y con ")}
            .
          </p>
        )}
      </header>
      {error && <p className="notice notice--bad">{error}</p>}
      <div className="desk">
        <nav className="queue" aria-label="Expedientes">
          <div className="queue__tabs" role="tablist">
            {QUEUES.map(([s, label]) => {
              const n = customers.filter((c) => c.status === s).length;
              return (
                <button
                  key={s}
                  role="tab"
                  aria-selected={queue === s}
                  className={queue === s ? "is-on" : ""}
                  onClick={() => {
                    setQueue(s);
                    setSelected(undefined);
                  }}
                >
                  {label} <span className="count">{n}</span>
                </button>
              );
            })}
          </div>
          {shown.length === 0 ? (
            <p className="queue__empty">
              {queue === "PROCESSING"
                ? "No hay expedientes por revisar. Cuando alguien se verifique en Donar, aparecerá aquí."
                : "Nada en esta lista todavía."}
            </p>
          ) : (
            <ul className="queue__list">
              {shown.map((c) => (
                <li key={c.id}>
                  <button className={current?.id === c.id ? "is-on" : ""} onClick={() => setSelected(c.id)}>
                    <span className="queue__name">{c.name}</span>
                    <span className="queue__meta">
                      {TYPE_NAMES[c.type] ?? c.type}
                      {c.alerts > 0 && <span className="flag">Alerta</span>}
                      {c.risk !== "low" && <span className={`risk risk--${c.risk}`}>Riesgo {RISK_LEVELS[c.risk]}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </nav>
        {current ? (
          <Dossier
            key={current.id}
            id={current.id}
            stamp={`${current.status}${current.updated_at}${current.approvals.length}`}
            token={token}
            officer={who?.name}
            checks={who?.background_checks ?? null}
            required={who?.approvals_required ?? 1}
            onChange={async (status) => {
              // Follow the file to its new list, so the officer sees what happened on chain.
              setQueue(status);
              setSelected(current.id);
              await load();
            }}
          />
        ) : (
          <div className="dossier dossier--empty" />
        )}
      </div>
    </div>
  );
}

const LIST_NAMES: Record<string, string> = {
  "OFAC SDN": "la Lista Clinton (OFAC SDN)",
  UN: "la Lista Consolidada del Consejo de Seguridad de la ONU",
};

const BY: Record<string, string> = { cédula: "por número de cédula", NIT: "por NIT", name: "por nombre" };

/** "Sanctions match: OFAC SDN 8158 «X» (SDNTK), by cédula" in the officer's words. */
function warningEs(w: string): string {
  const m = /^Sanctions match: (OFAC SDN|UN) (\S+) «(.+)»(?: \((.+)\))?, by (.+)$/.exec(w);
  if (m) {
    const [, list, ref, name, program, by] = m;
    const where = list === "UN" ? `Lista de la ONU, referencia ${ref}` : `Lista Clinton (OFAC SDN), registro ${ref}`;
    return `${where}: ${name}${program ? `, programa ${program}` : ""}. Coincide ${BY[by!] ?? by}.`;
  }
  return w.startsWith("Watchlist match: ") ? `Lista interna del verificador: ${w.slice(17)}.` : w;
}

function dayEs(iso: string): string {
  return new Date(`${iso}T12:00:00`).toLocaleDateString("es-CO", { day: "numeric", month: "long", year: "numeric" });
}

function displayName(c: OfficerCustomer): string {
  const f = c.fields;
  return f["organization.name"] ?? ([f.first_name, f.last_name].filter(Boolean).join(" ") || shortAddr(c.account));
}

/** "5 dic 2026, 1:05 a. m." as a sentence: always ends with exactly one period. */
function when(iso: string): string {
  const s = new Date(iso).toLocaleString("es-CO", {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return s.endsWith(".") ? s : `${s}.`;
}

function display(k: string, v: string): string {
  if (k === "id_type") return ID_TYPES[v] ?? v;
  if (CHOICES[k]) return CHOICES[k]![v] ?? v;
  if (k.endsWith("country_code")) return COUNTRIES[v] ?? v;
  if (k === "birth_date")
    return new Date(`${v}T12:00:00`).toLocaleDateString("es-CO", {
      dateStyle: "long",
    });
  return v;
}

/** Opens the file (the server logs it) whenever it changes, not on every poll of the queue. */
function Dossier(props: {
  id: string;
  stamp: string;
  token: string;
  officer?: string;
  checks: Officer["background_checks"];
  required: number;
  onChange: (status: string) => Promise<void>;
}) {
  const { id, stamp, token } = props;
  const [c, setC] = useState<OfficerCustomer>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let stop = false;
    openCustomer(token, id)
      .then((x) => !stop && setC(x))
      .catch((e: Error) => !stop && setError(apiMessage(e.message)));
    return () => {
      stop = true;
    };
  }, [token, id, stamp]);
  if (error) return <p className="notice notice--bad">{error}</p>;
  if (!c) return <div className="dossier dossier--empty" />;
  return <DossierBody {...props} c={c} />;
}

function DossierBody({
  c,
  token,
  officer,
  checks,
  required,
  onChange,
}: {
  c: OfficerCustomer;
  token: string;
  officer?: string;
  checks: Officer["background_checks"];
  required: number;
  onChange: (status: string) => Promise<void>;
}) {
  const [busy, setBusy] = useState<string>();
  const [message, setMessage] = useState("");
  const [reason, setReason] = useState("fraud");
  const [error, setError] = useState<string>();
  const [rejecting, setRejecting] = useState(false);
  const [checksRun, setChecksRun] = useState(0);

  async function act(label: string, fn: () => Promise<{ status?: string }>) {
    setBusy(label);
    setError(undefined);
    try {
      const res = await fn();
      await onChange(res.status ?? c.status);
    } catch (e) {
      setError(apiMessage((e as Error).message));
    } finally {
      setBusy(undefined);
    }
  }

  const active = c.attestations.filter((a) => !a.revoked);
  const approvals = c.approvals ?? [];
  const approvedByMe = approvals.some((a) => a.officer === officer);
  const last = approvals.length + 1 >= required;

  return (
    <article className="dossier" aria-label={`Expediente de ${displayName(c)}`}>
      <header className="dossier__head">
        <h2>{displayName(c)}</h2>
        <p className="muted">
          {TYPE_NAMES[c.type] ?? c.type}. Cuenta <span className="hash">{shortAddr(c.account)}</span>. Recibido el{" "}
          {when(c.created_at)}
        </p>
      </header>

      {c.warnings.length > 0 && (
        <div className="alert" role="alert">
          <strong>Coincidencia en lista restrictiva</strong>
          <ul>
            {c.warnings.map((w) => (
              <li key={w}>{warningEs(w)}</li>
            ))}
          </ul>
          <p>Verifica que no sea la misma persona antes de aprobar.</p>
        </div>
      )}

      <RiskBox c={c} />

      <dl className="dossier__fields">
        {Object.entries(c.fields)
          .filter(([k]) => k !== "beneficial_owners" && k !== "data_consent")
          .map(([k, v]) => (
            <div key={k}>
              <dt>{FIELD_LABELS[k] ?? k}</dt>
              <dd className={k === "stellar_treasury" ? "hash" : undefined}>{display(k, v)}</dd>
            </div>
          ))}
      </dl>

      {c.fields.beneficial_owners && <Owners text={c.fields.beneficial_owners} />}

      <p className="muted consent">
        {c.consent
          ? `Autorizó el tratamiento de datos (Ley 1581 de 2012, versión ${c.consent.version}) el ${when(c.consent.at)}`
          : "Sin autorización de tratamiento de datos registrada."}
      </p>

      {checks && <Background c={c} token={token} checks={checks} onChecked={() => setChecksRun((n) => n + 1)} />}

      <ManualChecks c={c} />

      {Object.keys(c.files).length > 0 && (
        <div className="dossier__files">
          {Object.entries(c.files).map(([k, f]) => (
            <FilePreview key={k} token={token} id={c.id} field={k} mimetype={f.mimetype} />
          ))}
        </div>
      )}

      {required > 1 && (c.status === "PROCESSING" || approvals.length > 0) && (
        <div className="approvals">
          <p>
            <strong>
              Aprobaciones: {Math.min(approvals.length, required)} de {required}
            </strong>
            {approvals.length > 0 && `. ${approvals.map((a) => `${a.officer}, ${when(a.at)}`).join(" ")}`}
          </p>
          {c.status === "PROCESSING" && approvedByMe && (
            <p className="muted">
              Ya aprobaste este expediente. Falta la aprobación de otro oficial; para darla en la demo, usa «Entrar como
              otro oficial» arriba.
            </p>
          )}
        </div>
      )}

      {c.attestations.length > 0 && (
        <ul className="ledger">
          {c.attestations.map((a) => (
            <li key={`${a.subject}${a.kind}`}>
              {a.revoked ? "Revocada" : "Registrada"} en Stellar: {a.kind === "Kyb" ? "KYB" : "KYC"} de{" "}
              <span className="hash">{shortAddr(a.subject)}</span>
              {a.subject.startsWith("C") ? " (la tesorería)" : ""}, vigente hasta {dateEs(a.expiresAt)}.{" "}
              {a.txHash && (
                <a href={txUrl(a.revoked?.txHash ?? a.txHash)} target="_blank" rel="noreferrer">
                  Ver transacción
                </a>
              )}
            </li>
          ))}
        </ul>
      )}

      {error && <p className="notice notice--bad">{error}</p>}

      {c.status === "PROCESSING" && !rejecting && (
        <div className="actions">
          {!approvedByMe && (
            <button
              className="btn btn--primary"
              disabled={!!busy}
              onClick={() => void act("accept", () => decide(token, c.id, "ACCEPTED"))}
            >
              {busy === "accept"
                ? last
                  ? "Firmando la constancia en Stellar…"
                  : "Aprobando…"
                : last
                  ? "Aprobar y registrar en Stellar"
                  : `Aprobar (1 de ${required})`}
            </button>
          )}
          <button className="btn btn--quiet" disabled={!!busy} onClick={() => setRejecting(true)}>
            Rechazar
          </button>
        </div>
      )}
      {c.status === "PROCESSING" && rejecting && (
        <form
          className="actions actions--stack"
          onSubmit={(e) => {
            e.preventDefault();
            void act("reject", () => decide(token, c.id, "REJECTED", message));
          }}
        >
          <label htmlFor="msg">Qué debe corregir (lo verá la persona)</label>
          <textarea id="msg" rows={3} value={message} onChange={(e) => setMessage(e.target.value)} />
          <div className="actions">
            <button className="btn btn--danger" disabled={!!busy || !message.trim()}>
              {busy === "reject" ? "Rechazando…" : "Rechazar expediente"}
            </button>
            <button type="button" className="btn btn--quiet" onClick={() => setRejecting(false)}>
              Volver
            </button>
          </div>
        </form>
      )}
      <Access token={token} id={c.id} stamp={`${c.status}${c.updated_at}${checksRun}`} />

      {c.status === "ACCEPTED" && active.length > 0 && (
        <form
          className="actions actions--stack"
          onSubmit={(e) => {
            e.preventDefault();
            void act("revoke", async () => ({
              ...(await revoke(token, c.id, reason)),
              status: "REJECTED",
            }));
          }}
        >
          <label htmlFor="reason">Revocar la constancia</label>
          <select id="reason" value={reason} onChange={(e) => setReason(e.target.value)}>
            {Object.entries(REASONS).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
          <div className="actions">
            <button className="btn btn--danger" disabled={!!busy}>
              {busy === "revoke" ? "Revocando en Stellar…" : "Revocar en Stellar"}
            </button>
          </div>
        </form>
      )}
    </article>
  );
}

const RISK_TEXT: Record<string, string> = {
  low: "Debida diligencia simplificada.",
  medium: "Revisa con atención el origen de los fondos.",
  high: "Solo se aprueba con verificación reforzada (documentos). Conviene revisar también las fuentes oficiales.",
};

function RiskBox({ c }: { c: OfficerCustomer }) {
  return (
    <div className={`riskbox risk--${c.risk.level}`}>
      <p>
        <strong>Riesgo {RISK_LEVELS[c.risk.level]}</strong>
        {c.risk.reasons.length > 0 && `: ${c.risk.reasons.map(riskReason).join(", ")}`}.
      </p>
      <p className="muted">{RISK_TEXT[c.risk.level]}</p>
    </div>
  );
}

function Owners({ text }: { text: string }) {
  const rows = text
    .split(/[\n;]/)
    .map((l) => l.split(",").map((p) => p.trim()))
    .filter((p) => p.length === 3);
  return (
    <table className="owners">
      <caption>Beneficiarios finales (también cruzados con las listas)</caption>
      <thead>
        <tr>
          <th scope="col">Nombre</th>
          <th scope="col">Documento</th>
          <th scope="col">Participación</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([name, id, pct]) => (
          <tr key={`${name}${id}`}>
            <td>{name}</td>
            <td>{id}</td>
            <td>{pct?.replace("%", "")} %</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Official sources with no API: the officer consults them by hand, with the
 * person's authorization. We do not automate them (several have CAPTCHAs or
 * terms that forbid automated queries). Police judicial records are left out
 * on purpose: their terms limit the query to the data subject.
 */
const MANUAL_SOURCES = [
  {
    name: "Procuraduría, antecedentes disciplinarios (incluye inhabilidades penales y fiscales)",
    url: "https://apps.procuraduria.gov.co/webcert/inicio.aspx?tpo=1",
  },
  {
    name: "Policía, Registro Nacional de Medidas Correctivas",
    url: "https://srvcnpc.policia.gov.co/PSC/frm_cnp_consulta.aspx",
  },
  {
    name: "Función Pública, listado de personas expuestas políticamente",
    url: "https://www.funcionpublica.gov.co/fdci/consultaCiudadana/consultaPEP",
  },
  {
    name: "Rama Judicial, procesos por nombre o razón social",
    url: "https://consultaprocesos.ramajudicial.gov.co/Procesos/NombreRazonSocial",
  },
];

function ManualChecks({ c }: { c: OfficerCustomer }) {
  const colombian = c.fields.id_type === "cedula_ciudadania" || c.fields["organization.address_country_code"] === "COL";
  if (!colombian || c.status !== "PROCESSING") return null;
  const doc = c.fields.id_number ?? c.fields["organization.registration_number"];
  return (
    <details className="manual" open={c.risk.level === "high"}>
      <summary>Consultar fuentes oficiales colombianas a mano</summary>
      <p className="muted">
        No tienen API pública: ábrelas con el documento {doc ? <strong>{doc}</strong> : null}. La persona lo autorizó al
        enviar su expediente.
      </p>
      <ul>
        {MANUAL_SOURCES.map((s) => (
          <li key={s.url}>
            <a href={s.url} target="_blank" rel="noreferrer">
              {s.name}
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}

const SOURCES: Record<string, string> = {
  policia: "Policía Nacional, antecedentes judiciales",
  procuraduria: "Procuraduría, antecedentes disciplinarios",
};

const OUTCOME: Record<string, string> = {
  clear: "Sin antecedentes",
  records: "Registra antecedentes",
  unavailable: "Sin respuesta",
};

/** Judicial and disciplinary records through the server's provider; the officer decides, the check informs. */
function Background({
  c,
  token,
  checks,
  onChecked,
}: {
  c: OfficerCustomer;
  token: string;
  checks: NonNullable<Officer["background_checks"]>;
  onChecked: () => void;
}) {
  const [check, setCheck] = useState<BackgroundCheck | undefined>(c.background);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const checkable = ["cedula_ciudadania", "cedula_extranjeria", "passport"].includes(c.fields.id_type ?? "");
  if (!checkable) return null;
  const stale = check && check.document.number !== c.fields.id_number;

  async function run() {
    setBusy(true);
    setError(undefined);
    try {
      setCheck(await backgroundCheck(token, c.id));
      onChecked();
    } catch (e) {
      setError(apiMessage((e as Error).message));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="background">
      <h3>Antecedentes {checks.simulated && <span className="simulated">Simulado</span>}</h3>
      <p className="muted">
        {checks.simulated
          ? "Este servidor no tiene proveedor configurado: los resultados son de demostración. Con un token de Verifik, la consulta es real."
          : "Consulta real a través de Verifik, con la autorización que la persona dio al enviar su expediente. Cada consulta tiene costo y queda en el registro de accesos."}
      </p>
      {check && !stale && (
        <>
          <ul className="background__results">
            {check.results.map((r) => (
              <li key={r.source} className={`outcome outcome--${r.status}`}>
                <strong>{SOURCES[r.source] ?? r.source}:</strong> {OUTCOME[r.status]}.{" "}
                <span className="muted">{r.summary}</span>
              </li>
            ))}
          </ul>
          <p className="muted">
            Consultado por {check.by} el {when(check.at)}
          </p>
        </>
      )}
      {error && <p className="notice notice--bad">{error}</p>}
      {c.status === "PROCESSING" && (
        <button type="button" className="btn btn--quiet" disabled={busy || !c.consent} onClick={() => void run()}>
          {busy
            ? "Consultando…"
            : check && !stale
              ? "Consultar de nuevo"
              : `Consultar antecedentes de ${c.fields.id_number}`}
        </button>
      )}
    </section>
  );
}

const ACTIONS: Record<AccessEntry["action"], string> = {
  view: "abrió el expediente",
  view_file: "vio un documento",
  view_evidence: "descargó la evidencia",
  approve: "aprobó",
  reject: "rechazó",
  revoke: "revocó la constancia",
  background_check: "consultó antecedentes",
  erased_by_customer: "la persona borró sus datos",
};

function Access({ token, id, stamp }: { token: string; id: string; stamp: string }) {
  const [log, setLog] = useState<{ entries: AccessEntry[]; chain_intact: boolean }>();
  useEffect(() => {
    void accessLog(token, id)
      .then(setLog)
      .catch(() => undefined);
  }, [token, id, stamp]);
  if (!log) return null;
  return (
    <details className="access">
      <summary>
        Quién ha visto este expediente ({log.entries.length}){" "}
        {log.chain_intact ? "" : <span className="flag">El registro fue alterado</span>}
      </summary>
      <p className="muted">
        Cada apertura y cada decisión queda en un registro encadenado con hashes: si alguien borra o cambia una línea,
        se nota.
      </p>
      <ol>
        {log.entries.map((e) => (
          <li key={e.hash}>
            {e.by === "customer" ? "La persona" : e.by} {ACTIONS[e.action] ?? e.action}
            {e.action === "view_file" && e.detail ? `: ${FIELD_LABELS[e.detail] ?? e.detail}` : ""}{" "}
            <span className="muted">
              ({new Date(e.at).toLocaleString("es-CO", { dateStyle: "medium", timeStyle: "short" })})
            </span>
          </li>
        ))}
      </ol>
    </details>
  );
}

function FilePreview({ token, id, field, mimetype }: { token: string; id: string; field: string; mimetype: string }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let u: string | undefined;
    fileUrl(token, id, field)
      .then((x) => setUrl((u = x)))
      .catch(() => undefined);
    return () => {
      if (u) URL.revokeObjectURL(u);
    };
  }, [token, id, field]);
  return (
    <figure className="file">
      {url && mimetype.startsWith("image/") ? (
        <img src={url} alt={FIELD_LABELS[field] ?? field} />
      ) : (
        <a href={url} target="_blank" rel="noreferrer">
          Abrir PDF
        </a>
      )}
      <figcaption>{FIELD_LABELS[field] ?? field}</figcaption>
    </figure>
  );
}
