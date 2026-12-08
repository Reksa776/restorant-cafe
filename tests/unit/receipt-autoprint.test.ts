import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  isAutoPrintRequested,
  shouldAutoPrintReceipt,
} from "@/lib/receipt-autoprint";

// The receipt tab prints ONLY when it was opened with ?autoprint=1, ONLY after
// the order is rendered, and at most ONCE per page view (StrictMode safe).

describe("receipt auto-print guard", () => {
  it("accepts only the literal autoprint=1 flag", () => {
    assert.equal(isAutoPrintRequested("1"), true);
    assert.equal(isAutoPrintRequested("0"), false);
    assert.equal(isAutoPrintRequested("true"), false);
    assert.equal(isAutoPrintRequested(""), false);
    assert.equal(isAutoPrintRequested(null), false);
    assert.equal(isAutoPrintRequested(undefined), false);
  });

  it("prints only when requested AND the order data is ready", () => {
    assert.equal(
      shouldAutoPrintReceipt({
        requested: true,
        ready: true,
        alreadyPrinted: false,
      }),
      true
    );
    assert.equal(
      shouldAutoPrintReceipt({
        requested: true,
        ready: false,
        alreadyPrinted: false,
      }),
      false
    );
    assert.equal(
      shouldAutoPrintReceipt({
        requested: false,
        ready: true,
        alreadyPrinted: false,
      }),
      false
    );
  });

  it("never fires twice for the same page view", () => {
    let printed = false;
    const attempt = () => {
      const should = shouldAutoPrintReceipt({
        requested: true,
        ready: true,
        alreadyPrinted: printed,
      });
      if (should) printed = true;
      return should;
    };

    assert.equal(attempt(), true);
    assert.equal(attempt(), false);
    assert.equal(attempt(), false);
  });
});
