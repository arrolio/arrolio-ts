import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";

import { loadFlavor } from "../src/node.js";

test("loadFlavor reads the three flavor files", () => {
  const flavor = loadFlavor(resolve(process.cwd(), "test/fixtures"), "sample");
  assert.equal(flavor.name, "sample");
  assert.match(flavor.layoutSpec, /layout_spec|flavor|spec|version/i);
  assert.ok(flavor.adapterRules.length > 0);
  assert.ok(flavor.flowRules.length > 0);
});

test("loadFlavor defaults the flavor name to the directory name", () => {
  const flavor = loadFlavor(resolve(process.cwd(), "test/fixtures"));
  assert.equal(flavor.name, "fixtures");
});

test("loadFlavor reports a missing flavor directory", () => {
  assert.throws(
    () => loadFlavor(resolve(process.cwd(), "test/no-such-flavor")),
    /ENOENT/,
  );
});
