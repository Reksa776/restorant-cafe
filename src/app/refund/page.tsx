import { permanentRedirect } from "next/navigation";

/**
 * Public alias for the canonical refund policy.
 *
 * Keep `/refund-policy` as the document route used by the footer and the
 * register consent line; `/refund` exists so payment-gateway reviewers and
 * external forms that expect the shorter URL still land on the same document.
 */
export default function RefundAliasPage() {
  permanentRedirect("/refund-policy");
}
