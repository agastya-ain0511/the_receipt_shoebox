import type { Category, Grade } from "./policy";

export type Role = "employee" | "manager" | "finance";

export interface Person {
  id: string;
  name: string;
  role: Role;
  grade: Grade;
  baseCity: string;
  managerId?: string;
  /** Monthly phone allowance paid through payroll, in rupees. */
  phoneAllowanceMonthly: number;
  /** Placeholder IDs; replace with real ones when connecting the channels. */
  telegramUserId: string;
  slackUserId: string;
  /** Finance head approves overages above the policy threshold. */
  financeHead?: boolean;
  /** Preferred language for messages, when known. */
  language?: "en" | "hi" | "hinglish" | "pa";
}

/** A field the receipt reader extracted, with its confidence (0 to 1). */
export interface ReadField<T> {
  value: T | null;
  confidence: number;
  /** When the reading is ambiguous, every plausible value, and `value` is null. */
  candidates?: T[];
}

export interface ReceiptLineRead {
  description: string;
  amount: number | null;
  confidence: number;
  /** The reader's tag for the line, e.g. alcohol, food, medicine, room. */
  kind?: "alcohol" | "food" | "medicine" | "room" | "tax" | "service" | "fuel" | "recharge" | "other";
}

export type ReceiptType =
  | "fuel"
  | "hotel"
  | "restaurant"
  | "pharmacy"
  | "mobile_recharge"
  | "transport_ticket"
  | "stationery"
  | "other";

/** The receipt reader's output: every field carries a confidence. */
export interface ReceiptReading {
  vendor: ReadField<string>;
  date: ReadField<string>;
  total: ReadField<number>;
  gst: ReadField<number>;
  city: ReadField<string>;
  lineItems: ReceiptLineRead[];
  receiptType: ReadField<ReceiptType>;
  language: ReadField<string>;
  /** Hotels: nights and rate, when printed. */
  nights?: ReadField<number>;
  ratePerNight?: ReadField<number>;
  /** Restaurants: covers or guests, when printed. */
  headcount?: ReadField<number>;
  notes?: string;
}

export interface StoredReceipt {
  imageId: string;
  sha256: string;
  /** dHash at 0, 90, 180 and 270 degrees, hex. Null when the image couldn't be decoded. */
  dhash: string[] | null;
  mediaType: string;
  reading?: ReceiptReading;
}

export interface NoReceiptTrip {
  id: string;
  date: string;
  from: string;
  to: string;
  purpose: string;
  amount: number;
  mode: "auto" | "e-rickshaw" | "cab";
}

export type FlagSeverity = "fix" | "judgement" | "info";

/** Every flag has three parts: what's wrong, the rule, and how to fix it. */
export interface Flag {
  code: string;
  severity: FlagSeverity;
  whatsWrong: string;
  rule: string;
  howToFix: string;
  /** Numbers that came from tools, for the message. */
  data?: Record<string, unknown>;
}

export interface ExcludedPart {
  label: string;
  amount: number;
  reason: string;
}

export interface FixRecord {
  at: string;
  field: string;
  from: unknown;
  to: unknown;
  note?: string;
}

export interface LineItem {
  id: string;
  category: Category | string;
  description: string;
  /** What the employee claims for the whole line, in rupees. */
  claimedAmount: number | null;
  date?: string;
  vendor?: string;
  city?: string;
  nights?: number;
  ratePerNight?: number;
  headcount?: number;
  clientName?: string;
  clientOrg?: string;
  /** Samples: the doctor, chemist or customer they were for. */
  samplesFor?: string;
  employeeNote?: string;
  /** Employee's reason for an exception over a limit. */
  exceptionReason?: string;
  receipt?: StoredReceipt;
  trips?: NoReceiptTrip[];
  excluded: ExcludedPart[];
  /** How the amount is backed up. */
  proof?: "receipt" | "payment_sms" | "declaration" | "employee_confirmed";
  /** The employee confirmed an amount the reader couldn't read with confidence. */
  amountConfirmedByEmployee?: boolean;
  dateConfirmedByEmployee?: boolean;
  /** The employee confirmed a possible duplicate is a different bill. */
  confirmedNotDuplicate?: boolean;
  /** A personal purchase: details are hidden from managers and Slack. */
  personalPurchase?: boolean;
  removed?: boolean;
  removedReason?: string;
  flags: Flag[];
  checksRun: string[];
  fixes: FixRecord[];
}

export type ClaimStatus =
  | "draft"
  | "submitted"
  | "approved"
  | "partially_approved"
  | "rejected"
  | "paid";

export type Lane = "clean" | "needs_judgement";

export interface DecisionRecord {
  id: string;
  claimId: string;
  /** Set when the decision is about one line's exception. */
  lineId?: string;
  action: "approve" | "approve_partial" | "reject" | "mark_paid";
  amount?: number;
  reason?: string;
  /** The person who decided, from the approval responder. Never the agent. */
  decidedBy: { personId: string; name: string; role: Role; principalId: string };
  at: string;
  /** The eve tool call this decision belongs to. */
  callId: string;
  via: "approval" | "question";
}

export interface Claim {
  id: string;
  employeeId: string;
  /** Month the claim is for, YYYY-MM. */
  period: string;
  status: ClaimStatus;
  lane?: Lane;
  lines: LineItem[];
  createdAt: string;
  submittedAt?: string;
  /** Employee's note when submitting with an unresolved problem. */
  submitNote?: string;
  decisions: DecisionRecord[];
  approvedAmount?: number;
  paidAt?: string;
}

export interface AuditEntry {
  seq: number;
  at: string;
  type:
    | "line.added"
    | "line.updated"
    | "line.removed"
    | "trip.recorded"
    | "checks.run"
    | "flag.raised"
    | "claim.submitted"
    | "receipt.read"
    | "decision.recorded"
    | "decision.refused"
    | "guard.alert"
    | "guard.observed";
  claimId?: string;
  lineId?: string;
  actor: string;
  details: Record<string, unknown>;
}
