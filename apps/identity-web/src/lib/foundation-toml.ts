/** A foundation's own stellar.toml: the treasury and NIT it publishes on its domain. */

/** A public host name, as typed: fundacion.org, www.fundacion.org. */
export const isDomain = (s: string) => /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(s);

export interface Published {
  domain: string;
  treasury?: string;
  nit?: string;
  name?: string;
  /**
   * Whether an admin of the treasury points back to this domain on chain
   * (home_domain): copying the toml to another domain does not copy that.
   */
  confirmed?: boolean;
}

/** A top-level (or `[DOCUMENTATION]`) string value of a stellar.toml. */
export function value(toml: string, key: string, section?: string): string | undefined {
  const parts = toml.split(/^\s*\[([A-Z_]+)\]\s*$/m);
  const body = section ? parts[parts.indexOf(section) + 1] : parts[0];
  if (section && !parts.includes(section)) return undefined;
  for (const line of (body ?? "").split("\n")) {
    const m = /^\s*([A-Z_]+)\s*=\s*"([^"]*)"/.exec(line);
    if (m?.[1] === key) return m[2];
  }
  return undefined;
}

export async function readFoundationToml(domain: string): Promise<Published> {
  const res = await fetch(`https://${domain}/.well-known/stellar.toml`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const toml = await res.text();
  return {
    domain,
    treasury: value(toml, "TREASURY"),
    nit: value(toml, "NIT"),
    name: value(toml, "ORG_NAME", "DOCUMENTATION"),
  };
}
