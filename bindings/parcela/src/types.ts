

    /**
 * Struct: Plan
 */
export interface Plan {
  /**
   * Who receives payments: the merchant, or an investor who bought the plan.
   */
  beneficiary: string;
  buyer: string;
  count: number;
  /**
   * When the current installment is due.
   */
  due_at: bigint;
  /**
   * Collection attempts that found nothing to take.
   */
  failed_attempts: number;
  /**
   * Seconds after a due date before the installment counts as missed.
   */
  grace: bigint;
  installment: bigint;
  /**
   * Added to the current installment for each period it stays unpaid
   * past its grace period.
   */
  late_fee: bigint;
  /**
   * Periods the current installment has been overdue (past grace).
   */
  late_periods: number;
  /**
   * Asking price while the merchant (or current owner) offers the plan
   * to investors.
   */
  listed_price: bigint | null;
  merchant: string;
  /**
   * Overdue periods over the life of the plan.
   */
  missed: number;
  /**
   * Still owed on the current installment, including any late fee.
   */
  outstanding: bigint;
  /**
   * Installments fully paid.
   */
  paid: number;
  /**
   * Seconds between due dates.
   */
  period: bigint;
  status: PlanStatus;
  total_paid: bigint;
}

/**
 * Error Enum: Error
 */
export const Error = {
  1 : { message: "PlanNotFound" },
  2 : { message: "InvalidTerms" },
  3 : { message: "NotPending" },
  4 : { message: "NotActive" },
  5 : { message: "NotDue" },
  6 : { message: "InvalidAmount" },
  7 : { message: "NotListed" },
  8 : { message: "InvalidConfig" },
  9 : { message: "NothingHeld" }
}

export interface Error {
  message: string;
}

/**
 * Union: DataKey
 */
 export type DataKey =
  { tag: "Admin"; values: void } |
  { tag: "Asset"; values: void } |
  { tag: "FeeBps"; values: void } |
  { tag: "FeeTo"; values: void } |
  { tag: "MaxMissed"; values: void } |
  { tag: "NextId"; values: void } |
  { tag: "Plan"; values: readonly [bigint] } |
  /**
   * Payments that couldn't be delivered to this address, waiting for `claim`.
   */
  { tag: "Held"; values: readonly [string] };

/**
 * Result of a `collect` or `pay` call.
 */
export interface Payment {
  amount: bigint;
  fee: bigint;
  outstanding: bigint;
  paid: number;
  status: PlanStatus;
}

/**
 * Union: PlanStatus
 */
 export type PlanStatus =
  /**
   * Created by the merchant, waiting for the buyer to accept.
   */
  { tag: "Pending"; values: void } |
  { tag: "Active"; values: void } |
  { tag: "Completed"; values: void } |
  { tag: "Defaulted"; values: void } |
  { tag: "Cancelled"; values: void };

/**
 * Event: HeldClaimed
 */
export interface HeldClaimedEvent {
  name: "HeldClaimed";
  data: {
    to: string;
    amount?: bigint;
  };
}

/**
 * A payment was taken from the buyer but `to` couldn't receive it (no
 * trustline, or frozen), so the contract holds it until `to` claims it.
 */
export interface PaymentHeldEvent {
  name: "PaymentHeld";
  data: {
    id: bigint;
    to?: string;
    amount?: bigint;
  };
}

/**
 * Event: PlanCreated
 */
export interface PlanCreatedEvent {
  name: "PlanCreated";
  data: {
    id: bigint;
    merchant?: string;
    buyer?: string;
    installment?: bigint;
    count?: number;
  };
}

/**
 * Event: PlanAccepted
 */
export interface PlanAcceptedEvent {
  name: "PlanAccepted";
  data: {
    id: bigint;
    allowance?: bigint;
    allowance_until_ledger?: number;
  };
}

/**
 * Event: PaymentFailed
 */
export interface PaymentFailedEvent {
  name: "PaymentFailed";
  data: {
    id: bigint;
    owed?: bigint;
    balance?: bigint;
    allowance?: bigint;
  };
}

/**
 * Event: PlanCompleted
 */
export interface PlanCompletedEvent {
  name: "PlanCompleted";
  data: {
    id: bigint;
    total_paid?: bigint;
  };
}

/**
 * Event: PlanDefaulted
 */
export interface PlanDefaultedEvent {
  name: "PlanDefaulted";
  data: {
    id: bigint;
    paid?: number;
    total_paid?: bigint;
  };
}

/**
 * Event: ReceivableSold
 */
export interface ReceivableSoldEvent {
  name: "ReceivableSold";
  data: {
    id: bigint;
    seller?: string;
    investor?: string;
    price?: bigint;
  };
}

/**
 * Event: InstallmentLate
 */
export interface InstallmentLateEvent {
  name: "InstallmentLate";
  data: {
    id: bigint;
    late_fee?: bigint;
    missed?: number;
  };
}

/**
 * Event: PaymentReceived
 */
export interface PaymentReceivedEvent {
  name: "PaymentReceived";
  data: {
    id: bigint;
    to?: string;
    amount?: bigint;
    fee?: bigint;
    outstanding?: bigint;
  };
}

/**
 * Event: ReceivableListed
 */
export interface ReceivableListedEvent {
  name: "ReceivableListed";
  data: {
    id: bigint;
    price?: bigint;
  };
}
    export type ContractEvent = HeldClaimedEvent | PaymentHeldEvent | PlanCreatedEvent | PlanAcceptedEvent | PaymentFailedEvent | PlanCompletedEvent | PlanDefaultedEvent | ReceivableSoldEvent | InstallmentLateEvent | PaymentReceivedEvent | ReceivableListedEvent;
    