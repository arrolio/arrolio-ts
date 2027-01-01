import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

import {
  CONFORMANCE_PROFILES,
  ProvenanceError,
  compileCss,
  extractManifest,
  initArrolio,
  layoutJson,
  parseDiagnostics,
  ppsJson,
  renderPdf,
  verifyProvenance,
} from "../src/index.js";
import { loadFlavor } from "../src/node.js";

const fixtures = resolve(process.cwd(), "test/fixtures");
const wasmPath = process.env.ARROLIO_WASM_BG
  ? resolve(process.env.ARROLIO_WASM_BG)
  : resolve(process.cwd(), "wasm/arrolio_bg.wasm");

function manifest(): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    claim_generator: "arrolio-ruby/0.1.39",
    issuer: "Test Issuer",
    timestamp: "2026-01-02T03:04:05Z",
    asset_hash: { alg: "sha256", hash: "a".repeat(64) },
  };
  const canonical = JSON.stringify(sortKeys(payload));
  payload.manifest_id = createHash("sha256").update(canonical).digest("hex");
  return payload;
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => [key, sortKeys(item)]),
    );
  }
  return value;
}

function fakePdf(value: Record<string, unknown>): Uint8Array {
  return new TextEncoder().encode(
    `%PDF-2.0\n1 0 obj\n<< /Type /EmbeddedFile >>\nstream\n${
      JSON.stringify(value)
    }\nendstream\nendobj\n%%EOF\n`,
  );
}

test("typed conformance profiles and diagnostics are exported", async () => {
  if (existsSync(wasmPath)) {
    await initArrolio(readFileSync(wasmPath));
  }
  assert.deepEqual(
    [...CONFORMANCE_PROFILES],
    ["pdfa4", "pdfa4f", "pdfa4e", "pdfua2", "wtpdf1r", "wtpdf1a"],
  );
  const diagnostics = parseDiagnostics(
    JSON.stringify({ diagnostics: [{ code: "ARO-CSS-001", severity: "warning" }] }),
  );
  assert.equal(diagnostics[0].code, "ARO-CSS-001");
  const css = JSON.parse(compileCss("@page { size: A4; }")) as {
    layout_spec: { schema: string };
  };
  assert.match(css.layout_spec.schema, /layoutspec/);
});

test("provenance extraction and manifest-id verification", async () => {
  const value = manifest();
  const extracted = extractManifest(fakePdf(value));
  assert.equal(extracted.issuer, "Test Issuer");
  const result = await verifyProvenance(fakePdf(value));
  assert.equal(result.signed, false);
  assert.equal(result.manifestIdValid, true);
  assert.equal(result.valid, false);
  assert.ok(result.errors.includes("manifest is unsigned"));

  const bad = manifest();
  bad.manifest_id = "0".repeat(64);
  const invalid = await verifyProvenance(fakePdf(bad));
  assert.equal(invalid.manifestIdValid, false);
  assert.ok(invalid.errors.includes("manifest_id does not match payload"));
});

test("missing and malformed provenance manifests raise typed errors", () => {
  assert.throws(
    () => extractManifest(new TextEncoder().encode("%PDF-2.0\n%%EOF\n")),
    (error: unknown) =>
      error instanceof ProvenanceError &&
      /no provenance manifest/.test((error as Error).message),
  );
  assert.throws(
    () =>
      extractManifest(
        new TextEncoder().encode("%PDF-2.0\n/arrolio-provenance.json\n%%EOF\n"),
      ),
    (error: unknown) =>
      error instanceof ProvenanceError &&
      /malformed provenance manifest/.test((error as Error).message),
  );
});

test("local fixture artifacts are deterministic", async () => {
  if (!existsSync(wasmPath)) {
    return;
  }
  await initArrolio(readFileSync(wasmPath));
  const xml = readFileSync(resolve(fixtures, "sample.xml"), "utf8");
  const options = { flavor: loadFlavor(fixtures, "sample") };
  assert.equal(layoutJson(xml, options), layoutJson(xml, options));
  assert.equal(ppsJson(xml, options), ppsJson(xml, options));
  assert.deepEqual(
    Buffer.from(renderPdf(xml, options)),
    Buffer.from(renderPdf(xml, options)),
  );
});
