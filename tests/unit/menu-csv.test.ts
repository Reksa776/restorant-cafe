import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildMenuCsvTemplate,
  detectMenuCsvDelimiter,
  parseMenuCsv,
  parseMenuPrice,
} from "@/lib/menu-csv";

describe("menu CSV parser", () => {
  it("parses comma CSV with a header and keeps line numbers", () => {
    const result = parseMenuCsv(
      [
        "nama,harga,kategori,deskripsi,status,tersedia",
        "Es Kopi,18000,Minuman,Kopi susu,aktif,ya",
        "Croissant,25000,Makanan,,",
      ].join("\n")
    );

    assert.equal(result.detectedDelimiter, ",");
    assert.equal(result.issues.length, 0);
    assert.equal(result.rows.length, 2);
    assert.deepEqual(result.rows[0], {
      line: 2,
      name: "Es Kopi",
      price: 18000,
      category: "Minuman",
      description: "Kopi susu",
      isActive: true,
      isAvailable: true,
    });
    // Empty optional status/tersedia default to active + available.
    assert.equal(result.rows[1].isActive, true);
    assert.equal(result.rows[1].isAvailable, true);
  });

  it("auto-detects semicolon and tab delimiters", () => {
    const semicolon = parseMenuCsv("nama;harga;kategori\nTeh;5000;Minuman");
    assert.equal(semicolon.detectedDelimiter, ";");
    assert.equal(semicolon.rows.length, 1);

    const tab = parseMenuCsv("nama\tharga\tkategori\nTeh\t5000\tMinuman");
    assert.equal(tab.detectedDelimiter, "\t");
    assert.equal(tab.rows.length, 1);
  });

  it("handles quoted commas, escaped quotes and newlines inside quotes", () => {
    const csv = [
      "nama,harga,kategori,deskripsi",
      '"Nasi Goreng, Spesial",30000,Makanan,"Pedas ""mantap""',
      'dengan telur"',
    ].join("\n");
    const result = parseMenuCsv(csv);

    assert.equal(result.issues.length, 0);
    assert.equal(result.rows.length, 1);
    assert.equal(result.rows[0].name, "Nasi Goreng, Spesial");
    assert.equal(result.rows[0].description, 'Pedas "mantap"\ndengan telur');
  });

  it("reports a negative price with its physical line number", () => {
    const result = parseMenuCsv(
      ["nama,harga,kategori", "Es Teh,5000,Minuman", "Diskon,-1000,Minuman"].join("\n")
    );

    assert.equal(result.rows.length, 1);
    assert.equal(result.issues.length, 1);
    assert.equal(result.issues[0].line, 3);
    assert.match(result.issues[0].message, /negatif/i);
  });

  it("rejects a header that is missing a required column", () => {
    const result = parseMenuCsv("nama,harga\nEs Teh,5000");

    assert.equal(result.rows.length, 0);
    assert.equal(result.issues.length, 1);
    assert.equal(result.issues[0].line, 1);
    assert.match(result.issues[0].message, /kategori/i);
  });

  it("reports duplicate name + category rows and keeps the first", () => {
    const result = parseMenuCsv(
      [
        "nama,harga,kategori",
        "Es Teh,5000,Minuman",
        "es teh,6000,minuman",
        "Es Teh,5000,Makanan",
      ].join("\n")
    );

    assert.equal(result.rows.length, 2);
    assert.equal(result.issues.length, 1);
    assert.equal(result.issues[0].line, 3);
    assert.match(result.issues[0].message, /Duplikat/i);
    assert.match(result.issues[0].message, /baris 2/i);
  });

  it("reports invalid numbers and unknown status values per row", () => {
    const result = parseMenuCsv(
      [
        "nama,harga,kategori,status,tersedia",
        "A,bukan-angka,Minuman,aktif,ya",
        "B,1000,Minuman,mungkin,ya",
        "C,1000,Minuman,aktif,tidak",
      ].join("\n")
    );

    assert.equal(result.rows.length, 1);
    assert.equal(result.rows[0].name, "C");
    assert.equal(result.rows[0].isAvailable, false);
    assert.equal(result.issues.length, 2);
    assert.equal(result.issues[0].line, 2);
    assert.equal(result.issues[1].line, 3);
  });

  it("treats an empty file as an error instead of a silent success", () => {
    const result = parseMenuCsv("   \n");
    assert.equal(result.rows.length, 0);
    assert.equal(result.issues.length, 1);
    assert.match(result.issues[0].message, /kosong/i);
  });

  it("supports a headerless 3-column file", () => {
    const result = parseMenuCsv("Kopi,15000,Minuman\nRoti,20000,Makanan");
    assert.equal(result.rows.length, 2);
    assert.equal(result.rows[1].category, "Makanan");
  });

  it("parses Indonesian price formats without dropping decimals", () => {
    assert.equal(parseMenuPrice("15000"), 15000);
    assert.equal(parseMenuPrice("15.000"), 15000);
    assert.equal(parseMenuPrice("Rp 15.000"), 15000);
    assert.equal(parseMenuPrice("1.000.000"), 1000000);
    assert.equal(parseMenuPrice("15.000,50"), 15000.5);
    assert.equal(parseMenuPrice("15,5"), 15.5);
    assert.equal(parseMenuPrice("-2000"), -2000);
    assert.equal(parseMenuPrice("abc"), null);
  });

  it("builds an Excel-friendly template with the documented headers", () => {
    const template = buildMenuCsvTemplate();
    assert.ok(template.startsWith("\uFEFF"));
    assert.match(template, /nama,harga,kategori,deskripsi,status,tersedia/);
    assert.equal(parseMenuCsv(template).issues.length, 0);
  });

  it("detects the delimiter from the first non-empty line only", () => {
    assert.equal(detectMenuCsvDelimiter("\n\nnama;harga;kategori"), ";");
    assert.equal(detectMenuCsvDelimiter("nama,harga,kategori"), ",");
  });
});
