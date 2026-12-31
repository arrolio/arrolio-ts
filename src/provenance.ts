/**
 * Arrolio provenance manifest extraction and verification.
 *
 * Reads the deterministic C2PA-style `arrolio-provenance.json` manifest from
 * rendered PDF bytes, validates its `manifest_id`, and verifies the detached
 * signature with Node's X.509 implementation when running in Node.js.
 */
export const PROVENANCE_FILENAME = "arrolio-provenance.json";

export interface ProvenanceSignature {
  alg: string;
  certificate: string;
  signature: string;
}

export interface ProvenanceManifest {
  claim_generator?: string;
  issuer?: string;
  timestamp?: string;
  actions?: unknown[];
  assertions?: unknown[];
  ingredients?: Record<string, unknown>;
  claims?: Record<string, unknown>;
  asset_hash?: { alg?: string; hash?: string };
  manifest_id?: string;
  signature?: ProvenanceSignature;
  [key: string]: unknown;
}

export interface ProvenanceVerification {
  manifest: ProvenanceManifest;
  signed: boolean;
  signatureValid: boolean;
  manifestIdValid: boolean;
  issuer: string;
  timestamp: string;
  errors: string[];
  valid: boolean;
}

/** Raised when a PDF has no readable provenance manifest. */
export class ProvenanceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProvenanceError";
  }
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

/** Extracts `arrolio-provenance.json` from PDF bytes. */
export function extractManifest(pdf: Uint8Array | ArrayBuffer): ProvenanceManifest {
  const bytes = pdf instanceof Uint8Array ? pdf : new Uint8Array(pdf);
  const text = new TextDecoder("latin1").decode(bytes);
  const streamPattern = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamPattern.exec(text)) !== null) {
    const payload = match[1];
    if (!payload.includes('"claim_generator"')) continue;
    const start = payload.indexOf("{");
    const end = payload.lastIndexOf("}");
    if (start < 0 || end <= start) continue;
    try {
      const parsed = JSON.parse(payload.slice(start, end + 1)) as ProvenanceManifest;
      if (parsed && typeof parsed === "object" && "claim_generator" in parsed) {
        return parsed;
      }
    } catch {
      continue;
    }
  }
  if (text.includes(PROVENANCE_FILENAME)) {
    throw new ProvenanceError("malformed provenance manifest in PDF");
  }
  throw new ProvenanceError("no provenance manifest found in PDF");
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const input = new Uint8Array(bytes.byteLength);
  input.set(bytes);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", input);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

async function verifySignature(
  payload: Uint8Array,
  signature: ProvenanceSignature,
): Promise<boolean> {
  try {
    const nodeCrypto = (await import("node:crypto")) as unknown as {
      X509Certificate: new (pem: string) => {
        publicKey: {
          verify: (
            algorithm: string,
            data: Uint8Array,
            signature: Uint8Array,
            encoding?: string,
          ) => boolean;
        };
      };
    };
    const der = Buffer.from(signature.certificate, "base64");
    const pem = `-----BEGIN CERTIFICATE-----\n${der
      .toString("base64")
      .match(/.{1,64}/g)
      ?.join("\n")}\n-----END CERTIFICATE-----\n`;
    const cert = new nodeCrypto.X509Certificate(pem);
    const sig = Buffer.from(signature.signature, "base64");
    return cert.publicKey.verify("sha256", payload, sig);
  } catch {
    return false;
  }
}

/** Verifies an embedded provenance manifest (manifest id + signature). */
export async function verifyProvenance(
  pdf: Uint8Array | ArrayBuffer,
): Promise<ProvenanceVerification> {
  const manifest = extractManifest(pdf);
  const signature = manifest.signature;
  const signed = Boolean(signature && typeof signature === "object");
  const payload = { ...manifest };
  delete payload.signature;
  const payloadBytes = new TextEncoder().encode(canonicalJson(payload));
  const signatureValid = signed && signature
    ? await verifySignature(payloadBytes, signature)
    : false;
  const unsigned = { ...payload };
  delete unsigned.manifest_id;
  const manifestIdValid =
    typeof manifest.manifest_id === "string" &&
    manifest.manifest_id.length > 0 &&
    (await sha256Hex(new TextEncoder().encode(canonicalJson(unsigned)))) ===
      manifest.manifest_id;
  const errors: string[] = [];
  if (!signed) errors.push("manifest is unsigned");
  else if (!signatureValid) errors.push("manifest signature is invalid");
  if (!manifestIdValid) errors.push("manifest_id does not match payload");
  return {
    manifest,
    signed,
    signatureValid,
    manifestIdValid,
    issuer: String(manifest.issuer ?? ""),
    timestamp: String(manifest.timestamp ?? ""),
    errors,
    valid: signed && signatureValid && manifestIdValid && errors.length === 0,
  };
}
