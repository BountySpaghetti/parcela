#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{
        Address as _, AuthorizedFunction, AuthorizedInvocation, Events as _, Ledger, MockAuth,
        MockAuthInvoke,
    },
    token::{StellarAssetClient, TokenClient},
    Address, Env, IntoVal, Symbol,
};

const UNIT: i128 = 10_000_000; // 7 decimals, like any Stellar asset
const DAY: u64 = 86_400;
const START: u64 = 1_700_000_000;

struct T {
    env: Env,
    brl: Address,
    parcela: ParcelaClient<'static>,
    merchant: Address,
    buyer: Address,
    investor: Address,
    fee_to: Address,
}

impl T {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(START);
        let issuer = Address::generate(&env);
        let brl = env.register_stellar_asset_contract_v2(issuer).address();
        let admin = Address::generate(&env);
        let fee_to = Address::generate(&env);
        // 1% fee, default after 2 missed installments
        let id = env.register(Parcela, (admin, brl.clone(), 100u32, fee_to.clone(), 2u32));
        let t = T {
            parcela: ParcelaClient::new(&env, &id),
            merchant: Address::generate(&env),
            buyer: Address::generate(&env),
            investor: Address::generate(&env),
            fee_to,
            brl,
            env,
        };
        t.mint(&t.buyer, 1_000 * UNIT);
        t.mint(&t.investor, 1_000 * UNIT);
        t
    }

    fn mint(&self, to: &Address, amount: i128) {
        StellarAssetClient::new(&self.env, &self.brl).mint(to, &amount);
    }

    fn bal(&self, who: &Address) -> i128 {
        TokenClient::new(&self.env, &self.brl).balance(who)
    }

    /// 3 x 100 BRL, monthly, 5 days grace, 5 BRL late fee, first due in 30 days.
    fn open_plan(&self) -> u64 {
        let id = self.parcela.create_plan(
            &self.merchant,
            &self.buyer,
            &(100 * UNIT),
            &3,
            &(30 * DAY),
            &(5 * DAY),
            &(5 * UNIT),
            &(START + 30 * DAY),
        );
        self.parcela.accept_plan(&id);
        id
    }

    fn at(&self, ts: u64) {
        self.env.ledger().set_timestamp(ts);
    }

    /// Moves the buyer's balance down to `keep` (e.g. spent elsewhere).
    fn drain_buyer_to(&self, keep: i128) {
        let sink = Address::generate(&self.env);
        let b = self.bal(&self.buyer);
        TokenClient::new(&self.env, &self.brl).transfer(&self.buyer, &sink, &(b - keep));
    }
}

// ------------------------------------------------------------- happy path

#[test]
fn three_installments_paid_on_time_complete_the_plan() {
    let t = T::new();
    let id = t.open_plan();
    for n in 1..=3u64 {
        t.at(START + 30 * DAY * n);
        let p = t.parcela.collect(&id);
        assert_eq!((p.amount, p.fee), (100 * UNIT, UNIT));
    }
    let plan = t.parcela.plan(&id);
    assert_eq!(plan.status, PlanStatus::Completed);
    assert_eq!(plan.total_paid, 300 * UNIT);
    assert_eq!(t.bal(&t.merchant), 297 * UNIT);
    assert_eq!(t.bal(&t.fee_to), 3 * UNIT);
    assert_eq!(t.bal(&t.buyer), 700 * UNIT);
    assert_eq!(t.parcela.try_collect(&id), Err(Ok(Error::NotActive)));
}

#[test]
fn collect_before_the_due_date_is_refused() {
    let t = T::new();
    let id = t.open_plan();
    t.at(START + 30 * DAY - 1);
    assert_eq!(t.parcela.try_collect(&id), Err(Ok(Error::NotDue)));
}

// ---------------------------------------------------------- authorization

/// One buyer signature covers `accept_plan` and the nested `approve` on the
/// asset contract, and nothing else.
#[test]
fn accepting_signs_the_plan_and_the_allowance_in_one_tree() {
    let t = T::new();
    let id = t.parcela.create_plan(
        &t.merchant, &t.buyer, &(100 * UNIT), &3, &(30 * DAY), &(5 * DAY), &(5 * UNIT), &(START + 30 * DAY),
    );
    t.parcela.accept_plan(&id);
    let auths = t.env.auths();
    assert_eq!(auths.len(), 1);
    let (who, inv) = &auths[0];
    assert_eq!(who, &t.buyer);
    assert_eq!(
        inv.function,
        AuthorizedFunction::Contract((
            t.parcela.address.clone(),
            Symbol::new(&t.env, "accept_plan"),
            (id,).into_val(&t.env),
        ))
    );
    assert_eq!(inv.sub_invocations.len(), 1);
    match &inv.sub_invocations[0].function {
        AuthorizedFunction::Contract((c, f, _)) => {
            assert_eq!(c, &t.brl);
            assert_eq!(f, &Symbol::new(&t.env, "approve"));
        }
        _ => panic!("expected the nested approve"),
    }
    // (100 + 5 possible late fee) x 3
    assert_eq!(TokenClient::new(&t.env, &t.brl).allowance(&t.buyer, &t.parcela.address), 315 * UNIT);
}

/// Collecting needs nobody's signature: the contract is the spender.
#[test]
fn anyone_can_collect_and_the_money_only_goes_to_the_beneficiary() {
    let t = T::new();
    let id = t.open_plan();
    t.at(START + 30 * DAY);
    t.env.set_auths(&[]);
    t.parcela.collect(&id);
    assert_eq!(t.bal(&t.merchant), 99 * UNIT);
}

#[test]
fn only_the_buyer_can_accept() {
    let t = T::new();
    let id = t.parcela.create_plan(
        &t.merchant, &t.buyer, &(100 * UNIT), &3, &(30 * DAY), &(5 * DAY), &(5 * UNIT), &(START + 30 * DAY),
    );
    let attacker = Address::generate(&t.env);
    t.env.mock_auths(&[MockAuth {
        address: &attacker,
        invoke: &MockAuthInvoke {
            contract: &t.parcela.address,
            fn_name: "accept_plan",
            args: (id,).into_val(&t.env),
            sub_invokes: &[],
        },
    }]);
    assert!(t.parcela.try_accept_plan(&id).is_err());
    t.env.mock_all_auths();
    assert_eq!(t.parcela.plan(&id).status, PlanStatus::Pending);
}

#[test]
fn only_the_beneficiary_can_list_the_receivable() {
    let t = T::new();
    let id = t.open_plan();
    let stranger = Address::generate(&t.env);
    t.env.mock_auths(&[MockAuth {
        address: &stranger,
        invoke: &MockAuthInvoke {
            contract: &t.parcela.address,
            fn_name: "list_receivable",
            args: (id, 1i128).into_val(&t.env),
            sub_invokes: &[],
        },
    }]);
    assert!(t.parcela.try_list_receivable(&id, &1).is_err());
}

// ------------------------------------------------- failed and partial pulls

/// No balance: the attempt is recorded and the call succeeds. Nothing reverts.
#[test]
fn an_empty_balance_records_a_failed_attempt_instead_of_reverting() {
    let t = T::new();
    let id = t.open_plan();
    t.drain_buyer_to(0);
    t.at(START + 30 * DAY);
    let p = t.parcela.collect(&id);
    let events = std::format!("{:?}", t.env.events().all().filter_by_contract(&t.parcela.address));
    assert!(events.contains("payment_failed"), "the failure is published as an event");
    assert_eq!((p.amount, p.outstanding, p.status), (0, 100 * UNIT, PlanStatus::Active));
    let plan = t.parcela.plan(&id);
    assert_eq!((plan.failed_attempts, plan.missed), (1, 0));
}

/// Part of the balance: the part is collected and the rest stays owed.
#[test]
fn a_partial_balance_is_collected_and_the_rest_stays_owed() {
    let t = T::new();
    let id = t.open_plan();
    t.drain_buyer_to(40 * UNIT);
    t.at(START + 30 * DAY);
    let p = t.parcela.collect(&id);
    assert_eq!((p.amount, p.outstanding, p.paid), (40 * UNIT, 60 * UNIT, 0));

    t.mint(&t.buyer, 500 * UNIT);
    let p = t.parcela.collect(&id);
    assert_eq!((p.amount, p.outstanding, p.paid), (60 * UNIT, 100 * UNIT, 1));
    assert_eq!(t.parcela.plan(&id).due_at, START + 60 * DAY);
}

/// The buyer revokes the allowance on the asset contract directly.
#[test]
fn a_revoked_allowance_is_a_failed_payment_not_a_revert() {
    let t = T::new();
    let id = t.open_plan();
    TokenClient::new(&t.env, &t.brl).approve(&t.buyer, &t.parcela.address, &0, &0);
    t.at(START + 30 * DAY);
    let p = t.parcela.collect(&id);
    assert_eq!(p.amount, 0);
    assert_eq!(t.parcela.plan(&id).failed_attempts, 1);
}

#[test]
fn late_fee_is_charged_once_per_overdue_period() {
    let t = T::new();
    let id = t.open_plan();
    t.drain_buyer_to(0);
    t.at(START + 30 * DAY + 5 * DAY + 1);
    t.parcela.collect(&id);
    t.parcela.collect(&id);
    let plan = t.parcela.plan(&id);
    assert_eq!((plan.outstanding, plan.missed, plan.failed_attempts), (105 * UNIT, 1, 2));

    t.mint(&t.buyer, 200 * UNIT);
    let p = t.parcela.collect(&id);
    assert_eq!((p.amount, p.paid, p.status), (105 * UNIT, 1, PlanStatus::Active));
}

#[test]
fn two_missed_installments_default_the_plan() {
    let t = T::new();
    let id = t.open_plan();
    t.drain_buyer_to(0);
    t.at(START + 35 * DAY + 1);
    assert_eq!(t.parcela.collect(&id).status, PlanStatus::Active);

    // Pays the first one late, then misses the second.
    t.mint(&t.buyer, 105 * UNIT);
    assert_eq!(t.parcela.collect(&id).paid, 1);
    t.at(START + 65 * DAY + 1);
    let p = t.parcela.collect(&id);
    assert_eq!(p.status, PlanStatus::Defaulted);
    assert_eq!(t.parcela.plan(&id).missed, 2);
    assert_eq!(t.parcela.try_collect(&id), Err(Ok(Error::NotActive)));
}

/// A buyer who never pays defaults too: each period overdue counts as missed.
#[test]
fn a_buyer_who_never_pays_defaults_after_two_overdue_periods() {
    let t = T::new();
    let id = t.open_plan();
    t.drain_buyer_to(0);
    t.at(START + 35 * DAY + 1);
    let p = t.parcela.collect(&id);
    assert_eq!((p.outstanding, p.status), (105 * UNIT, PlanStatus::Active));
    t.at(START + 65 * DAY + 1);
    let p = t.parcela.collect(&id);
    assert_eq!((p.outstanding, p.status), (110 * UNIT, PlanStatus::Defaulted));
    assert_eq!(t.parcela.plan(&id).missed, 2);
}

#[test]
fn catching_up_on_a_late_installment_does_not_default() {
    let t = T::new();
    let id = t.open_plan();
    t.drain_buyer_to(0);
    t.at(START + 35 * DAY + 1);
    t.parcela.collect(&id); // missed = 1
    t.at(START + 50 * DAY);
    t.mint(&t.buyer, 500 * UNIT);
    // Pays the late first installment (100 + 5) before a second period passes.
    let p = t.parcela.collect(&id);
    assert_eq!((p.amount, p.paid, p.status), (105 * UNIT, 1, PlanStatus::Active));
}

#[test]
fn the_buyer_can_pay_directly_and_overpayment_is_capped() {
    let t = T::new();
    let id = t.open_plan();
    let p = t.parcela.pay(&id, &(30 * UNIT));
    assert_eq!((p.amount, p.outstanding), (30 * UNIT, 70 * UNIT));
    let p = t.parcela.pay(&id, &(500 * UNIT));
    assert_eq!((p.amount, p.paid), (70 * UNIT, 1));
    assert_eq!(t.bal(&t.merchant), 99 * UNIT);
}

// ------------------------------------------------------------ receivables

#[test]
fn an_investor_buys_the_receivable_and_receives_later_installments() {
    let t = T::new();
    let id = t.open_plan();
    t.at(START + 30 * DAY);
    t.parcela.collect(&id); // first installment goes to the merchant

    t.parcela.list_receivable(&id, &(180 * UNIT));
    t.parcela.buy_receivable(&id, &t.investor);
    assert_eq!(t.bal(&t.merchant), 99 * UNIT + 180 * UNIT);
    assert_eq!(t.parcela.plan(&id).beneficiary, t.investor);

    t.at(START + 60 * DAY);
    t.parcela.collect(&id);
    t.at(START + 90 * DAY);
    t.parcela.collect(&id);
    // paid 180, gets 2 x 99 = 198
    assert_eq!(t.bal(&t.investor), 1_000 * UNIT - 180 * UNIT + 198 * UNIT);
    assert_eq!(t.bal(&t.merchant), 279 * UNIT);
}

#[test]
fn buying_signs_the_purchase_and_the_payment_in_one_tree() {
    let t = T::new();
    let id = t.open_plan();
    t.parcela.list_receivable(&id, &(250 * UNIT));
    t.parcela.buy_receivable(&id, &t.investor);
    assert_eq!(
        t.env.auths(),
        std::vec![(
            t.investor.clone(),
            AuthorizedInvocation {
                function: AuthorizedFunction::Contract((
                    t.parcela.address.clone(),
                    Symbol::new(&t.env, "buy_receivable"),
                    (id, t.investor.clone()).into_val(&t.env),
                )),
                sub_invocations: std::vec![AuthorizedInvocation {
                    function: AuthorizedFunction::Contract((
                        t.brl.clone(),
                        Symbol::new(&t.env, "transfer"),
                        (t.investor.clone(), t.merchant.clone(), 250 * UNIT).into_val(&t.env),
                    )),
                    sub_invocations: std::vec![],
                }],
            }
        )]
    );
}

#[test]
fn an_unlisted_receivable_cannot_be_bought() {
    let t = T::new();
    let id = t.open_plan();
    assert_eq!(t.parcela.try_buy_receivable(&id, &t.investor), Err(Ok(Error::NotListed)));
    t.parcela.list_receivable(&id, &(10 * UNIT));
    t.parcela.unlist_receivable(&id);
    assert_eq!(t.parcela.try_buy_receivable(&id, &t.investor), Err(Ok(Error::NotListed)));
}

// ----------------------------------------------------------------- other

#[test]
fn allowances_for_several_plans_add_up() {
    let t = T::new();
    t.open_plan();
    t.open_plan();
    assert_eq!(TokenClient::new(&t.env, &t.brl).allowance(&t.buyer, &t.parcela.address), 630 * UNIT);
}

#[test]
fn bad_terms_are_rejected() {
    let t = T::new();
    let bad = |installment: i128, count: u32, period: u64, grace: u64| {
        t.parcela.try_create_plan(&t.merchant, &t.buyer, &installment, &count, &period, &grace, &0, &START)
    };
    assert_eq!(bad(0, 3, DAY, 0), Err(Ok(Error::InvalidTerms)));
    assert_eq!(bad(UNIT, 0, DAY, 0), Err(Ok(Error::InvalidTerms)));
    assert_eq!(bad(UNIT, 3, DAY, DAY), Err(Ok(Error::InvalidTerms)));
}

#[test]
fn a_pending_plan_can_be_cancelled_but_not_an_active_one() {
    let t = T::new();
    let id = t.parcela.create_plan(
        &t.merchant, &t.buyer, &UNIT, &1, &DAY, &0, &0, &START,
    );
    t.parcela.cancel_plan(&id);
    assert_eq!(t.parcela.plan(&id).status, PlanStatus::Cancelled);
    assert_eq!(t.parcela.try_accept_plan(&id), Err(Ok(Error::NotPending)));
    let id2 = t.open_plan();
    assert_eq!(t.parcela.try_cancel_plan(&id2), Err(Ok(Error::NotPending)));
}
