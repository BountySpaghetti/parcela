# Transaction costs

All numbers are real testnet fees: what each transaction was charged, read
back from Horizon (`fee_charged`) or from RPC by the keeper bot, plus
Caatinga's `ctg estimate deploy`. 1 XLM = 10,000,000 stroops. The raw data
is in [`evidence/deploy-fees-first-upload.csv`](evidence/deploy-fees-first-upload.csv),
[`evidence/deploy-fees.csv`](evidence/deploy-fees.csv) and
[`evidence/fees.csv`](evidence/fees.csv), produced by `scripts/deploy.sh`
and `scripts/demo.sh`.

Short version: a whole three-installment plan, including a receivable sale,
a partial payment and a failed collection, cost about 0.144 XLM in fees,
and 0.13 XLM of that is the rent for storing the plan for 60 days.
Deploying is cheap; keeping the contract's code alive is not.

## Deployment (paid by the platform)

We deployed the current code twice. The first deploy uploaded the code
and paid for keeping it alive. The second, which is the contract in the
README, found the code already on-chain and only created a new instance.

| Step | First deploy (stroops) | Second deploy (stroops) |
|---|---:|---:|
| `ctg estimate deploy parcela` (creating the contract) | 116,136 (estimate) | 116,234 (estimate) |
| Upload the WASM | 36,139,465 (3.61 XLM) | skipped, already uploaded |
| `ctg deploy` (create the contract) | 97,333 | 97,418 |
| Extend the contract instance to 90 days | 1,090,142 | 1,091,147 |
| Extend the contract code to 90 days | 427,582,857 (42.76 XLM) | 43,047 (already extended) |

- `ctg estimate deploy` was 19% above what creating the contract actually
  cost.
- The estimate only covers creating the contract. It doesn't include
  uploading the code (3.6 XLM) or the rent that keeps code and instance
  alive (about 42.9 XLM for 90 days), which together are over 99% of the
  cost of a first deploy. It also only works once the code is uploaded
  ([friction log](caatinga-friction-log.md), items 1 and 2).
- Rent depends on how much is stored and for how long. The code is about
  26 KB, so it's the expensive part. Contracts that share the same code
  hash share this cost, which is why the second deploy cost 0.12 XLM in
  total.

### Why the platform prepays rent

In our first deployment of an earlier version we didn't prepay. The first
user call afterwards, a merchant creating a plan, was charged 10.66 XLM.
Decoding that transaction's metadata shows 106,576,386 stroops of it was
rent: the contract extended its own instance and code TTL during the call,
and the caller paid for it. A merchant shouldn't pay for the platform's
infrastructure, so `scripts/deploy.sh` now extends the instance and code
by 90 days right after deploying. After that, creating a plan costs
0.13 XLM (below).

## Payments (per plan)

From one run of `scripts/demo.sh` (plan 0 is plan A, 1 is B, 2 is C):

| Step | Call | Paid by | Fee (stroops) | XLM |
|---|---|---|---:|---:|
| A1 | `create_plan` | merchant | 1,314,544 | 0.1315 |
| A2 | `accept_plan` (+ nested `approve`) | buyer | 14,361 | 0.0014 |
| A3 | `collect`, full installment | keeper | 14,741 | 0.0015 |
| A4a | `list_receivable` | merchant | 32,943 | 0.0033 |
| A4b | `buy_receivable` (+ nested `transfer`) | investor | 10,164 | 0.0010 |
| A6 | `collect`, partial (40 of 100) | keeper | 14,740 | 0.0015 |
| A7 | `collect`, nothing available (late fee, failed attempt) | keeper | 6,404 | 0.0006 |
| A8 | `pay` by the buyer | buyer | 13,792 | 0.0014 |
| A9 | `collect`, last installment (plan completes) | keeper | 22,319 | 0.0022 |
| B1 | `create_plan` | merchant | 1,313,940 | 0.1314 |
| B2 | `accept_plan` | buyer 2 | 14,351 | 0.0014 |
| B3 | `collect` by the keeper bot, nothing available | keeper | 6,431 | 0.0006 |
| B4 | `collect` by the keeper bot, first missed period | keeper | 6,041 | 0.0006 |
| B5 | `collect` by the keeper bot, plan defaults | keeper | 14,066 | 0.0014 |
| B6 | `pay_off` of a defaulted plan (104 BRLT) | buyer 2 | 14,078 | 0.0014 |
| C1 | `create_plan` | merchant 2 | 1,313,940 | 0.1314 |
| C2 | `accept_plan` | buyer | 9,914 | 0.0010 |
| C3 | `collect`, merchant can't receive: payment held | keeper | 489,996 | 0.0490 |
| C4 | `claim` the held payment | merchant 2 | 8,542 | 0.0009 |

Plan A, start to finish (A1 to A9): 1,444,008 stroops, about 0.144 XLM.

- `create_plan` is the only expensive call. Almost all of it is rent for
  the new plan entry, which is kept for 60 days (`PLAN_TTL`): for C1 the
  transaction metadata shows 1,307,489 of 1,313,940 stroops as rent. A
  shorter TTL would make plans cheaper to open, but then they'd need
  extending more often during a long plan.
- A failed collection costs about 0.0006 XLM: it writes the plan but moves
  no tokens. Recording failures on-chain is cheap enough to do on every
  due date.
- Collections that move tokens cost 0.0015–0.0022 XLM: two `transfer_from`
  calls on the asset contract (fee and beneficiary).
- Holding a payment (C3) cost 0.049 XLM, of which 471,627 stroops is rent
  for the recipient's new held-balance entry. Later held payments to the
  same recipient reuse the entry. The keeper pays this, which is fair: it
  only happens when a recipient can't receive, and the platform can pass
  the cost on.
- `pay_off` costs the same as a normal payment, whatever the amount.
- The keeper pays for collections. In a real deployment that's the
  platform, and the 1% fee on each payment (1 BRLT on 100) covers it many
  times over at any plausible XLM/BRL rate.

## How to reproduce

```bash
./scripts/setup-asset.sh
```

```bash
./scripts/deploy.sh
```

```bash
./scripts/demo.sh
```

To see a transaction's rent separately, decode its metadata:

```bash
curl -s https://soroban-testnet.stellar.org -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"getTransaction","params":{"hash":"<tx hash>"}}' \
  | python3 -c "import json,sys; print(json.load(sys.stdin)['result']['resultMetaXdr'])" \
  | stellar xdr decode --type TransactionMeta --output json | grep -o '"rent_fee_charged":[^,]*'
```
