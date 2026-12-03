#![no_std]
//! Parcela: installment payments in a Stellar asset, with sellable receivables.
//!
//! A merchant offers a plan (N installments of a fixed amount). The buyer
//! accepts it with one signature, which also approves this contract to pull
//! the installments from the buyer's balance of the asset (through its
//! Stellar Asset Contract). Anyone can then call `collect` once an
//! installment is due; the money goes straight from the buyer to the plan's
//! beneficiary, minus a platform fee.
//!
//! A pull that can't be completed is recorded, not reverted: if the buyer
//! has nothing available the attempt is logged, if they have part of it the
//! part is collected, and once the grace period passes a late fee is added
//! and the installment counts as missed. After `max_missed` missed
//! installments the plan is marked defaulted.
//!
//! The receiving side can fail too: a beneficiary without a trustline for
//! the asset, or one the issuer has frozen. Then the payment is still taken
//! from the buyer and booked, but held in this contract under the
//! recipient's name until they `claim` it. That is the only time the
//! contract holds funds.
//!
//! The merchant can sell the rest of a plan to an investor (receivables
//! financing): the investor pays the asking price and becomes the
//! beneficiary of every later payment.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype,
    token::{StellarAssetClient, TokenClient},
    Address, BytesN, Env,
};

pub const CONTRACT_VERSION: u32 = 2;
pub const BPS: i128 = 10_000;
/// Rough ledgers per second on Stellar (5 s ledgers); used to size the
/// allowance expiry from the plan's duration.
const SECONDS_PER_LEDGER: u64 = 5;

const DAY_IN_LEDGERS: u32 = 17_280;
const INSTANCE_TTL: u32 = 30 * DAY_IN_LEDGERS;
const PLAN_TTL: u32 = 60 * DAY_IN_LEDGERS;

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PlanStatus {
    /// Created by the merchant, waiting for the buyer to accept.
    Pending,
    Active,
    Completed,
    Defaulted,
    Cancelled,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Plan {
    pub merchant: Address,
    pub buyer: Address,
    /// Who receives payments: the merchant, or an investor who bought the plan.
    pub beneficiary: Address,
    pub installment: i128,
    pub count: u32,
    /// Seconds between due dates.
    pub period: u64,
    /// Seconds after a due date before the installment counts as missed.
    pub grace: u64,
    /// Added to the current installment for each period it stays unpaid
    /// past its grace period.
    pub late_fee: i128,
    pub status: PlanStatus,
    /// Installments fully paid.
    pub paid: u32,
    /// When the current installment is due.
    pub due_at: u64,
    /// Still owed on the current installment, including any late fee.
    pub outstanding: i128,
    /// Periods the current installment has been overdue (past grace).
    pub late_periods: u32,
    /// Overdue periods over the life of the plan.
    pub missed: u32,
    /// Collection attempts that found nothing to take.
    pub failed_attempts: u32,
    pub total_paid: i128,
    /// Asking price while the merchant (or current owner) offers the plan
    /// to investors.
    pub listed_price: Option<i128>,
}

/// Result of a `collect` or `pay` call.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Payment {
    pub amount: i128,
    pub fee: i128,
    pub outstanding: i128,
    pub paid: u32,
    pub status: PlanStatus,
}

#[contracttype]
pub enum DataKey {
    Admin,
    Asset,
    FeeBps,
    FeeTo,
    MaxMissed,
    NextId,
    Plan(u64),
    /// Payments that couldn't be delivered to this address, waiting for `claim`.
    Held(Address),
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    PlanNotFound = 1,
    InvalidTerms = 2,
    NotPending = 3,
    NotActive = 4,
    NotDue = 5,
    InvalidAmount = 6,
    NotListed = 7,
    InvalidConfig = 8,
    NothingHeld = 9,
}

#[contractevent]
pub struct PlanCreated {
    #[topic]
    pub id: u64,
    pub merchant: Address,
    pub buyer: Address,
    pub installment: i128,
    pub count: u32,
}

#[contractevent]
pub struct PlanAccepted {
    #[topic]
    pub id: u64,
    pub allowance: i128,
    pub allowance_until_ledger: u32,
}

#[contractevent]
pub struct PaymentReceived {
    #[topic]
    pub id: u64,
    pub to: Address,
    pub amount: i128,
    pub fee: i128,
    pub outstanding: i128,
}

#[contractevent]
pub struct PaymentFailed {
    #[topic]
    pub id: u64,
    pub owed: i128,
    pub balance: i128,
    pub allowance: i128,
}

/// A payment was taken from the buyer but `to` couldn't receive it (no
/// trustline, or frozen), so the contract holds it until `to` claims it.
#[contractevent]
pub struct PaymentHeld {
    #[topic]
    pub id: u64,
    pub to: Address,
    pub amount: i128,
}

#[contractevent]
pub struct HeldClaimed {
    #[topic]
    pub to: Address,
    pub amount: i128,
}

#[contractevent]
pub struct InstallmentLate {
    #[topic]
    pub id: u64,
    pub late_fee: i128,
    pub missed: u32,
}

#[contractevent]
pub struct PlanCompleted {
    #[topic]
    pub id: u64,
    pub total_paid: i128,
}

#[contractevent]
pub struct PlanDefaulted {
    #[topic]
    pub id: u64,
    pub paid: u32,
    pub total_paid: i128,
}

#[contractevent]
pub struct ReceivableListed {
    #[topic]
    pub id: u64,
    pub price: i128,
}

#[contractevent]
pub struct ReceivableSold {
    #[topic]
    pub id: u64,
    pub seller: Address,
    pub investor: Address,
    pub price: i128,
}

#[contract]
pub struct Parcela;

fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL - DAY_IN_LEDGERS, INSTANCE_TTL);
}

fn load(env: &Env, id: u64) -> Result<Plan, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::Plan(id))
        .ok_or(Error::PlanNotFound)
}

fn store(env: &Env, id: u64, plan: &Plan) {
    let key = DataKey::Plan(id);
    env.storage().persistent().set(&key, plan);
    env.storage()
        .persistent()
        .extend_ttl(&key, PLAN_TTL - DAY_IN_LEDGERS, PLAN_TTL);
}

fn asset(env: &Env) -> TokenClient<'_> {
    let asset: Address = env.storage().instance().get(&DataKey::Asset).unwrap();
    TokenClient::new(env, &asset)
}

fn fee_bps(env: &Env) -> i128 {
    env.storage()
        .instance()
        .get::<_, u32>(&DataKey::FeeBps)
        .unwrap() as i128
}

fn add_held(env: &Env, to: &Address, amount: i128) {
    let key = DataKey::Held(to.clone());
    let held: i128 = env.storage().persistent().get(&key).unwrap_or(0);
    env.storage().persistent().set(&key, &(held + amount));
    env.storage()
        .persistent()
        .extend_ttl(&key, PLAN_TTL - DAY_IN_LEDGERS, PLAN_TTL);
}

/// Moves `amount` from the buyer to `to`. If `to` can't receive it (no
/// trustline, frozen by the issuer), the money goes to this contract
/// instead and is held for `to`. With `pull` the contract spends the
/// buyer's allowance; otherwise the buyer has authorized the call.
fn deliver(
    env: &Env,
    id: u64,
    token: &TokenClient,
    from: &Address,
    to: &Address,
    amount: i128,
    pull: bool,
) {
    if amount <= 0 {
        return;
    }
    let me = env.current_contract_address();
    let sent = if pull {
        token.try_transfer_from(&me, from, to, &amount).is_ok()
    } else {
        token.try_transfer(from, to, &amount).is_ok()
    };
    if !sent {
        if pull {
            token.transfer_from(&me, from, &me, &amount);
        } else {
            token.transfer(from, &me, &amount);
        }
        add_held(env, to, amount);
        PaymentHeld {
            id,
            to: to.clone(),
            amount,
        }
        .publish(env);
    }
}

/// What the buyer can actually spend: zero if their balance can't be read
/// (no trustline) or the issuer has frozen them. Then a collection records
/// a failed attempt instead of reverting.
fn spendable(env: &Env, token: &TokenClient, who: &Address) -> i128 {
    let sac = StellarAssetClient::new(env, &token.address);
    if !matches!(sac.try_authorized(who), Ok(Ok(true))) {
        return 0;
    }
    match token.try_balance(who) {
        Ok(Ok(b)) => b,
        _ => 0,
    }
}

/// Counts every period the current installment has been overdue (past its
/// grace period) and adds a late fee for each new one. A buyer who stops
/// paying keeps falling further behind, so the plan eventually defaults
/// even though the due date only moves when an installment is paid.
fn apply_lateness(env: &Env, id: u64, plan: &mut Plan) {
    let now = env.ledger().timestamp();
    let late_from = plan.due_at + plan.grace;
    if now <= late_from {
        return;
    }
    let overdue = 1 + ((now - late_from) / plan.period) as u32;
    if overdue > plan.late_periods {
        let new = overdue - plan.late_periods;
        plan.late_periods = overdue;
        plan.outstanding += plan.late_fee * new as i128;
        plan.missed += new;
        InstallmentLate {
            id,
            late_fee: plan.late_fee * new as i128,
            missed: plan.missed,
        }
        .publish(env);
    }
}

fn check_default(env: &Env, id: u64, plan: &mut Plan) {
    let max_missed: u32 = env.storage().instance().get(&DataKey::MaxMissed).unwrap();
    // Only while the current installment is itself overdue: catching up on a
    // late installment never triggers a default.
    if plan.status == PlanStatus::Active
        && plan.late_periods > 0
        && plan.outstanding > 0
        && plan.missed >= max_missed
    {
        plan.status = PlanStatus::Defaulted;
        plan.listed_price = None;
        PlanDefaulted {
            id,
            paid: plan.paid,
            total_paid: plan.total_paid,
        }
        .publish(env);
    }
}

/// Books `amount` against the current installment and moves on to the next
/// one when it's fully paid.
fn book(env: &Env, id: u64, plan: &mut Plan, amount: i128) {
    plan.outstanding -= amount;
    plan.total_paid += amount;
    if plan.outstanding == 0 {
        plan.paid += 1;
        if plan.paid == plan.count {
            plan.status = PlanStatus::Completed;
            plan.listed_price = None;
            PlanCompleted {
                id,
                total_paid: plan.total_paid,
            }
            .publish(env);
        } else {
            plan.due_at += plan.period;
            plan.outstanding = plan.installment;
            plan.late_periods = 0;
        }
    }
}

/// Sends a payment the buyer made directly (`pay`, `pay_off`).
fn send_direct(env: &Env, id: u64, plan: &Plan, amount: i128, fee: i128) {
    let token = asset(env);
    let fee_to: Address = env.storage().instance().get(&DataKey::FeeTo).unwrap();
    deliver(env, id, &token, &plan.buyer, &fee_to, fee, false);
    deliver(
        env,
        id,
        &token,
        &plan.buyer,
        &plan.beneficiary,
        amount - fee,
        false,
    );
    PaymentReceived {
        id,
        to: plan.beneficiary.clone(),
        amount,
        fee,
        outstanding: plan.outstanding,
    }
    .publish(env);
}

#[contractimpl]
impl Parcela {
    /// `asset` is the Stellar Asset Contract of the payment asset.
    pub fn __constructor(
        env: Env,
        admin: Address,
        asset: Address,
        fee_bps: u32,
        fee_to: Address,
        max_missed: u32,
    ) {
        if fee_bps > 1_000 || max_missed == 0 {
            panic!("fee_bps must be <= 1000 and max_missed > 0");
        }
        let s = env.storage().instance();
        s.set(&DataKey::Admin, &admin);
        s.set(&DataKey::Asset, &asset);
        s.set(&DataKey::FeeBps, &fee_bps);
        s.set(&DataKey::FeeTo, &fee_to);
        s.set(&DataKey::MaxMissed, &max_missed);
        s.set(&DataKey::NextId, &0u64);
    }

    // ---- plans ----

    /// The merchant offers a plan. Nothing moves until the buyer accepts.
    #[allow(clippy::too_many_arguments)]
    pub fn create_plan(
        env: Env,
        merchant: Address,
        buyer: Address,
        installment: i128,
        count: u32,
        period: u64,
        grace: u64,
        late_fee: i128,
        first_due: u64,
    ) -> Result<u64, Error> {
        merchant.require_auth();
        bump_instance(&env);
        if installment <= 0
            || count == 0
            || count > 60
            || period == 0
            || grace >= period
            || late_fee < 0
            || merchant == buyer
        {
            return Err(Error::InvalidTerms);
        }
        let id: u64 = env.storage().instance().get(&DataKey::NextId).unwrap();
        env.storage().instance().set(&DataKey::NextId, &(id + 1));
        let plan = Plan {
            merchant: merchant.clone(),
            buyer: buyer.clone(),
            beneficiary: merchant.clone(),
            installment,
            count,
            period,
            grace,
            late_fee,
            status: PlanStatus::Pending,
            paid: 0,
            due_at: first_due.max(env.ledger().timestamp()),
            outstanding: installment,
            late_periods: 0,
            missed: 0,
            failed_attempts: 0,
            total_paid: 0,
            listed_price: None,
        };
        store(&env, id, &plan);
        PlanCreated {
            id,
            merchant,
            buyer,
            installment,
            count,
        }
        .publish(&env);
        Ok(id)
    }

    /// The buyer accepts. One signature covers this call and the nested
    /// `approve` that lets this contract pull the installments. The
    /// allowance is added to any allowance the buyer already gave for other
    /// plans, because there is one allowance per (buyer, spender) pair.
    pub fn accept_plan(env: Env, id: u64) -> Result<Plan, Error> {
        bump_instance(&env);
        let mut plan = load(&env, id)?;
        plan.buyer.require_auth();
        if plan.status != PlanStatus::Pending {
            return Err(Error::NotPending);
        }
        plan.status = PlanStatus::Active;
        store(&env, id, &plan);

        let token = asset(&env);
        let me = env.current_contract_address();
        let needed = (plan.installment + plan.late_fee) * plan.count as i128;
        let allowance = token.allowance(&plan.buyer, &me) + needed;
        let now = env.ledger().timestamp();
        let duration =
            plan.due_at.saturating_sub(now) + plan.period * plan.count as u64 + plan.grace;
        let ledgers = (duration / SECONDS_PER_LEDGER) as u32 + DAY_IN_LEDGERS;
        let until = env.ledger().sequence() + ledgers.min(env.storage().max_ttl() - 1);
        token.approve(&plan.buyer, &me, &allowance, &until);
        PlanAccepted {
            id,
            allowance,
            allowance_until_ledger: until,
        }
        .publish(&env);
        Ok(plan)
    }

    /// The merchant can withdraw a plan the buyer hasn't accepted.
    pub fn cancel_plan(env: Env, id: u64) -> Result<(), Error> {
        let mut plan = load(&env, id)?;
        plan.merchant.require_auth();
        if plan.status != PlanStatus::Pending {
            return Err(Error::NotPending);
        }
        plan.status = PlanStatus::Cancelled;
        store(&env, id, &plan);
        Ok(())
    }

    /// Anyone can call this once an installment is due. It pulls as much of
    /// the outstanding amount as the buyer's balance and allowance cover and
    /// records the result. Nothing here reverts because the buyer can't pay:
    /// a failed or partial pull is a state of the plan.
    pub fn collect(env: Env, id: u64) -> Result<Payment, Error> {
        bump_instance(&env);
        let mut plan = load(&env, id)?;
        if plan.status != PlanStatus::Active {
            return Err(Error::NotActive);
        }
        if env.ledger().timestamp() < plan.due_at {
            return Err(Error::NotDue);
        }
        apply_lateness(&env, id, &mut plan);

        let token = asset(&env);
        let me = env.current_contract_address();
        let balance = spendable(&env, &token, &plan.buyer);
        let allowance = token.allowance(&plan.buyer, &me);
        let amount = plan.outstanding.min(balance).min(allowance).max(0);

        let mut fee = 0;
        if amount == 0 {
            plan.failed_attempts += 1;
            PaymentFailed {
                id,
                owed: plan.outstanding,
                balance,
                allowance,
            }
            .publish(&env);
        } else {
            fee = amount * fee_bps(&env) / BPS;
            book(&env, id, &mut plan, amount);
        }
        check_default(&env, id, &mut plan);
        store(&env, id, &plan);

        // Effects are stored; now move the money. The contract is the
        // spender, so `transfer_from` needs no further signature.
        if amount > 0 {
            let fee_to: Address = env.storage().instance().get(&DataKey::FeeTo).unwrap();
            deliver(&env, id, &token, &plan.buyer, &fee_to, fee, true);
            deliver(
                &env,
                id,
                &token,
                &plan.buyer,
                &plan.beneficiary,
                amount - fee,
                true,
            );
            PaymentReceived {
                id,
                to: plan.beneficiary.clone(),
                amount,
                fee,
                outstanding: plan.outstanding,
            }
            .publish(&env);
        }
        Ok(Payment {
            amount,
            fee,
            outstanding: plan.outstanding,
            paid: plan.paid,
            status: plan.status,
        })
    }

    /// The buyer pays (part of) the current installment directly, at any
    /// time. Overpayment is capped at what is owed on the current installment.
    pub fn pay(env: Env, id: u64, amount: i128) -> Result<Payment, Error> {
        bump_instance(&env);
        let mut plan = load(&env, id)?;
        plan.buyer.require_auth();
        if plan.status != PlanStatus::Active {
            return Err(Error::NotActive);
        }
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        apply_lateness(&env, id, &mut plan);
        let amount = amount.min(plan.outstanding);
        let fee = amount * fee_bps(&env) / BPS;
        book(&env, id, &mut plan, amount);
        check_default(&env, id, &mut plan);
        store(&env, id, &plan);

        send_direct(&env, id, &plan, amount, fee);
        Ok(Payment {
            amount,
            fee,
            outstanding: plan.outstanding,
            paid: plan.paid,
            status: plan.status,
        })
    }

    /// The buyer settles everything still owed in one payment: the rest of
    /// the current installment, any late fees on it, and every installment
    /// not yet due. The plan completes. It also works on a defaulted plan,
    /// for a buyer who comes back to settle.
    pub fn pay_off(env: Env, id: u64) -> Result<Payment, Error> {
        bump_instance(&env);
        let mut plan = load(&env, id)?;
        plan.buyer.require_auth();
        if plan.status != PlanStatus::Active && plan.status != PlanStatus::Defaulted {
            return Err(Error::NotActive);
        }
        if plan.status == PlanStatus::Active {
            apply_lateness(&env, id, &mut plan);
        }
        let later = plan.installment * (plan.count - plan.paid - 1) as i128;
        let amount = plan.outstanding + later;
        let fee = amount * fee_bps(&env) / BPS;
        plan.outstanding = 0;
        plan.total_paid += amount;
        plan.paid = plan.count;
        plan.status = PlanStatus::Completed;
        plan.listed_price = None;
        store(&env, id, &plan);
        send_direct(&env, id, &plan, amount, fee);
        PlanCompleted {
            id,
            total_paid: plan.total_paid,
        }
        .publish(&env);
        Ok(Payment {
            amount,
            fee,
            outstanding: 0,
            paid: plan.paid,
            status: plan.status,
        })
    }

    /// Pays out what this contract holds for `to` (payments it couldn't
    /// receive earlier). `to` must be able to receive the asset by now.
    pub fn claim(env: Env, to: Address) -> Result<i128, Error> {
        to.require_auth();
        bump_instance(&env);
        let key = DataKey::Held(to.clone());
        let amount: i128 = env.storage().persistent().get(&key).unwrap_or(0);
        if amount <= 0 {
            return Err(Error::NothingHeld);
        }
        env.storage().persistent().remove(&key);
        asset(&env).transfer(&env.current_contract_address(), &to, &amount);
        HeldClaimed { to, amount }.publish(&env);
        Ok(amount)
    }

    // ---- receivables ----

    /// The current beneficiary offers the rest of the plan to investors.
    pub fn list_receivable(env: Env, id: u64, price: i128) -> Result<(), Error> {
        let mut plan = load(&env, id)?;
        plan.beneficiary.require_auth();
        if plan.status != PlanStatus::Active {
            return Err(Error::NotActive);
        }
        if price <= 0 {
            return Err(Error::InvalidAmount);
        }
        plan.listed_price = Some(price);
        store(&env, id, &plan);
        ReceivableListed { id, price }.publish(&env);
        Ok(())
    }

    pub fn unlist_receivable(env: Env, id: u64) -> Result<(), Error> {
        let mut plan = load(&env, id)?;
        plan.beneficiary.require_auth();
        plan.listed_price = None;
        store(&env, id, &plan);
        Ok(())
    }

    /// The investor pays the asking price to the current beneficiary and
    /// receives every later payment. One signature covers the nested transfer.
    pub fn buy_receivable(env: Env, id: u64, investor: Address) -> Result<(), Error> {
        investor.require_auth();
        bump_instance(&env);
        let mut plan = load(&env, id)?;
        if plan.status != PlanStatus::Active {
            return Err(Error::NotActive);
        }
        let price = plan.listed_price.ok_or(Error::NotListed)?;
        let seller = plan.beneficiary.clone();
        plan.beneficiary = investor.clone();
        plan.listed_price = None;
        store(&env, id, &plan);
        asset(&env).transfer(&investor, &seller, &price);
        ReceivableSold {
            id,
            seller,
            investor,
            price,
        }
        .publish(&env);
        Ok(())
    }

    // ---- views ----

    /// What the contract holds for `who`, from payments they couldn't receive.
    pub fn held(env: Env, who: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&DataKey::Held(who))
            .unwrap_or(0)
    }

    pub fn plan(env: Env, id: u64) -> Result<Plan, Error> {
        load(&env, id)
    }

    pub fn plan_count(env: Env) -> u64 {
        env.storage().instance().get(&DataKey::NextId).unwrap()
    }

    pub fn asset(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Asset).unwrap()
    }

    pub fn fee_bps(env: Env) -> u32 {
        env.storage().instance().get(&DataKey::FeeBps).unwrap()
    }

    pub fn fee_to(env: Env) -> Address {
        env.storage().instance().get(&DataKey::FeeTo).unwrap()
    }

    pub fn admin(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Admin).unwrap()
    }

    pub fn version(_env: Env) -> u32 {
        CONTRACT_VERSION
    }

    // ---- admin ----

    /// Overwrites the fee settings. Used by a `postDeploy` hook, so it must
    /// be safe to run more than once.
    pub fn set_fee(env: Env, fee_bps: u32, fee_to: Address) -> Result<(), Error> {
        Self::admin(env.clone()).require_auth();
        if fee_bps > 1_000 {
            return Err(Error::InvalidConfig);
        }
        env.storage().instance().set(&DataKey::FeeBps, &fee_bps);
        env.storage().instance().set(&DataKey::FeeTo, &fee_to);
        Ok(())
    }

    pub fn upgrade(env: Env, new_wasm_hash: BytesN<32>) {
        Self::admin(env.clone()).require_auth();
        env.deployer().update_current_contract_wasm(new_wasm_hash);
    }
}

#[cfg(test)]
mod test;
