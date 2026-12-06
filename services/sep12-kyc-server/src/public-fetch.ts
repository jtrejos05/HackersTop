/**
 * Fetches a small text file from a public HTTPS host, for SEP-10's
 * `client_domain`: the domain comes from the client, so the server must not
 * be usable to reach its own network. Every address the name resolves to is
 * checked when connecting (not before), so DNS rebinding does not help, and
 * redirects are not followed.
 */
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { get } from "node:https";
import { BlockList, isIP } from "node:net";

const BLOCKED = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) {
  BLOCKED.addSubnet(net, prefix, "ipv4");
}
for (const [net, prefix] of [
  ["::", 127],
  ["64:ff9b::", 96],
  ["100::", 64],
  ["2001:db8::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  BLOCKED.addSubnet(net, prefix, "ipv6");
}

/** Whether `ip` is a public unicast address (not loopback, private, link-local, reserved…). */
export function isPublicAddress(ip: string): boolean {
  const family = isIP(ip);
  if (!family) return false;
  // IPv4-mapped IPv6 (::ffff:a.b.c.d) is judged by its IPv4 address. (A BlockList entry for
  // ::ffff:0:0/96 would also match every IPv4 address.)
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (mapped) return isPublicAddress(mapped);
  if (family === 6 && /^::ffff:/i.test(ip)) return false;
  return !BLOCKED.check(ip, family === 4 ? "ipv4" : "ipv6");
}

type Callback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/** `dns.lookup` that fails unless every address of the name is public. */
function publicLookup(hostname: string, options: { all?: boolean }, callback: Callback): void {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "");
    if (addresses.length === 0 || addresses.some((a) => !isPublicAddress(a.address))) {
      return callback(
        Object.assign(new Error(`${hostname} does not resolve to public addresses only`), { code: "ENOTPUBLIC" }),
        "",
      );
    }
    if (options.all) callback(null, addresses);
    else callback(null, addresses[0]!.address, addresses[0]!.family);
  });
}

/** GETs `url` (https only) and returns its body, up to `maxBytes`. */
export function fetchPublicText(url: string, { timeoutMs = 5000, maxBytes = 100_000 } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!url.startsWith("https://")) return reject(new Error("https only"));
    const req = get(
      url,
      {
        lookup: publicLookup as never,
        timeout: timeoutMs,
        headers: { "user-agent": "sep10-client-domain/1.0", accept: "text/plain, */*" },
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`HTTP ${res.statusCode}`));
        }
        let size = 0;
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) return req.destroy(new Error("response too large"));
          chunks.push(c);
        });
        res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
  });
}
