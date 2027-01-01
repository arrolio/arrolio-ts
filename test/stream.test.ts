import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

import {
  ArrolioError,
  initArrolio,
  layoutStreamEvents,
  layoutStreamPdf,
} from "../src/index.js";
import { loadFlavor } from "../src/node.js";

const fixtures = resolve(process.cwd(), "test/fixtures/stream");
const wasmPath = process.env.ARROLIO_WASM_BG
  ? resolve(process.env.ARROLIO_WASM_BG)
  : resolve(process.cwd(), "wasm/arrolio_bg.wasm");

test("layout_stream v1 matches the shared Rust golden corpus", async () => {
  await initArrolio(readFileSync(wasmPath));
  const events = readFileSync(resolve(fixtures, "events.jsonl"), "utf8");
  const golden = readFileSync(
    resolve(fixtures, "golden/page_events.jsonl"),
    "utf8",
  );
  const manifest = JSON.parse(
    readFileSync(resolve(fixtures, "golden/manifest.json"), "utf8"),
  ) as { pdf_sha256: string };
  const flavor = loadFlavor(resolve(fixtures, "flavor"), "stream-sample");
  const options = { flavor };

  assert.equal(layoutStreamEvents(events, options), golden);
  const pdf = layoutStreamPdf(events, options);
  assert.ok(Buffer.from(pdf).subarray(0, 5).equals(Buffer.from("%PDF-")));
  assert.equal(
    createHash("sha256").update(pdf).digest("hex"),
    manifest.pdf_sha256,
  );
});

test("layout_stream reports typed errors", async () => {
  await initArrolio(readFileSync(wasmPath));
  const flavor = loadFlavor(resolve(fixtures, "flavor"), "stream-sample");
  assert.throws(
    () => layoutStreamEvents("not json", { flavor }),
    (error: unknown) => error instanceof ArrolioError && /stream/.test(error.message),
  );
});
