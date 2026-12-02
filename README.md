# Parcela

[![ci](https://github.com/BountySpaghetti/parcela/actions/workflows/ci.yml/badge.svg)](https://github.com/BountySpaghetti/parcela/actions/workflows/ci.yml)

Installment payments in a Stellar asset, for Latin American merchants.

In Brazil a lot of retail is sold *parcelado*: the customer pays in monthly
installments and the merchant waits months for the money, or sells those
future installments to a lender at a discount (*antecipação de
recebíveis*). Parcela does both on Stellar:

- A merchant offers a plan, for example 3 × 100 BRLT a month.
- The buyer accepts with one signature, which also authorizes the
  installments to be pulled from their balance.
- When an installment is due, anyone can trigger the collection. The
  money goes straight from the buyer to the merchant, minus a 1% platform
  fee. The contract never holds funds.
- The merchant can sell the remaining installments to an investor, who
  pays now and receives every later payment.

When a buyer can't pay, nothing reverts. A collection takes whatever is
available and records the rest as owed. If nothing is available it records
a failed attempt. Each period an installment stays overdue past its grace
period adds a late fee and counts as missed, and after two missed periods
the plan is marked defaulted.

Built for the [Caatinga Bounties](https://bounties.grantfox.xyz/events/caatinga-bounties)
"Payments & Real-World Assets" track. No real funds: BRLT is a testnet
asset we issued as a stand-in for a BRL stablecoin.

| | Testnet |
|---|---|
| Parcela contract | `CBPVHJKAJU7DHFZTU6BGFZ647ME6CE62B7WEPZB4NDYLGWRPRPBBICCV` |
| BRLT asset contract (SAC) | `CDZFQVUKIXTXKCPBZBSGOVGF4MLRLGBA2CNPGN4JC6LCYO5LYCJ7TNG3` |
| BRLT issuer | `GA7OCO4FUVQKRROBLNOSK3HU427UEBOHHTKETVWZACE2QV455EBWFX35` |

The contract ID comes from [`caatinga.artifacts.json`](caatinga.artifacts.json)
and the asset from [`asset.testnet.json`](asset.testnet.json).

## How it works

![money flow](docs/diagrams/money.png)

| Call | Who signs | What happens |
|---|---|---|
| `create_plan` | merchant | Stores the terms: installment, count, period, grace period, late fee, first due date |
| `accept_plan` | buyer | One signature for the plan and the nested `approve` on the BRLT asset contract, covering every installment plus late fees. Approvals for several plans add up. |
| `collect` | anyone | Once due: pulls `min(owed, balance, allowance)` with `transfer_from` into the beneficiary and the fee account. A partial pull leaves the rest owed; an empty one is logged as a failed attempt. Late fees and missed periods are worked out from ledger time. |
| `pay` | buyer | Pays part or all of the current installment directly |
| `list_receivable` / `buy_receivable` | current beneficiary / investor | The investor pays the asking price to the current beneficiary and becomes the beneficiary. One signature covers the nested `transfer`. |

![plan lifecycle](docs/diagrams/lifecycle.png)

## Testnet run

[`docs/evidence/demo.log`](docs/evidence/demo.log) is one run of
[`scripts/demo.sh`](scripts/demo.sh) against the contract above.
Installments fall due in real time, 60 seconds apart.

| Step | What happened |
|---|---|
| A1–A2 | The merchant offers 3 × 100 BRLT; the buyer accepts with one signature |
| A3 | Installment 1 is collected: 99 BRLT to the merchant, 1 to the platform |
| A4 | The merchant sells the remaining two installments to an investor for 180 BRLT |
| A5–A6 | The buyer spends most of their BRLT; only 40 is collected, 60 stays owed |
| A7 | Past the grace period with nothing left: a 5 BRLT late fee, a failed attempt, no revert |
| A8 | The buyer settles the remaining 65 BRLT directly; it goes to the investor |
| A9 | The last installment is collected and the plan completes |
| B1–B5 | A buyer with no BRLT: two failed collections, two missed periods, the plan defaults |

Over the run, the merchant received 279 BRLT (99 for the first installment
and 180 from the sale), the investor paid 180 BRLT and got 202.95 back, and
the platform earned 3.05 BRLT in fees. Balances in the log carry over from
earlier runs; these are the changes.

## Costs

A whole three-installment plan, including a receivable sale, a partial
payment and a failed collection, costs about 0.14 XLM in fees. Nearly all
of that is the 0.13 XLM rent for storing the plan. Collections cost
0.0006–0.0022 XLM. The expensive part of deploying is the code's rent,
which the platform prepays so users never pay it. The details, with every
transaction, are in [`docs/transaction-costs.md`](docs/transaction-costs.md).

## Running it

You need Node 22+, Rust with the `wasm32v1-none` target, and the Stellar
CLI.

```bash
git clone https://github.com/BountySpaghetti/parcela && cd parcela
```

```bash
npm ci
```

```bash
cargo test
```

```bash
./scripts/setup-asset.sh
```

```bash
./scripts/deploy.sh
```

```bash
./scripts/demo.sh
```

`setup-asset.sh` creates six testnet accounts, BRLT trustlines, the BRLT
asset contract and test balances. It writes the asset contract's ID to
`asset.testnet.json`, where `caatinga.config.ts` reads it. You can run it
again safely.

`deploy.sh` runs `ctg build`, uploads the code, runs `ctg estimate deploy`
and `ctg deploy`, then deploys again to check nothing is redeployed. It
then prepays 90 days of rent and finishes with `ctg status --strict`,
`ctg smoke` and `ctg doctor`. It records every fee in
`docs/evidence/deploy-fees.csv`.

`demo.sh` runs the payment story above through `ctg invoke`. It takes
about four minutes and writes each transaction's fee to
`docs/evidence/fees.csv`.

## Tests

`cargo test` runs 20 tests against the contract and a real Stellar Asset
Contract:

- **Full flow:** three installments paid on time complete the plan, with
  exact balances and fees.
- **One signature:** accepting a plan signs exactly the plan and the
  nested `approve`, and buying a receivable signs exactly the purchase and
  the nested `transfer`.
- **Who can do what:** anyone can collect, but the money only goes to the
  beneficiary. Only the buyer can accept, and only the beneficiary can
  list.
- **Payment failures:**
  - An empty balance or a revoked allowance is recorded as a failed
    attempt, not a revert.
  - A partial balance is collected, and the rest stays owed.
- **Lateness and default:**
  - A late fee is charged once per overdue period.
  - Two missed periods default the plan, and so does never paying at all.
  - Catching up on a late installment doesn't default it.
- **Edge cases:** overpayment is capped, approvals for several plans add
  up, bad terms are rejected, and only pending plans can be cancelled.

## Docs

- [`docs/transaction-costs.md`](docs/transaction-costs.md): every deploy
  and payment fee, with the rent part explained
- [`docs/compliance-and-risk.md`](docs/compliance-and-risk.md): what a real
  deployment assumes (regulated BRL asset, KYC through anchors, consumer
  credit rules, receivables registration), and the risks we know about
- [`docs/caatinga-friction-log.md`](docs/caatinga-friction-log.md): what we
  ran into with Caatinga

Contract written with soroban-sdk 27.0.6. Testnet only.

## License

MIT
