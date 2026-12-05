/**
 * Background checks by Colombian id number: judicial records (Policía
 * Nacional) and disciplinary records (Procuraduría, which also lists criminal
 * and fiscal disqualifications).
 *
 * Neither authority offers a public API, and the Policía's site forbids
 * querying anyone but oneself, so this server never queries them directly: it
 * goes through a provider that does it under contract (Verifik), or through a
 * simulated provider for demos, whose results say so. A check needs the
 * customer's data processing authorization, and only an officer can run it.
 */

export type CheckSource = "policia" | "procuraduria";

export interface CheckResult {
  source: CheckSource;
  /** `records`: the source lists something; `clear`: nothing; `unavailable`: no answer. */
  status: "clear" | "records" | "unavailable";
  /** The source's own words, e.g. "NO TIENE ASUNTOS PENDIENTES CON LAS AUTORIDADES JUDICIALES". */
  summary: string;
}

export interface BackgroundCheck {
  at: string;
  by: string;
  provider: string;
  /** True when the results are made up (demo provider). */
  simulated: boolean;
  document: { type: string; number: string };
  results: CheckResult[];
}

export interface BackgroundProvider {
  readonly name: string;
  readonly simulated: boolean;
  check(docType: VerifikDocType, docNumber: string): Promise<CheckResult[]>;
}

export type VerifikDocType = "CC" | "CE" | "PA";

/** SEP-9 `id_type` to the document types the sources know; undefined when they cannot be checked. */
export function docTypeOf(idType: string | undefined): VerifikDocType | undefined {
  return ({ cedula_ciudadania: "CC", cedula_extranjeria: "CE", passport: "PA" } as const)[idType ?? ""];
}

/** The id number the simulated provider reports records for, so a demo can show both outcomes. */
export const DEMO_RECORDS_ID = "1000000001";

export class DemoProvider implements BackgroundProvider {
  readonly name = "demo";
  readonly simulated = true;

  async check(_type: VerifikDocType, number: string): Promise<CheckResult[]> {
    const records = number === DEMO_RECORDS_ID;
    return [
      {
        source: "policia",
        status: records ? "records" : "clear",
        summary: records
          ? "REGISTRA ASUNTOS PENDIENTES CON LAS AUTORIDADES JUDICIALES (simulado)"
          : "NO TIENE ASUNTOS PENDIENTES CON LAS AUTORIDADES JUDICIALES (simulado)",
      },
      {
        source: "procuraduria",
        status: records ? "records" : "clear",
        summary: records
          ? "Registra una sanción disciplinaria (simulado)"
          : "No registra sanciones ni inhabilidades (simulado)",
      },
    ];
  }
}

type Fetch = typeof fetch;

/**
 * https://docs.verifik.co: `GET /v2/co/policia/consultar` and
 * `GET /v2/co/procuraduria/antecedentes`, with `documentType` and
 * `documentNumber`, authenticated with the account's token.
 */
export class VerifikProvider implements BackgroundProvider {
  readonly name = "verifik";
  readonly simulated = false;

  constructor(
    private readonly token: string,
    private readonly fetchImpl: Fetch = fetch,
    private readonly base = "https://api.verifik.co",
  ) {}

  async check(type: VerifikDocType, number: string): Promise<CheckResult[]> {
    return Promise.all([this.policia(type, number), this.procuraduria(type, number)]);
  }

  private async get(path: string, type: string, number: string): Promise<Record<string, unknown> | string> {
    const url = `${this.base}${path}?${new URLSearchParams({ documentType: type, documentNumber: number })}`;
    try {
      const res = await this.fetchImpl(url, {
        headers: { Accept: "application/json", Authorization: `Bearer ${this.token}` },
        signal: AbortSignal.timeout(30_000),
      });
      const body = (await res.json().catch(() => ({}))) as {
        data?: Record<string, unknown>;
        code?: string;
        message?: string;
      };
      if (!res.ok || !body.data) return `The provider answered ${res.status}${body.code ? ` ${body.code}` : ""}`;
      return body.data;
    } catch (e) {
      return `The provider did not answer: ${(e as Error).message}`;
    }
  }

  private async policia(type: VerifikDocType, number: string): Promise<CheckResult> {
    const data = await this.get("/v2/co/policia/consultar", type, number);
    if (typeof data === "string") return { source: "policia", status: "unavailable", summary: data };
    // The text, without the constitutional note that follows it.
    const details = String(data.details ?? "")
      .split(/\s+(?:DE ACUERDO|De acuerdo)/)[0]!
      .trim();
    const clear = /NO TIENE ASUNTOS PENDIENTES/i.test(details);
    const records = /REGISTRA/i.test(details) && !clear;
    return {
      source: "policia",
      status: clear ? "clear" : records ? "records" : "unavailable",
      summary: details || "Empty answer",
    };
  }

  private async procuraduria(type: VerifikDocType, number: string): Promise<CheckResult> {
    // The Procuraduría knows CC and CE, not passports.
    if (type === "PA") return { source: "procuraduria", status: "unavailable", summary: "Not available for passports" };
    const data = await this.get("/v2/co/procuraduria/antecedentes", type, number);
    if (typeof data === "string") return { source: "procuraduria", status: "unavailable", summary: data };
    if (typeof data.hasRecord !== "boolean")
      return { source: "procuraduria", status: "unavailable", summary: "Unexpected answer" };
    const found = Array.isArray(data.antecedentes) ? data.antecedentes.length : 0;
    return {
      source: "procuraduria",
      status: data.hasRecord ? "records" : "clear",
      summary: data.hasRecord
        ? `Registra antecedentes (${found} ${found === 1 ? "registro" : "registros"})`
        : "No registra sanciones ni inhabilidades",
    };
  }
}

/** `VERIFIK_TOKEN` set: the real provider; `BACKGROUND_CHECKS=off`: none; otherwise the simulated one. */
export function backgroundProvider(env: NodeJS.ProcessEnv): BackgroundProvider | undefined {
  if (env.BACKGROUND_CHECKS === "off") return undefined;
  if (env.VERIFIK_TOKEN) return new VerifikProvider(env.VERIFIK_TOKEN);
  return new DemoProvider();
}
