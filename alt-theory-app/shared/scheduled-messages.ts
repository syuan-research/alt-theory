export type ScheduledMessageStatus =
  | "pending"
  | "delivering"
  | "delivered"
  | "cancelled"
  | "failed";

export interface ScheduledMessageRecord {
  id: string;
  sessionId: string;
  /** Epoch milliseconds when this message should be sent. */
  scheduledAt: number;
  text: string;
  attachments?: string[];
  /** Continue from the conversation's stopped breakpoint instead of resending an earlier prompt. */
  continueFromBreakpoint?: boolean;
  /** Opt-in: request Electron powerSaveBlocker('prevent-app-suspension') while pending. */
  preventSleep?: boolean;
  status: ScheduledMessageStatus;
  createdAt: number;
  updatedAt: number;
  deliveredAt?: number;
  errorReason?: string;
}

export interface CreateScheduledMessageInput {
  sessionId: string;
  scheduledAt: number;
  text: string;
  attachments?: string[];
  continueFromBreakpoint?: boolean;
  preventSleep?: boolean;
}

export interface UpdateScheduledMessageInput {
  scheduledAt?: number;
  text?: string;
  preventSleep?: boolean;
}
