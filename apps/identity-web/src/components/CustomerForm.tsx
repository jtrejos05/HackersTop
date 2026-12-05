import { useMemo, useState } from "react";

import { getCustomer, putCustomer, type CustomerView, type FieldSpec } from "../lib/api";
import { checkNit, nitCheckDigit } from "../lib/nit";
import { apiMessage, CHOICES, COUNTRIES, FIELD_HINTS, FIELD_LABELS, fieldError, ID_TYPES } from "../lib/text";

/** The data processing authorization this form shows; the verifier records its version and date. */
export const CONSENT_VERSION = "ley1581-2026-12";

const ORDER = Object.keys(FIELD_LABELS);
/** Shown, and required, only when the answer above calls for them. */
const CONDITIONAL = ["funds_origin_detail", "pep_role"];

function example(type: string): Record<string, string> {
  const n = (digits: number) => String(Math.floor(10 ** (digits - 1) + Math.random() * 9 * 10 ** (digits - 1)));
  if (type.startsWith("organization")) {
    const base = `9${n(8)}`;
    return {
      "organization.name": "Fundación Amigos del Comedor",
      "organization.registration_number": `${base}-${nitCheckDigit(base)}`,
      "organization.address_country_code": "COL",
      "organization.registered_address": "Calle 45 # 13-20, Bogotá",
      "organization.email": "contacto@amigosdelcomedor.org",
      "organization.website": "https://amigosdelcomedor.org",
      "organization.director_name": "Lucía Martínez",
      "organization.shareholder_name": "Lucía Martínez, Andrés Rojas",
      beneficial_owners: `Lucía Martínez, ${n(8)}, 60\nAndrés Rojas, ${n(8)}, 40`,
      funds_origin: "donations",
      pep: "no",
    };
  }
  return {
    first_name: "Ana María",
    last_name: "Gómez Restrepo",
    email_address: "ana.gomez@example.org",
    birth_date: "1990-05-01",
    address_country_code: "COL",
    id_type: "cedula_ciudadania",
    id_number: n(10),
    id_country_code: "COL",
    funds_origin: "salary",
    pep: "no",
  };
}

export function CustomerForm({
  token,
  type,
  view,
  onType,
  onSubmitted,
}: {
  token: string;
  type: string;
  view?: CustomerView;
  onType: (type: string) => void;
  onSubmitted: (view: CustomerView) => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<Record<string, File>>({});
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [submitted, setSubmitted] = useState(false);
  const [enhancedNeeded, setEnhancedNeeded] = useState(false);

  const isOrg = type.startsWith("organization");
  const enhanced = type.endsWith("-enhanced");
  const base = isOrg ? "organization" : "donor";

  const spec = useMemo(() => {
    const all: Record<string, FieldSpec & { provided?: boolean }> = {};
    for (const [k, f] of Object.entries(view?.fields ?? {})) all[k] = f;
    for (const [k, f] of Object.entries(view?.provided_fields ?? {})) all[k] = { ...f, provided: true };
    // Details are asked only when the answer above calls for them.
    const shown = (k: string) =>
      (k !== "funds_origin_detail" || (values.funds_origin ?? "") === "other" || !!all[k]?.provided) &&
      (k !== "pep_role" || (values.pep ?? "") === "yes" || !!all[k]?.provided);
    return ORDER.filter((k) => all[k] && shown(k)).map((k) => [k, all[k]!] as const);
  }, [view, values.funds_origin, values.pep]);

  function set(k: string, v: string) {
    setValues((s) => ({ ...s, [k]: v }));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const fields = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim() !== ""));
      await putCustomer(token, type, { ...fields, data_consent: CONSENT_VERSION }, files);
      const v = await getCustomer(token, type);
      setSubmitted(true);
      if (v.status === "NEEDS_INFO" && /enhanced verification/.test(v.message ?? "") && !enhanced) {
        // Enhanced due diligence: same data, plus documents, under the enhanced type.
        setEnhancedNeeded(true);
        setSubmitted(false);
        onType(`${base}-enhanced`);
        return;
      }
      onSubmitted(v);
      if (v.status === "NEEDS_INFO") {
        setError("Revisa los campos marcados y vuelve a enviar.");
      }
    } catch (err) {
      setError(apiMessage((err as Error).message));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel form" onSubmit={submit} noValidate>
      <div className="form__head">
        <h2>Tus datos</h2>
        <button type="button" className="link" onClick={() => setValues(example(type))}>
          Llenar con datos de ejemplo
        </button>
      </div>

      <fieldset className="segmented">
        <legend>¿Quién dona?</legend>
        {(
          [
            ["donor", "Una persona", "KYC"],
            ["organization", "Una fundación o empresa", "KYB"],
          ] as const
        ).map(([t, label, std]) => (
          <label key={t} className={base === t ? "is-on" : ""}>
            <input
              type="radio"
              name="who"
              checked={base === t}
              onChange={() => {
                setValues({});
                setFiles({});
                onType(enhanced ? `${t}-enhanced` : t);
              }}
            />
            {label} <small>{std}</small>
          </label>
        ))}
      </fieldset>

      <fieldset className="segmented segmented--small">
        <legend>Nivel de verificación</legend>
        {(
          [
            [false, "Básica", "con tus datos"],
            [true, "Reforzada", "con documentos"],
          ] as const
        ).map(([enh, label, note]) => (
          <label key={label} className={enhanced === enh ? "is-on" : ""}>
            <input
              type="radio"
              name="level"
              checked={enhanced === enh}
              onChange={() => {
                setFiles({});
                onType(enh ? `${base}-enhanced` : base);
              }}
            />
            {label} <small>{note}</small>
          </label>
        ))}
      </fieldset>

      {enhancedNeeded && enhanced && (
        <p className="notice" role="status">
          Por tu perfil, la verificación tiene que ser reforzada: tus datos siguen aquí, solo falta subir tu documento
          de identidad y enviar de nuevo.
        </p>
      )}

      <div className="fields">
        {spec.map(([k, f]) => {
          const raw = f.error && submitted ? fieldError(f.error) : undefined;
          const missing = submitted && !f.provided && !f.optional && !values[k] && !files[k];
          const message = raw ?? (missing ? "Falta este dato." : undefined);
          return (
            <Field
              key={k}
              name={k}
              spec={f}
              value={values[k] ?? ""}
              file={files[k]}
              onChange={(v) => set(k, v)}
              onFile={(file) => setFiles((s) => ({ ...s, [k]: file }))}
              message={message}
              provided={!!f.provided && !values[k] && !files[k]}
            />
          );
        })}
      </div>

      <label className="consent">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
        <span>
          Autorizo al verificador a tratar estos datos para verificar mi identidad y cruzarlos con listas restrictivas
          (OFAC y ONU), conforme a la Ley 1581 de 2012. Declaro que la información y el origen de los fondos son
          ciertos. En Stellar solo quedará una constancia con huellas digitales, nunca mis datos. (Autorización{" "}
          {CONSENT_VERSION})
        </span>
      </label>

      {error && (
        <p className="notice notice--bad" role="alert">
          {error}
        </p>
      )}
      <button className="btn btn--primary" disabled={busy || !consent}>
        {busy ? "Enviando…" : "Enviar para verificación"}
      </button>
    </form>
  );
}

function Field({
  name,
  spec,
  value,
  file,
  onChange,
  onFile,
  message,
  provided,
}: {
  name: string;
  spec: FieldSpec;
  value: string;
  file?: File;
  onChange: (v: string) => void;
  onFile: (f: File) => void;
  message?: string;
  provided: boolean;
}) {
  const id = `f-${name}`;
  const label = FIELD_LABELS[name] ?? name;
  const hint = FIELD_HINTS[name];
  const describedBy = [hint && `${id}-hint`, message && `${id}-msg`].filter(Boolean).join(" ") || undefined;
  const common = {
    id,
    "aria-invalid": message ? true : undefined,
    "aria-describedby": describedBy,
  };

  let input: React.ReactNode;
  if (spec.type === "binary") {
    input = (
      <label className={`drop ${file ? "has-file" : ""}`}>
        <input
          {...common}
          type="file"
          accept="image/*,application/pdf"
          onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])}
        />
        <span>{file ? `${file.name} (${Math.ceil(file.size / 1024)} KB)` : "Elegir una foto o un PDF"}</span>
      </label>
    );
  } else if (CHOICES[name]) {
    input = (
      <select {...common} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Elige una opción</option>
        {(spec.choices ?? Object.keys(CHOICES[name]!)).map((v) => (
          <option key={v} value={v}>
            {CHOICES[name]![v] ?? v}
          </option>
        ))}
      </select>
    );
  } else if (name === "beneficial_owners") {
    input = (
      <textarea
        {...common}
        rows={3}
        value={value}
        placeholder={"Lucía Martínez, 52123456, 60\nAndrés Rojas, 79123456, 40"}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  } else if (name === "id_type") {
    input = (
      <select {...common} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Elige uno</option>
        {Object.entries(ID_TYPES).map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    );
  } else if (name.endsWith("country_code")) {
    input = (
      <select {...common} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Elige un país</option>
        {Object.entries(COUNTRIES).map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    );
  } else {
    input = (
      <input
        {...common}
        type={spec.type === "date" ? "date" : name.includes("email") ? "email" : "text"}
        value={value}
        className={name === "stellar_treasury" ? "hash" : undefined}
        spellCheck={name === "stellar_treasury" ? false : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }

  const nit = name === "organization.registration_number" && value ? checkNit(value) : undefined;
  const wide = [
    "organization.registered_address",
    "stellar_treasury",
    "organization.shareholder_name",
    "organization.name",
    "beneficial_owners",
    "funds_origin_detail",
    "pep_role",
    "pep",
  ].includes(name);

  return (
    <div className={`field ${wide ? "field--wide" : ""} ${message ? "is-bad" : ""}`}>
      <label htmlFor={id} className="field__label">
        {label}
        {spec.optional && !CONDITIONAL.includes(name) && <span className="field__opt"> (opcional)</span>}
      </label>
      {input}
      {hint && (
        <p id={`${id}-hint`} className="field__hint">
          {hint}
        </p>
      )}
      {nit && (
        <p className={`field__hint ${nit.ok ? "is-ok" : "is-bad"}`}>
          {nit.ok
            ? "Dígito de verificación correcto."
            : nit.reason === "digit"
              ? `El dígito de verificación debería ser ${nit.expected}.`
              : "Escribe el número y el dígito, por ejemplo 900123456-8."}
        </p>
      )}
      {provided && !message && (
        <p className="field__hint">Ya lo enviaste. Escribe de nuevo solo si quieres cambiarlo.</p>
      )}
      {message && (
        <p id={`${id}-msg`} className="field__msg">
          {message}
        </p>
      )}
    </div>
  );
}
