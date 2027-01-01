import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

import {
  ArrolioError,
  idmlFrameExport,
  idmlFrameJson,
  idmlFramePdf,
  idmlFrameRoundtrip,
  initArrolio,
  renderFoPdf,
  renderFoPdfReport,
} from "../src/index.js";

const wasmPath = process.env.ARROLIO_WASM_BG
  ? resolve(process.env.ARROLIO_WASM_BG)
  : resolve(process.cwd(), "wasm/arrolio_bg.wasm");
const idmlPath = resolve(
  process.cwd(),
  "test/fixtures/idml/designcraft_threaded_story.idml",
);

const FO = `<fo:root xmlns:fo="http://www.w3.org/1999/XSL/Format">
  <fo:layout-master-set>
    <fo:simple-page-master master-name="A4" page-width="210mm" page-height="297mm" margin="20mm">
      <fo:region-body/>
    </fo:simple-page-master>
  </fo:layout-master-set>
  <fo:page-sequence master-reference="A4">
    <fo:flow flow-name="xsl-region-body">
      <fo:block font-family="Times-Roman" font-size="11pt">TS FO PDF</fo:block>
    </fo:flow>
  </fo:page-sequence>
</fo:root>`;

test("FO XML renders to PDF and report deterministically", async () => {
  await initArrolio(readFileSync(wasmPath));
  const options = { metadata: { title: "TS FO" }, profile: "pdf" as const };
  const pdf = renderFoPdf(FO, options);
  assert.ok(Buffer.from(pdf).subarray(0, 5).equals(Buffer.from("%PDF-")));
  assert.deepEqual(renderFoPdf(FO, options), pdf);
  const report = JSON.parse(renderFoPdfReport(FO, options)) as {
    pages: number;
    profile: string;
    pdf_sha256: string;
  };
  assert.equal(report.pages, 1);
  assert.equal(report.profile, "pdf");
  assert.equal(report.pdf_sha256, createHash("sha256").update(pdf).digest("hex"));
  assert.throws(
    () => renderFoPdf(FO, { profile: "bogus" as never }),
    (error: unknown) =>
      error instanceof ArrolioError && /unsupported FO output profile/.test(error.message),
  );
});

test("IDML frame package imports, exports and renders", async () => {
  await initArrolio(readFileSync(wasmPath));
  const data = new Uint8Array(readFileSync(idmlPath));
  const frameJson = idmlFrameJson(data);
  const frame = JSON.parse(frameJson) as {
    schema: string;
    stories: { paragraphs: { inlines: { text?: string }[] }[]; notes: { id: string }[] }[];
  };
  assert.equal(frame.schema, "arrolio.frame_document");
  assert.equal(
    frame.stories[0].paragraphs[0].inlines[0].text,
    "Threaded frame one text with a note",
  );
  assert.equal(frame.stories[0].notes[0].id, "fn1");
  const exported = idmlFrameExport(frameJson);
  assert.ok(Buffer.from(exported).subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])));
  assert.deepEqual(idmlFrameExport(frameJson), exported);
  const roundtrip = JSON.parse(idmlFrameRoundtrip(frameJson)) as typeof frame;
  assert.equal(
    roundtrip.stories[0].paragraphs[0].inlines[0].text,
    "Threaded frame one text with a note",
  );
  const pdf = idmlFramePdf(data);
  assert.ok(Buffer.from(pdf).subarray(0, 5).equals(Buffer.from("%PDF-")));
  assert.deepEqual(idmlFramePdf(data), pdf);
});
