import { EncryptJWT, jwtDecrypt, SignJWT, jwtVerify, type JWTPayload } from "jose";

/**
 * Cookie sealing with keys derived from SESSION_SECRET.
 *  - sign/verify: the employee session (HS256 JWT) — integrity only, holds no secrets.
 *  - seal/unseal: encrypted payloads (A256GCM JWE) for OAuth state and ScaleSKUs tokens.
 * Works in both the Node and Edge runtimes (Web Crypto only).
 */

function rawSecret(): Uint8Array {
  const s = process.env.SESSION_SECRET ?? "";
  if (s.length < 32) throw new Error("SESSION_SECRET must be set to at least 32 random characters.");
  return new TextEncoder().encode(s);
}

async function derive(label: string): Promise<Uint8Array> {
  const data = new Uint8Array([...rawSecret(), ...new TextEncoder().encode(`|${label}`)]);
  return new Uint8Array(await crypto.subtle.digest("SHA-256", data));
}

export async function signToken(payload: JWTPayload, maxAgeSec: number): Promise<string> {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + maxAgeSec)
    .sign(await derive("session-sign"));
}

export async function verifyToken<T extends JWTPayload>(token: string | undefined): Promise<T | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, await derive("session-sign"), { algorithms: ["HS256"] });
    return payload as T;
  } catch {
    return null;
  }
}

export async function seal(payload: JWTPayload, maxAgeSec: number, purpose: string): Promise<string> {
  return new EncryptJWT({ ...payload, pur: purpose })
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + maxAgeSec)
    .encrypt(await derive("seal"));
}

export async function unseal<T extends JWTPayload>(token: string | undefined, purpose: string): Promise<T | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtDecrypt(token, await derive("seal"));
    if (payload.pur !== purpose) return null;
    return payload as T;
  } catch {
    return null;
  }
}
