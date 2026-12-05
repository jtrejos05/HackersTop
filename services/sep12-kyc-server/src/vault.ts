/**
 * Encryption at rest for customer files (Ley 1581 de 2012, GDPR art. 32).
 *
 * AES-256-GCM with a fresh 96-bit nonce per write. The associated data names
 * what is sealed ("customers", "file:<sha256>"), so a sealed blob cannot be
 * swapped for another one without the tag failing.
 *
 * Layout: "KYC1" | nonce (12) | tag (16) | ciphertext.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const MAGIC = Buffer.from("KYC1");
const NONCE = 12;
const TAG = 16;

export class Vault {
  constructor(private readonly key: Buffer) {
    if (key.length !== 32) throw new Error("The data key must be 32 bytes (64 hex characters)");
  }

  seal(plain: Buffer, aad: string): Buffer {
    const nonce = randomBytes(NONCE);
    const cipher = createCipheriv("aes-256-gcm", this.key, nonce);
    cipher.setAAD(Buffer.from(aad));
    const body = Buffer.concat([cipher.update(plain), cipher.final()]);
    return Buffer.concat([MAGIC, nonce, cipher.getAuthTag(), body]);
  }

  /** Throws if the blob was not sealed with this key and this `aad`, or was changed. */
  open(sealed: Buffer, aad: string): Buffer {
    if (sealed.length < MAGIC.length + NONCE + TAG || !sealed.subarray(0, MAGIC.length).equals(MAGIC)) {
      throw new Error(`Not an encrypted ${aad} blob`);
    }
    const nonce = sealed.subarray(MAGIC.length, MAGIC.length + NONCE);
    const tag = sealed.subarray(MAGIC.length + NONCE, MAGIC.length + NONCE + TAG);
    const decipher = createDecipheriv("aes-256-gcm", this.key, nonce);
    decipher.setAAD(Buffer.from(aad));
    decipher.setAuthTag(tag);
    try {
      return Buffer.concat([decipher.update(sealed.subarray(MAGIC.length + NONCE + TAG)), decipher.final()]);
    } catch {
      throw new Error(`Cannot decrypt ${aad}: wrong DATA_KEY or tampered data`);
    }
  }
}

export function parseDataKey(hex: string): Buffer {
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error("DATA_KEY must be 64 hex characters (32 bytes): openssl rand -hex 32");
  }
  return Buffer.from(hex, "hex");
}
