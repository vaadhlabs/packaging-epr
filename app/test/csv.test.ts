import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCsv, toCsv } from "../src/csv.ts";

test("round-trips commas, quotes and line breaks", () => {
  const rows = [["QC-1", 'Jar, 10 oz "flint"', "line\nbreak"], ["QC-2", "plain", ""]];
  assert.deepEqual(parseCsv(toCsv(rows)), rows);
});

test("reads CRLF files and skips blank lines", () => {
  assert.deepEqual(parseCsv("code,name\r\nA,One\r\n\r\nB,Two"), [["code", "name"], ["A", "One"], ["B", "Two"]]);
});

test("empty and null cells export as empty", () => {
  assert.equal(toCsv([["a", null, undefined, 0]]), "a,,,0\r\n");
});
