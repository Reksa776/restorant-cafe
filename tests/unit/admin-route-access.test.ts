import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ATTENDANCE_MENU_GATE,
  requiredFeatureForPath,
} from "@/lib/admin-route-features";

// ============================================================
// `/admin/attendance` ACCESS GATE
//
// The gate must depend ONLY on the pathname (entitlement) plus the session
// (role / restaurantId resolved by /api/admin/features). There is deliberately
// no hostname input: an ADMIN on the owner root domain and a CASHIER on their
// store subdomain get the same protected menu and page.
// ============================================================

describe("admin attendance access gate", () => {
  it("gates the attendance page with the attendancePin entitlement", () => {
    assert.equal(requiredFeatureForPath("/admin/attendance"), "attendancePin");
    assert.equal(
      requiredFeatureForPath("/admin/attendance/history"),
      "attendancePin"
    );
  });

  it("keeps the face slot on its own entitlement (longest prefix wins)", () => {
    assert.equal(
      requiredFeatureForPath("/admin/attendance/face"),
      "attendanceFace"
    );
    assert.equal(
      requiredFeatureForPath("/admin/attendance/face/enroll"),
      "attendanceFace"
    );
  });

  it("does not gate unrelated admin pages", () => {
    assert.equal(requiredFeatureForPath("/admin/dashboard"), null);
    assert.equal(requiredFeatureForPath("/admin/orders"), null);
    assert.equal(requiredFeatureForPath("/admin/reports"), null);
  });

  it("is available to owners on the root domain and cashiers in a store", () => {
    // Both portals render the same item; KITCHEN never gets an attendance menu.
    assert.deepEqual([...ATTENDANCE_MENU_GATE.roles].sort(), [
      "ADMIN",
      "CASHIER",
    ]);
    assert.equal(ATTENDANCE_MENU_GATE.feature, "attendancePin");
  });

  it("takes only the pathname — no hostname can change the decision", () => {
    // A regression that starts keying the gate on the host would have to add a
    // second parameter (or read a global); this pins the pure signature.
    assert.equal(requiredFeatureForPath.length, 1);
  });
});
