import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  RECEIPT_WINDOW_NAME,
  openConfirmedReceiptTab,
  receiptHrefFor,
  type ReceiptWindowLike,
} from "@/lib/receipt-window";

// The QRIS receipt tab is opened ONLY on payment confirmation. The helper must
// report opened vs blocked, navigate straight to the ?autoprint=1 receipt, and
// never write a placeholder into the tab it opened.

interface FakeWindow extends ReceiptWindowLike {
  navigatedTo: string | null;
  replaceThrows?: boolean;
}

function fakeWindow(options: { closed?: boolean; replaceThrows?: boolean } = {}) {
  const win: FakeWindow = {
    closed: options.closed ?? false,
    navigatedTo: null,
    replaceThrows: options.replaceThrows,
    location: {
      replace(url: string) {
        if (win.replaceThrows) throw new Error("navigation blocked");
        win.navigatedTo = url;
      },
    },
    close() {
      win.closed = true;
    },
  };
  return win;
}

describe("openConfirmedReceiptTab", () => {
  it("opens at the autoprint receipt URL and reports 'opened'", () => {
    const win = fakeWindow();
    const calls: Array<{ url: string; name: string }> = [];

    const result = openConfirmedReceiptTab("ORD-1", (url, name) => {
      calls.push({ url, name });
      return win;
    });

    assert.equal(result.outcome, "opened");
    assert.equal(result.window, win);
    assert.equal(win.navigatedTo, "/admin/orders/ORD-1/receipt?autoprint=1");
    // One single window, no second tab.
    assert.deepEqual(calls, [{ url: "", name: RECEIPT_WINDOW_NAME }]);
  });

  it("encodes the order number in the receipt URL", () => {
    assert.equal(
      receiptHrefFor("A/1 B", true),
      "/admin/orders/A%2F1%20B/receipt?autoprint=1"
    );
  });

  it("never writes a placeholder into the opened tab", () => {
    const win = fakeWindow();
    // A tab whose document cannot be touched (e.g. cross-origin blank tab).
    const keysBefore = Object.keys(win).sort();

    const result = openConfirmedReceiptTab("ORD-2", () => win);

    assert.equal(result.outcome, "opened");
    assert.deepEqual(Object.keys(win).sort(), keysBefore);
    assert.equal("document" in win, false);
    assert.equal(win.navigatedTo, "/admin/orders/ORD-2/receipt?autoprint=1");
  });

  it("reports 'blocked' when the popup is refused", () => {
    const nullResult = openConfirmedReceiptTab("ORD-3", () => null);
    assert.equal(nullResult.outcome, "blocked");
    assert.equal(nullResult.window, null);

    const throwing = openConfirmedReceiptTab("ORD-3", () => {
      throw new Error("popup blocked");
    });
    assert.equal(throwing.outcome, "blocked");
    assert.equal(throwing.window, null);
  });

  it("reports 'blocked' when the opened window is already closed", () => {
    const win = fakeWindow({ closed: true });
    const result = openConfirmedReceiptTab("ORD-4", () => win);
    assert.equal(result.outcome, "blocked");
    assert.equal(win.navigatedTo, null);
  });

  it("reports 'blocked' and closes the tab when navigation fails", () => {
    const win = fakeWindow({ replaceThrows: true });
    const result = openConfirmedReceiptTab("ORD-5", () => win);
    assert.equal(result.outcome, "blocked");
    assert.equal(result.window, null);
    assert.equal(win.closed, true);
  });
});
