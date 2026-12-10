import type { AgentMailEnvelope } from "./agent-mail.js";

type OutgoingMail = Omit<AgentMailEnvelope, "delivered">;
type Policy = "message" | "update" | "user-operation" | "outcome";

export type MailAssignment = {
  origin: "subagent-task" | "peer-message";
  replyToSessionId: string;
};

const BATCH_MS = 5_000;

function deliveryPolicy(mail: OutgoingMail, policy: Policy) {
  switch (policy) {
    case "message": return { wake: true, batch: false };
    case "update": return { wake: false, batch: false };
    case "user-operation": return { wake: false, batch: true };
    case "outcome":
      if (mail.cause === "user_abort" || mail.cause === "user_continuation") return null;
      if (mail.peer && (mail.event === "completed" || mail.cause === "lead_abort")) return null;
      return mail.cause === "lead_abort" ? { wake: false, batch: false } : { wake: true, batch: true };
  }
}

export class AgentMailDelivery {
  private readonly batches = new Map<string, {
    mail: OutgoingMail[];
    wake: boolean;
    timer: ReturnType<typeof setTimeout>;
  }>();

  constructor(
    private readonly deliver: (mail: OutgoingMail, wake: boolean) => void,
    private readonly label: (id: string) => string | null,
  ) {}

  send(mail: OutgoingMail, policy: Policy = "message"): void {
    const delivery = deliveryPolicy(mail, policy);
    if (!delivery) return;
    const { wake, batch } = delivery;
    if (!batch) {
      this.deliver(mail, wake);
      return;
    }
    const key = this.key(mail.to, wake);
    const pending = this.batches.get(key);
    if (pending) {
      pending.mail.push(mail);
      return;
    }
    const timer = setTimeout(() => this.flush(key), BATCH_MS);
    timer.unref();
    this.batches.set(key, { mail: [mail], wake, timer });
  }

  flushUserOperations(targetId: string): void {
    this.flush(this.key(targetId, false));
  }

  hasPendingWake(targetId: string): boolean {
    return this.batches.has(this.key(targetId, true));
  }

  flushAll(): void {
    for (const key of this.batches.keys()) this.flush(key);
  }

  private key(targetId: string, wake: boolean): string {
    return JSON.stringify([targetId, wake]);
  }

  private flush(key: string): void {
    const batch = this.batches.get(key);
    if (!batch) return;
    clearTimeout(batch.timer);
    this.batches.delete(key);
    const [first] = batch.mail;
    const envelope: OutgoingMail = batch.mail.length === 1 ? first : {
      at: first.at,
      from: batch.wake ? "system" : "user",
      to: first.to,
      kind: "lifecycle",
      event: batch.wake ? "outcomes" : "user-operations",
      body: batch.mail.map(({ from, event, cause, body }) => {
        const label = this.label(from);
        const sender = label ? `${label} (Session ID ${from})` : from;
        const outcome = batch.wake ? ` [${event}${cause ? `, ${cause}` : ""}]` : "";
        return `- ${sender}${outcome}: ${body}`;
      }).join("\n"),
    };
    try {
      this.deliver(envelope, batch.wake);
    } catch (error) {
      console.warn("Could not deliver a batch of agent mail:", error);
    }
  }
}
