import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseDataset, toCsv } from "@/lib/tenant-export";

describe("tenant export CSV", () => {
  it("escapes quotes, commas and newlines", () => {
    const csv = toCsv([
      { name: 'Toko "A", Cabang', phone: "0812", note: "line1\nline2" },
    ]);
    assert.match(csv, /^\uFEFFname,phone,note\r\n/);
    assert.match(csv, /"Toko ""A"", Cabang"/);
    assert.match(csv, /"line1\nline2"/);
  });

  it("returns an empty string for no rows", () => {
    assert.equal(toCsv([]), "");
  });

  it("accepts only known datasets", () => {
    assert.equal(parseDataset("customers"), "customers");
    assert.equal(parseDataset("orders"), "orders");
    assert.equal(parseDataset("staff"), "staff");
    assert.equal(parseDataset("audit"), "audit");
    assert.throws(() => parseDataset("payments"));
    assert.throws(() => parseDataset(null));
  });
});
