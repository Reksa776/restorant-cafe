import type {
  EmailAdapter,
  EmailConfig,
  EmailMessage,
  EmailSendResult,
} from "../types";

interface ResendResponse {
  id?: string;
  message?: string;
}

/** Resend REST API over `fetch` — no SDK dependency. */
export const resendAdapter: EmailAdapter = {
  name: "resend",
  async send(message: EmailMessage, config: EmailConfig): Promise<EmailSendResult> {
    if (!config.resendApiKey) {
      throw new Error("RESEND_API_KEY is missing");
    }

    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: config.from,
        to: Array.isArray(message.to) ? message.to : [message.to],
        subject: message.subject,
        html: message.html,
        text: message.text,
        reply_to: message.replyTo ?? config.replyTo ?? undefined,
      }),
    });

    const payload = (await response.json().catch(() => ({}))) as ResendResponse;
    if (!response.ok || !payload.id) {
      throw new Error(
        `Resend rejected the message (HTTP ${response.status}${
          payload.message ? `: ${payload.message}` : ""
        })`
      );
    }

    return {
      delivered: true,
      queued: false,
      provider: "resend",
      messageId: payload.id,
    };
  },
};
