import {Payment, Plan, ContractEvent} from './types.js';
import {Result, Spec, AssembledTransaction, Client as ContractClient, ClientOptions as ContractClientOptions, MethodOptions, ExternalExecutableRef} from '@stellar/stellar-sdk/contract';
import {Address, xdr} from '@stellar/stellar-sdk';

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export interface Client {
  /**
   * The buyer pays (part of) the current installment directly, at any
   * time. Overpayment is capped at what is owed on the current installment.
   */
  pay(args: { id: bigint; amount: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<Payment, Error>>>;
  /**
   * What the contract holds for `who`, from payments they couldn't receive.
   */
  held(args: { who: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
  plan(args: { id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<Plan, Error>>>;
  admin(options?: MethodOptions): Promise<AssembledTransaction<string>>;
  asset(options?: MethodOptions): Promise<AssembledTransaction<string>>;
  /**
   * Pays out what this contract holds for `to` (payments it couldn't
   * receive earlier). `to` must be able to receive the asset by now.
   */
  claim(args: { to: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  fee_to(options?: MethodOptions): Promise<AssembledTransaction<string>>;
  /**
   * Anyone can call this once an installment is due. It pulls as much of
   * the outstanding amount as the buyer's balance and allowance cover and
   * records the result. Nothing here reverts because the buyer can't pay:
   * a failed or partial pull is a state of the plan.
   */
  collect(args: { id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<Payment, Error>>>;
  fee_bps(options?: MethodOptions): Promise<AssembledTransaction<number>>;
  /**
   * The buyer settles everything still owed in one payment: the rest of
   * the current installment, any late fees on it, and every installment
   * not yet due. The plan completes. It also works on a defaulted plan,
   * for a buyer who comes back to settle.
   */
  pay_off(args: { id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<Payment, Error>>>;
  /**
   * Overwrites the fee settings. Used by a `postDeploy` hook, so it must
   * be safe to run more than once.
   */
  set_fee(args: { fee_bps: number; fee_to: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  upgrade(args: { new_wasm_hash: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<void>>;
  version(options?: MethodOptions): Promise<AssembledTransaction<number>>;
  plan_count(options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
  /**
   * The buyer accepts. One signature covers this call and the nested
   * `approve` that lets this contract pull the installments. The
   * allowance is added to any allowance the buyer already gave for other
   * plans, because there is one allowance per (buyer, spender) pair.
   */
  accept_plan(args: { id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<Plan, Error>>>;
  /**
   * The merchant can withdraw a plan the buyer hasn't accepted.
   */
  cancel_plan(args: { id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * The merchant offers a plan. Nothing moves until the buyer accepts.
   */
  create_plan(args: { merchant: string | Address; buyer: string | Address; installment: bigint; count: number; period: bigint; grace: bigint; late_fee: bigint; first_due: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  /**
   * The investor pays the asking price to the current beneficiary and
   * receives every later payment. One signature covers the nested transfer.
   */
  buy_receivable(args: { id: bigint; investor: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * The current beneficiary offers the rest of the plan to investors.
   */
  list_receivable(args: { id: bigint; price: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  unlist_receivable(args: { id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
}

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export class Client extends ContractClient {
  constructor(public readonly options: ContractClientOptions) {
    super(
      new Spec(["AAAAAQAAAAAAAAAAAAAABFBsYW4AAAARAAAASFdobyByZWNlaXZlcyBwYXltZW50czogdGhlIG1lcmNoYW50LCBvciBhbiBpbnZlc3RvciB3aG8gYm91Z2h0IHRoZSBwbGFuLgAAAAtiZW5lZmljaWFyeQAAAAATAAAAAAAAAAVidXllcgAAAAAAABMAAAAAAAAABWNvdW50AAAAAAAABAAAACRXaGVuIHRoZSBjdXJyZW50IGluc3RhbGxtZW50IGlzIGR1ZS4AAAAGZHVlX2F0AAAAAAAGAAAAL0NvbGxlY3Rpb24gYXR0ZW1wdHMgdGhhdCBmb3VuZCBub3RoaW5nIHRvIHRha2UuAAAAAA9mYWlsZWRfYXR0ZW1wdHMAAAAABAAAAEFTZWNvbmRzIGFmdGVyIGEgZHVlIGRhdGUgYmVmb3JlIHRoZSBpbnN0YWxsbWVudCBjb3VudHMgYXMgbWlzc2VkLgAAAAAAAAVncmFjZQAAAAAAAAYAAAAAAAAAC2luc3RhbGxtZW50AAAAAAsAAABXQWRkZWQgdG8gdGhlIGN1cnJlbnQgaW5zdGFsbG1lbnQgZm9yIGVhY2ggcGVyaW9kIGl0IHN0YXlzIHVucGFpZApwYXN0IGl0cyBncmFjZSBwZXJpb2QuAAAAAAhsYXRlX2ZlZQAAAAsAAAA+UGVyaW9kcyB0aGUgY3VycmVudCBpbnN0YWxsbWVudCBoYXMgYmVlbiBvdmVyZHVlIChwYXN0IGdyYWNlKS4AAAAAAAxsYXRlX3BlcmlvZHMAAAAEAAAAUEFza2luZyBwcmljZSB3aGlsZSB0aGUgbWVyY2hhbnQgKG9yIGN1cnJlbnQgb3duZXIpIG9mZmVycyB0aGUgcGxhbgp0byBpbnZlc3RvcnMuAAAADGxpc3RlZF9wcmljZQAAA+gAAAALAAAAAAAAAAhtZXJjaGFudAAAABMAAAAqT3ZlcmR1ZSBwZXJpb2RzIG92ZXIgdGhlIGxpZmUgb2YgdGhlIHBsYW4uAAAAAAAGbWlzc2VkAAAAAAAEAAAAPlN0aWxsIG93ZWQgb24gdGhlIGN1cnJlbnQgaW5zdGFsbG1lbnQsIGluY2x1ZGluZyBhbnkgbGF0ZSBmZWUuAAAAAAALb3V0c3RhbmRpbmcAAAAACwAAABhJbnN0YWxsbWVudHMgZnVsbHkgcGFpZC4AAAAEcGFpZAAAAAQAAAAaU2Vjb25kcyBiZXR3ZWVuIGR1ZSBkYXRlcy4AAAAAAAZwZXJpb2QAAAAAAAYAAAAAAAAABnN0YXR1cwAAAAAH0AAAAApQbGFuU3RhdHVzAAAAAAAAAAAACnRvdGFsX3BhaWQAAAAAAAs=", "AAAABAAAAAAAAAAAAAAABUVycm9yAAAAAAAACQAAAAAAAAAMUGxhbk5vdEZvdW5kAAAAAQAAAAAAAAAMSW52YWxpZFRlcm1zAAAAAgAAAAAAAAAKTm90UGVuZGluZwAAAAAAAwAAAAAAAAAJTm90QWN0aXZlAAAAAAAABAAAAAAAAAAGTm90RHVlAAAAAAAFAAAAAAAAAA1JbnZhbGlkQW1vdW50AAAAAAAABgAAAAAAAAAJTm90TGlzdGVkAAAAAAAABwAAAAAAAAANSW52YWxpZENvbmZpZwAAAAAAAAgAAAAAAAAAC05vdGhpbmdIZWxkAAAAAAk=", "AAAAAgAAAAAAAAAAAAAAB0RhdGFLZXkAAAAACAAAAAAAAAAAAAAABUFkbWluAAAAAAAAAAAAAAAAAAAFQXNzZXQAAAAAAAAAAAAAAAAAAAZGZWVCcHMAAAAAAAAAAAAAAAAABUZlZVRvAAAAAAAAAAAAAAAAAAAJTWF4TWlzc2VkAAAAAAAAAAAAAAAAAAAGTmV4dElkAAAAAAABAAAAAAAAAARQbGFuAAAAAQAAAAYAAAABAAAASVBheW1lbnRzIHRoYXQgY291bGRuJ3QgYmUgZGVsaXZlcmVkIHRvIHRoaXMgYWRkcmVzcywgd2FpdGluZyBmb3IgYGNsYWltYC4AAAAAAAAESGVsZAAAAAEAAAAT", "AAAAAQAAACRSZXN1bHQgb2YgYSBgY29sbGVjdGAgb3IgYHBheWAgY2FsbC4AAAAAAAAAB1BheW1lbnQAAAAABQAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAANmZWUAAAAACwAAAAAAAAALb3V0c3RhbmRpbmcAAAAACwAAAAAAAAAEcGFpZAAAAAQAAAAAAAAABnN0YXR1cwAAAAAH0AAAAApQbGFuU3RhdHVzAAA=", "AAAAAgAAAAAAAAAAAAAAClBsYW5TdGF0dXMAAAAAAAUAAAAAAAAAOUNyZWF0ZWQgYnkgdGhlIG1lcmNoYW50LCB3YWl0aW5nIGZvciB0aGUgYnV5ZXIgdG8gYWNjZXB0LgAAAAAAAAdQZW5kaW5nAAAAAAAAAAAAAAAABkFjdGl2ZQAAAAAAAAAAAAAAAAAJQ29tcGxldGVkAAAAAAAAAAAAAAAAAAAJRGVmYXVsdGVkAAAAAAAAAAAAAAAAAAAJQ2FuY2VsbGVkAAAA", "AAAABQAAAAAAAAAAAAAAC0hlbGRDbGFpbWVkAAAAAAEAAAAMaGVsZF9jbGFpbWVkAAAAAgAAAAAAAAACdG8AAAAAABMAAAABAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAg==", "AAAABQAAAIlBIHBheW1lbnQgd2FzIHRha2VuIGZyb20gdGhlIGJ1eWVyIGJ1dCBgdG9gIGNvdWxkbid0IHJlY2VpdmUgaXQgKG5vCnRydXN0bGluZSwgb3IgZnJvemVuKSwgc28gdGhlIGNvbnRyYWN0IGhvbGRzIGl0IHVudGlsIGB0b2AgY2xhaW1zIGl0LgAAAAAAAAAAAAALUGF5bWVudEhlbGQAAAAAAQAAAAxwYXltZW50X2hlbGQAAAADAAAAAAAAAAJpZAAAAAAABgAAAAEAAAAAAAAAAnRvAAAAAAATAAAAAAAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAI=", "AAAABQAAAAAAAAAAAAAAC1BsYW5DcmVhdGVkAAAAAAEAAAAMcGxhbl9jcmVhdGVkAAAABQAAAAAAAAACaWQAAAAAAAYAAAABAAAAAAAAAAhtZXJjaGFudAAAABMAAAAAAAAAAAAAAAVidXllcgAAAAAAABMAAAAAAAAAAAAAAAtpbnN0YWxsbWVudAAAAAALAAAAAAAAAAAAAAAFY291bnQAAAAAAAAEAAAAAAAAAAI=", "AAAABQAAAAAAAAAAAAAADFBsYW5BY2NlcHRlZAAAAAEAAAANcGxhbl9hY2NlcHRlZAAAAAAAAAMAAAAAAAAAAmlkAAAAAAAGAAAAAQAAAAAAAAAJYWxsb3dhbmNlAAAAAAAACwAAAAAAAAAAAAAAFmFsbG93YW5jZV91bnRpbF9sZWRnZXIAAAAAAAQAAAAAAAAAAg==", "AAAABQAAAAAAAAAAAAAADVBheW1lbnRGYWlsZWQAAAAAAAABAAAADnBheW1lbnRfZmFpbGVkAAAAAAAEAAAAAAAAAAJpZAAAAAAABgAAAAEAAAAAAAAABG93ZWQAAAALAAAAAAAAAAAAAAAHYmFsYW5jZQAAAAALAAAAAAAAAAAAAAAJYWxsb3dhbmNlAAAAAAAACwAAAAAAAAAC", "AAAABQAAAAAAAAAAAAAADVBsYW5Db21wbGV0ZWQAAAAAAAABAAAADnBsYW5fY29tcGxldGVkAAAAAAACAAAAAAAAAAJpZAAAAAAABgAAAAEAAAAAAAAACnRvdGFsX3BhaWQAAAAAAAsAAAAAAAAAAg==", "AAAABQAAAAAAAAAAAAAADVBsYW5EZWZhdWx0ZWQAAAAAAAABAAAADnBsYW5fZGVmYXVsdGVkAAAAAAADAAAAAAAAAAJpZAAAAAAABgAAAAEAAAAAAAAABHBhaWQAAAAEAAAAAAAAAAAAAAAKdG90YWxfcGFpZAAAAAAACwAAAAAAAAAC", "AAAABQAAAAAAAAAAAAAADlJlY2VpdmFibGVTb2xkAAAAAAABAAAAD3JlY2VpdmFibGVfc29sZAAAAAAEAAAAAAAAAAJpZAAAAAAABgAAAAEAAAAAAAAABnNlbGxlcgAAAAAAEwAAAAAAAAAAAAAACGludmVzdG9yAAAAEwAAAAAAAAAAAAAABXByaWNlAAAAAAAACwAAAAAAAAAC", "AAAABQAAAAAAAAAAAAAAD0luc3RhbGxtZW50TGF0ZQAAAAABAAAAEGluc3RhbGxtZW50X2xhdGUAAAADAAAAAAAAAAJpZAAAAAAABgAAAAEAAAAAAAAACGxhdGVfZmVlAAAACwAAAAAAAAAAAAAABm1pc3NlZAAAAAAABAAAAAAAAAAC", "AAAABQAAAAAAAAAAAAAAD1BheW1lbnRSZWNlaXZlZAAAAAABAAAAEHBheW1lbnRfcmVjZWl2ZWQAAAAFAAAAAAAAAAJpZAAAAAAABgAAAAEAAAAAAAAAAnRvAAAAAAATAAAAAAAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAAAAAADZmVlAAAAAAsAAAAAAAAAAAAAAAtvdXRzdGFuZGluZwAAAAALAAAAAAAAAAI=", "AAAABQAAAAAAAAAAAAAAEFJlY2VpdmFibGVMaXN0ZWQAAAABAAAAEXJlY2VpdmFibGVfbGlzdGVkAAAAAAAAAgAAAAAAAAACaWQAAAAAAAYAAAABAAAAAAAAAAVwcmljZQAAAAAAAAsAAAAAAAAAAg==", "AAAAAAAAAIlUaGUgYnV5ZXIgcGF5cyAocGFydCBvZikgdGhlIGN1cnJlbnQgaW5zdGFsbG1lbnQgZGlyZWN0bHksIGF0IGFueQp0aW1lLiBPdmVycGF5bWVudCBpcyBjYXBwZWQgYXQgd2hhdCBpcyBvd2VkIG9uIHRoZSBjdXJyZW50IGluc3RhbGxtZW50LgAAAAAAAANwYXkAAAAAAgAAAAAAAAACaWQAAAAAAAYAAAAAAAAABmFtb3VudAAAAAAACwAAAAEAAAPpAAAH0AAAAAdQYXltZW50AAAAAAM=", "AAAAAAAAAEdXaGF0IHRoZSBjb250cmFjdCBob2xkcyBmb3IgYHdob2AsIGZyb20gcGF5bWVudHMgdGhleSBjb3VsZG4ndCByZWNlaXZlLgAAAAAEaGVsZAAAAAEAAAAAAAAAA3dobwAAAAATAAAAAQAAAAs=", "AAAAAAAAAAAAAAAEcGxhbgAAAAEAAAAAAAAAAmlkAAAAAAAGAAAAAQAAA+kAAAfQAAAABFBsYW4AAAAD", "AAAAAAAAAAAAAAAFYWRtaW4AAAAAAAAAAAAAAQAAABM=", "AAAAAAAAAAAAAAAFYXNzZXQAAAAAAAAAAAAAAQAAABM=", "AAAAAAAAAIFQYXlzIG91dCB3aGF0IHRoaXMgY29udHJhY3QgaG9sZHMgZm9yIGB0b2AgKHBheW1lbnRzIGl0IGNvdWxkbid0CnJlY2VpdmUgZWFybGllcikuIGB0b2AgbXVzdCBiZSBhYmxlIHRvIHJlY2VpdmUgdGhlIGFzc2V0IGJ5IG5vdy4AAAAAAAAFY2xhaW0AAAAAAAABAAAAAAAAAAJ0bwAAAAAAEwAAAAEAAAPpAAAACwAAAAM=", "AAAAAAAAAAAAAAAGZmVlX3RvAAAAAAAAAAAAAQAAABM=", "AAAAAAAAAQFBbnlvbmUgY2FuIGNhbGwgdGhpcyBvbmNlIGFuIGluc3RhbGxtZW50IGlzIGR1ZS4gSXQgcHVsbHMgYXMgbXVjaCBvZgp0aGUgb3V0c3RhbmRpbmcgYW1vdW50IGFzIHRoZSBidXllcidzIGJhbGFuY2UgYW5kIGFsbG93YW5jZSBjb3ZlciBhbmQKcmVjb3JkcyB0aGUgcmVzdWx0LiBOb3RoaW5nIGhlcmUgcmV2ZXJ0cyBiZWNhdXNlIHRoZSBidXllciBjYW4ndCBwYXk6CmEgZmFpbGVkIG9yIHBhcnRpYWwgcHVsbCBpcyBhIHN0YXRlIG9mIHRoZSBwbGFuLgAAAAAAAAdjb2xsZWN0AAAAAAEAAAAAAAAAAmlkAAAAAAAGAAAAAQAAA+kAAAfQAAAAB1BheW1lbnQAAAAAAw==", "AAAAAAAAAAAAAAAHZmVlX2JwcwAAAAAAAAAAAQAAAAQ=", "AAAAAAAAAPFUaGUgYnV5ZXIgc2V0dGxlcyBldmVyeXRoaW5nIHN0aWxsIG93ZWQgaW4gb25lIHBheW1lbnQ6IHRoZSByZXN0IG9mCnRoZSBjdXJyZW50IGluc3RhbGxtZW50LCBhbnkgbGF0ZSBmZWVzIG9uIGl0LCBhbmQgZXZlcnkgaW5zdGFsbG1lbnQKbm90IHlldCBkdWUuIFRoZSBwbGFuIGNvbXBsZXRlcy4gSXQgYWxzbyB3b3JrcyBvbiBhIGRlZmF1bHRlZCBwbGFuLApmb3IgYSBidXllciB3aG8gY29tZXMgYmFjayB0byBzZXR0bGUuAAAAAAAAB3BheV9vZmYAAAAAAQAAAAAAAAACaWQAAAAAAAYAAAABAAAD6QAAB9AAAAAHUGF5bWVudAAAAAAD", "AAAAAAAAAGNPdmVyd3JpdGVzIHRoZSBmZWUgc2V0dGluZ3MuIFVzZWQgYnkgYSBgcG9zdERlcGxveWAgaG9vaywgc28gaXQgbXVzdApiZSBzYWZlIHRvIHJ1biBtb3JlIHRoYW4gb25jZS4AAAAAB3NldF9mZWUAAAAAAgAAAAAAAAAHZmVlX2JwcwAAAAAEAAAAAAAAAAZmZWVfdG8AAAAAABMAAAABAAAD6QAAAAIAAAAD", "AAAAAAAAAAAAAAAHdXBncmFkZQAAAAABAAAAAAAAAA1uZXdfd2FzbV9oYXNoAAAAAAAD7gAAACAAAAAA", "AAAAAAAAAAAAAAAHdmVyc2lvbgAAAAAAAAAAAQAAAAQ=", "AAAAAAAAAAAAAAAKcGxhbl9jb3VudAAAAAAAAAAAAAEAAAAG", "AAAAAAAAAQNUaGUgYnV5ZXIgYWNjZXB0cy4gT25lIHNpZ25hdHVyZSBjb3ZlcnMgdGhpcyBjYWxsIGFuZCB0aGUgbmVzdGVkCmBhcHByb3ZlYCB0aGF0IGxldHMgdGhpcyBjb250cmFjdCBwdWxsIHRoZSBpbnN0YWxsbWVudHMuIFRoZQphbGxvd2FuY2UgaXMgYWRkZWQgdG8gYW55IGFsbG93YW5jZSB0aGUgYnV5ZXIgYWxyZWFkeSBnYXZlIGZvciBvdGhlcgpwbGFucywgYmVjYXVzZSB0aGVyZSBpcyBvbmUgYWxsb3dhbmNlIHBlciAoYnV5ZXIsIHNwZW5kZXIpIHBhaXIuAAAAAAthY2NlcHRfcGxhbgAAAAABAAAAAAAAAAJpZAAAAAAABgAAAAEAAAPpAAAH0AAAAARQbGFuAAAAAw==", "AAAAAAAAADtUaGUgbWVyY2hhbnQgY2FuIHdpdGhkcmF3IGEgcGxhbiB0aGUgYnV5ZXIgaGFzbid0IGFjY2VwdGVkLgAAAAALY2FuY2VsX3BsYW4AAAAAAQAAAAAAAAACaWQAAAAAAAYAAAABAAAD6QAAAAIAAAAD", "AAAAAAAAAEJUaGUgbWVyY2hhbnQgb2ZmZXJzIGEgcGxhbi4gTm90aGluZyBtb3ZlcyB1bnRpbCB0aGUgYnV5ZXIgYWNjZXB0cy4AAAAAAAtjcmVhdGVfcGxhbgAAAAAIAAAAAAAAAAhtZXJjaGFudAAAABMAAAAAAAAABWJ1eWVyAAAAAAAAEwAAAAAAAAALaW5zdGFsbG1lbnQAAAAACwAAAAAAAAAFY291bnQAAAAAAAAEAAAAAAAAAAZwZXJpb2QAAAAAAAYAAAAAAAAABWdyYWNlAAAAAAAABgAAAAAAAAAIbGF0ZV9mZWUAAAALAAAAAAAAAAlmaXJzdF9kdWUAAAAAAAAGAAAAAQAAA+kAAAAGAAAAAw==", "AAAAAAAAADtgYXNzZXRgIGlzIHRoZSBTdGVsbGFyIEFzc2V0IENvbnRyYWN0IG9mIHRoZSBwYXltZW50IGFzc2V0LgAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAUAAAAAAAAABWFkbWluAAAAAAAAEwAAAAAAAAAFYXNzZXQAAAAAAAATAAAAAAAAAAdmZWVfYnBzAAAAAAQAAAAAAAAABmZlZV90bwAAAAAAEwAAAAAAAAAKbWF4X21pc3NlZAAAAAAABAAAAAA=", "AAAAAAAAAIlUaGUgaW52ZXN0b3IgcGF5cyB0aGUgYXNraW5nIHByaWNlIHRvIHRoZSBjdXJyZW50IGJlbmVmaWNpYXJ5IGFuZApyZWNlaXZlcyBldmVyeSBsYXRlciBwYXltZW50LiBPbmUgc2lnbmF0dXJlIGNvdmVycyB0aGUgbmVzdGVkIHRyYW5zZmVyLgAAAAAAAA5idXlfcmVjZWl2YWJsZQAAAAAAAgAAAAAAAAACaWQAAAAAAAYAAAAAAAAACGludmVzdG9yAAAAEwAAAAEAAAPpAAAAAgAAAAM=", "AAAAAAAAAEFUaGUgY3VycmVudCBiZW5lZmljaWFyeSBvZmZlcnMgdGhlIHJlc3Qgb2YgdGhlIHBsYW4gdG8gaW52ZXN0b3JzLgAAAAAAAA9saXN0X3JlY2VpdmFibGUAAAAAAgAAAAAAAAACaWQAAAAAAAYAAAAAAAAABXByaWNlAAAAAAAACwAAAAEAAAPpAAAAAgAAAAM=", "AAAAAAAAAAAAAAARdW5saXN0X3JlY2VpdmFibGUAAAAAAAABAAAAAAAAAAJpZAAAAAAABgAAAAEAAAPpAAAAAgAAAAM="]),
      options
    );
  }

   static deploy<T = Client>(args: { admin: string | Address; asset: string | Address; fee_bps: number; fee_to: string | Address; max_missed: number }, options: MethodOptions & Omit<ContractClientOptions, 'contractId'> & { salt?: Uint8Array; address?: string; } & ({ wasmHash: Uint8Array | string; format?: "hex" | "base64"; externalRef?: never; } | { externalRef: ExternalExecutableRef; wasmHash?: never; format?: never; })): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(args, options);
  }
  public readonly fromJson = {
    pay : this.txFromJson<Result<Payment, Error>>,  held : this.txFromJson<bigint>,  plan : this.txFromJson<Result<Plan, Error>>,  admin : this.txFromJson<string>,  asset : this.txFromJson<string>,  claim : this.txFromJson<Result<bigint, Error>>,  fee_to : this.txFromJson<string>,  collect : this.txFromJson<Result<Payment, Error>>,  fee_bps : this.txFromJson<number>,  pay_off : this.txFromJson<Result<Payment, Error>>,  set_fee : this.txFromJson<Result<null, Error>>,  upgrade : this.txFromJson<void>,  version : this.txFromJson<number>,  plan_count : this.txFromJson<bigint>,  accept_plan : this.txFromJson<Result<Plan, Error>>,  cancel_plan : this.txFromJson<Result<null, Error>>,  create_plan : this.txFromJson<Result<bigint, Error>>,  buy_receivable : this.txFromJson<Result<null, Error>>,  list_receivable : this.txFromJson<Result<null, Error>>,  unlist_receivable : this.txFromJson<Result<null, Error>>
  };

  /** @deprecated Use fromJson instead. */
  public readonly fromJSON = this.fromJson;

  /**
   * Parse a raw contract event (topics + data) into a typed {@link ContractEvent}.
   */
  parseEvent(topics: xdr.ScVal[] | string[], data: xdr.ScVal | string): ContractEvent | undefined {
    return this.spec.parseEvent(topics, data) as ContractEvent | undefined;
  }
  /**
   * Build a topics filter row for the "HeldClaimed" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  heldClaimedEventFilter(topicValues?: { to?: string | Address }): string[] {
    return this.spec.eventTopicFilter("HeldClaimed", topicValues);
  }
  /**
   * Build a topics filter row for the "PaymentHeld" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  paymentHeldEventFilter(topicValues?: { id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PaymentHeld", topicValues);
  }
  /**
   * Build a topics filter row for the "PlanCreated" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planCreatedEventFilter(topicValues?: { id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanCreated", topicValues);
  }
  /**
   * Build a topics filter row for the "PlanAccepted" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planAcceptedEventFilter(topicValues?: { id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanAccepted", topicValues);
  }
  /**
   * Build a topics filter row for the "PaymentFailed" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  paymentFailedEventFilter(topicValues?: { id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PaymentFailed", topicValues);
  }
  /**
   * Build a topics filter row for the "PlanCompleted" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planCompletedEventFilter(topicValues?: { id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanCompleted", topicValues);
  }
  /**
   * Build a topics filter row for the "PlanDefaulted" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  planDefaultedEventFilter(topicValues?: { id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PlanDefaulted", topicValues);
  }
  /**
   * Build a topics filter row for the "ReceivableSold" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  receivableSoldEventFilter(topicValues?: { id?: bigint }): string[] {
    return this.spec.eventTopicFilter("ReceivableSold", topicValues);
  }
  /**
   * Build a topics filter row for the "InstallmentLate" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  installmentLateEventFilter(topicValues?: { id?: bigint }): string[] {
    return this.spec.eventTopicFilter("InstallmentLate", topicValues);
  }
  /**
   * Build a topics filter row for the "PaymentReceived" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  paymentReceivedEventFilter(topicValues?: { id?: bigint }): string[] {
    return this.spec.eventTopicFilter("PaymentReceived", topicValues);
  }
  /**
   * Build a topics filter row for the "ReceivableListed" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  receivableListedEventFilter(topicValues?: { id?: bigint }): string[] {
    return this.spec.eventTopicFilter("ReceivableListed", topicValues);
  }
}