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
| The buyer's allowance | The buyer authorizes the contract to pull up to `(installment + late fee) × count` | The amount is capped and expires (about the plan's length plus a day). The buyer can revoke it on the asset contract at any time; a collection then records a failed payment instead of taking anything. |
| Contract upgrade | The admin can replace the code, and new code could pull buyers' remaining allowances | One admin key on testnet. Production needs a timelock and a multisig on `upgrade`, so users can revoke allowances before a change takes effect, or no upgrade at all. |
| Missing trustline | If a beneficiary or the fee account has no BRLT trustline, the transfer fails and the whole `collect` reverts, so the failure can't be recorded | Check trustlines before a plan is accepted or a receivable is sold (our setup script creates them). A future version could hold undeliverable payments in the contract. |
| Asset controls | If the issuer can freeze or claw back BRLT, payments to or from a frozen account fail | Use an asset whose controls are documented; treat a frozen account like a missing trustline. |
| Keeper not running | Nobody calls `collect`, so nothing is pulled and nothing is recorded | Due dates and lateness are computed from ledger time, so a late call still charges the right late fees and counts the right missed periods. The platform runs the keeper; anyone else can too. |
| Partial transaction states | A payment half-applied on-chain | Soroban transactions are atomic: if any transfer fails, the plan update is rolled back with it. The partial states that do exist (part of an installment paid, failed attempts, missed periods) are explicit fields on the plan. |
| Default | The buyer stops paying | The plan is marked `Defaulted` after two missed periods, and the default is an event. Collection after that happens off-chain. There is no collateral in this version. |
| Investor risk | An investor buys a plan that later defaults | The investor sees the plan's full history (`missed`, `failed_attempts`, `total_paid`) on-chain before buying. Pricing that risk is up to them. |
| Fees and rent | Storage rent, paid by whoever triggers an extension | The platform prepays the contract's rent after deploying ([transaction-costs.md](transaction-costs.md)). |
