import { resolveEmailConfig } from "./email-config";
import { outboxAdapter } from "./adapters/outbox.adapter";
import { resendAdapter } from "./adapters/resend.adapter";
import { smtpAdapter } from "./adapters/smtp.adapter";
import type {
  EmailAdapter,
  EmailMessage,
  EmailProviderName,
  EmailSendResult,
} from "./types";

// ============================================================
// EMAIL SERVICE
//
// One entrypoint for every transactional email. It NEVER throws: a failing
// provider is captured in the result and the message is preserved in the
// outbox. `delivered: false` means "not sent" — callers must not show a
// success message based on the call alone.
// ============================================================

function adapterFor(provider: EmailProviderName): EmailAdapter {
  if (provider === "resend") return resendAdapter;
  if (provider === "smtp") return smtpAdapter;
  return outboxAdapter;
}

export class EmailService {
  async send(message: EmailMessage): Promise<EmailSendResult> {
    const config = resolveEmailConfig();

    if (config.provider === "outbox" || config.configurationError) {
      const result = await outboxAdapter.send(message, config);
      return {
        ...result,
        error: config.configurationError ?? result.error,
      };
    }

    try {
      return await adapterFor(config.provider).send(message, config);
    } catch (error) {
      const failure = error instanceof Error ? error.message : "unknown error";
      console.error(
        `[Email] ${config.provider} delivery failed; preserving in outbox: ${failure}`
      );
      const fallback = await outboxAdapter.send(message, config);
      return {
        ...fallback,
        error: `${config.provider}: ${failure}`,
      };
    }
  }
}

export const emailService = new EmailService();
