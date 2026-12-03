# Compliance and risk assumptions

Parcela is a testnet project. It moves no real money: BRLT is an asset we
issued on testnet as a stand-in for a BRL stablecoin. This page lists what
we assume a real deployment would need, and the risks we know about. It is
not legal advice.

## What a real deployment assumes

- **A regulated BRL asset.** Payments would use a BRL stablecoin or an
  anchor-issued BRL token. Users would move between BRL bank money and the
  token through an anchor (Stellar's SEP-24 or SEP-31 flows), and the
  anchor would identify them (SEP-12). The contract doesn't need to change:
  it takes the asset contract's ID in its constructor.
- **Know your customer, off-chain.** Merchants, buyers and investors would
  be identified by the platform or the anchor before they can create,
  accept or buy a plan. The contract only sees Stellar addresses.
- **No personal data on-chain.** Plans store addresses, amounts and dates.
  Names, tax IDs, invoices and contact details stay off-chain, because
  ledger data is public and can't be deleted. Brazil's data protection law
  (LGPD) makes that the only sensible design.
- **Consumer credit rules.** Installment sales to consumers, late fees and
  interest are regulated. In Brazil the consumer protection code limits the
  late penalty on consumer debt to 2% of the installment. The demo's late
  fee (5 BRLT on a 100 BRLT installment) is only there to make the numbers
  easy to follow. A real deployment would set `late_fee` within the legal
  limit for each plan, and show the buyer the full terms before they sign.
  Consumers also have the right to pay off early; `pay_off` settles a plan
  in one payment. Plans here carry no interest, so there is no interest
  to discount. A plan with interest built into the installments would
  need `pay_off` to reduce it proportionally.
- **Receivables sales.** Selling a plan to an investor is an assignment of
  receivables. Depending on the jurisdiction and instrument, it may have to
  be registered (in Brazil, for example, as an electronic duplicata) and
  the buyer may have to be told who to pay. We assume the platform handles
  registration and notice off-chain. On-chain, the buyer's payments go to
  the new beneficiary automatically, and the change is published as a
  `receivable_sold` event.
- **Tax** on fees, receivables sales and cross-border flows is out of
  scope.

## Risks

| Risk | What could happen | What we do about it |
|---|---|---|
| The buyer's allowance | The buyer authorizes the contract to pull up to `(installment + late fee) × count` | The amount is capped and expires (about the plan's length plus a day). The buyer can revoke it on the asset contract at any time; a collection then records a failed payment instead of taking anything. After `pay_off` the unused part stays approved until it expires; a wallet should offer to revoke it. |
| Contract upgrade | The admin can replace the code, and new code could pull buyers' remaining allowances | One admin key on testnet. Production needs a timelock and a multisig on `upgrade`, so users can revoke allowances before a change takes effect, or no upgrade at all. |
| Recipient can't receive | A beneficiary or the fee account has no BRLT trustline, or the issuer froze it, so a transfer to it fails | The buyer's payment is still taken and booked, and the part that couldn't be delivered is held in the contract under the recipient's name (`PaymentHeld` event, `held` view). The recipient calls `claim` once they can receive BRLT. This is the only case where the contract holds funds. |
| Asset controls | The issuer can freeze or claw back BRLT | A frozen buyer is treated like an empty balance: a failed attempt, not a revert. A frozen recipient's money is held for them (above). Clawback is up to the issuer and outside the contract. |
| Keeper not running | Nobody calls `collect`, so nothing is pulled and nothing is recorded | Due dates and lateness are computed from ledger time, so a late call still charges the right late fees and counts the right missed periods. The platform runs the keeper bot (`scripts/keeper.ts`); anyone else can run one too. |
| Partial transaction states | A payment half-applied on-chain | Soroban transactions are atomic, so a call either applies fully or not at all. The calls are written so that the buyer or recipient being unable to pay or receive doesn't make them fail: a missing balance becomes a failed attempt, part of a balance a partial payment, and an undeliverable transfer a held amount. Each of those is an explicit field (`outstanding`, `failed_attempts`, `missed`, `held`) and an event, so the platform can see exactly where every plan stands. |
| Default | The buyer stops paying | The plan is marked `Defaulted` after two missed periods, and the default is an event. The buyer can still settle everything with `pay_off`, which completes the plan and pays the current beneficiary. Anything beyond that is collected off-chain. There is no collateral in this version. |
| Investor risk | An investor buys a plan that later defaults | The investor sees the plan's full history (`missed`, `failed_attempts`, `total_paid`) on-chain before buying. Pricing that risk is up to them. |
| Fees and rent | Storage rent, paid by whoever triggers an extension | The platform prepays the contract's rent after deploying ([transaction-costs.md](transaction-costs.md)). |
