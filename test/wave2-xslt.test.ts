import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

import {
  ArrolioError,
  initArrolio,
  renderXsltPdf,
  renderXsltPdfReport,
  xsltTransform,
} from "../src/index.js";

const wasmPath = process.env.ARROLIO_WASM_BG
  ? resolve(process.env.ARROLIO_WASM_BG)
  : resolve(process.cwd(), "wasm/arrolio_bg.wasm");

const XML = `<?xml version="1.0"?><doc><title>Wasm XSLT</title></doc>`;
const XSL = `<?xml version="1.0"?>
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
  xmlns:java="http://xml.apache.org/xalan/java">
  <xsl:param name="banner"/>
  <xsl:template match="/doc">
    <fo:root xmlns:fo="http://www.w3.org/1999/XSL/Format">
      <fo:layout-master-set>
        <fo:simple-page-master master-name="A4" page-width="210mm" page-height="297mm" margin="20mm">
          <fo:region-body/>
        </fo:simple-page-master>
      </fo:layout-master-set>
      <fo:page-sequence master-reference="A4">
        <fo:flow flow-name="xsl-region-body">
          <fo:block font-family="Times-Roman" font-size="11pt">
            <xsl:value-of select="java:toUpperCase(/doc/title)"/>: <xsl:value-of select="$banner"/>
          </fo:block>
        </fo:flow>
      </fo:page-sequence>
    </fo:root>
  </xsl:template>
</xsl:stylesheet>`;

test("XSLT transforms with parameters and Java helpers", async () => {
  await initArrolio(readFileSync(wasmPath));
  const fo = xsltTransform(XML, XSL, { banner: "from TypeScript" });
  assert.ok(fo.includes("WASM XSLT"));
  assert.ok(fo.includes("from TypeScript"));
});

test("XSLT renders deterministic PDF and report", async () => {
  await initArrolio(readFileSync(wasmPath));
  const options = {
    params: { banner: "from TypeScript" },
    metadata: { title: "TS XSLT", lang: "en" },
    profile: "pdf" as const,
  };
  const pdf = renderXsltPdf(XML, XSL, options);
  assert.ok(Buffer.from(pdf).subarray(0, 5).equals(Buffer.from("%PDF-")));
  assert.deepEqual(renderXsltPdf(XML, XSL, options), pdf);
  const report = JSON.parse(renderXsltPdfReport(XML, XSL, options)) as {
    pages: number;
    profile: string;
    pdf_sha256: string;
  };
  assert.equal(report.pages, 1);
  assert.equal(report.profile, "pdf");
  assert.equal(report.pdf_sha256, createHash("sha256").update(pdf).digest("hex"));
});

test("XSLT reports typed errors", async () => {
  await initArrolio(readFileSync(wasmPath));
  assert.throws(
    () => xsltTransform(XML, "<not-a-stylesheet>"),
    (error: unknown) =>
      error instanceof ArrolioError && /XSLT/.test(error.message),
  );
});
