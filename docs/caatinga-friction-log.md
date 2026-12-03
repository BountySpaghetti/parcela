# Caatinga friction log

Notes from building and running Parcela on testnet with `@caatinga/cli`
3.14.0: one contract, a classic Stellar asset (BRLT) used through its
Stellar Asset Contract, and a few dozen payment transactions. For each
item: what we did, what happened, and what we'd change. The runs are in
[`evidence/`](evidence/).

## What worked well

- `ctg deploy` with `postDeployRead` checks: every deploy confirms on-chain
  that the contract points at the right asset contract and has the
  expected fee settings.
- `ctg invoke` resolves identity names (`parcela-buyer`) to addresses, so
  the demo script never handles raw keys or addresses.
- `ctg status`, `ctg smoke` and `ctg doctor` together make a quick
  post-deploy check.
- The TypeScript bindings `ctg deploy` writes were enough to build the
  keeper bot ([`scripts/keeper.ts`](../scripts/keeper.ts)) with no
  hand-written contract code: the contract ID, method types, the `Plan`
  struct and the error names all came from the deployment. Unlike
  `ctg invoke`, the generated client gives back the transaction hash and
  fee (item 3).

## 1. `ctg estimate` can't estimate a contract call

The bounty asks for transaction cost estimates with `ctg estimate`, but it
only has `deploy` (and `verify`, for ZK proofs). There's no way to estimate
an `invoke`, so the costs of the payment operations, which are what a
payments product cares about, are out of reach.

What we did: ran every operation for real and read each transaction's
`fee_charged` from Horizon, then decoded the transaction metadata from RPC
to separate rent from other fees
([transaction-costs.md](transaction-costs.md)).

Suggestion: `ctg estimate invoke <contract.method> -- args`, simulating
the call with the same argument handling as `ctg invoke`. It should
report the rent part separately.

## 2. `ctg estimate deploy` fails for code that isn't uploaded yet, with a raw transaction in the error

Before the first deploy:

```text
⚠ Fee estimate unavailable: Command failed: stellar tx simulate --source-account parcela-platform --network testnet AAAAAgAAAAD7AVRD... (base64 transaction)
⚠ Fee estimate unavailable — simulation did not produce a parseable transaction fee.
```

Re-running that simulation by hand shows the real error:
`HostError: Error(Storage, MissingValue)`. The estimate simulates creating
the contract from a WASM hash that isn't on-chain yet. After
`stellar contract upload`, the same command works
(`Total (estimate): 116136 stroops`).

Even then, the estimate covers only creating the contract, about 0.01 XLM.
Uploading the code cost 3.6 XLM and keeping it alive for 90 days 42.8 XLM.
A deploy estimate that leaves out over 99% of the cost is easy to
misread.

Suggestion: upload-then-estimate (or simulate the upload too), show the
underlying host error instead of the transaction, and list upload and
rent as separate lines.

## 3. `ctg invoke` doesn't show the transaction hash or fee

To record what each call cost, we needed the transaction hash. `ctg invoke`
prints the return value only. We looked up each signer's newest
transaction on Horizon after every call, which is slow and relies on that
signer not sending anything else in between.

Suggestion: print the hash and the fee charged after each submitted
invoke, or offer a `--json` output.

## 4. A Stellar asset can't be part of the Caatinga config

The contract's constructor needs the BRLT asset contract's ID. Asset
contracts can't be Caatinga contracts or dependencies, and Caatinga has
no command to create a trustline, deploy an asset contract or mint test
balances. We did all of that with the Stellar CLI in
`scripts/setup-asset.sh`, which writes the ID to `asset.testnet.json`, and
`caatinga.config.ts` reads that file with `readFileSync`. It works, but
the asset is outside Caatinga's artifacts and its checks.

Suggestion: an `assets` section in the config (`{ code, issuer }` per
network), placeholders like `${assets.BRLT.contractId}`, and maybe a
`ctg asset deploy` that records the asset contract in the artifacts.

## 5. Nothing helps with rent, and the first user paid 10.66 XLM for it

After our first `ctg deploy` (of an earlier version), the contract's instance and code had a short
TTL. The first call that wrote to the contract, a merchant creating a
plan, was charged 10.66 XLM. Decoding that transaction's metadata showed
106,576,386 stroops of rent: the contract extended its own instance and
code, and the merchant paid for it. Every later call cost 0.0006–0.003 XLM.

Caatinga deploys the contract but has no way to extend its TTL, and
`ctg doctor` doesn't mention TTLs. We added a step to `scripts/deploy.sh`
that extends the instance and code by 90 days with
`stellar contract extend`, paid by the platform.

Suggestion: a `ttl` or `rent` option in the contract config (e.g.
`extendAfterDeploy: { ledgers: ... }`), a `ctg extend` command, and a TTL
column in `ctg status` or `ctg doctor`.

## 6. `ctg doctor` warns about the SDK version the bindings ask for

The generated `bindings/parcela/package.json` requires
`@stellar/stellar-sdk ^17.5.0`. With 17.5.0 installed, `ctg doctor` says:

```text
! STELLAR_SDK_UNTESTED_VERSION: @stellar/stellar-sdk 17.5.0 is newer than the last-tested 16.0.1; binding output may differ.
```

So the version the bindings need is one the doctor hasn't tested. We
kept 17.5.0, since the bindings won't accept 16, and the keeper ran fine
with it.

Suggestion: test against the SDK version the binding generator pins, or
generate bindings with a range that includes the tested version.

## 7. Known issues we hit again

These are also in our other Caatinga entries' friction logs.

- `ctg deploy` needs a `caatinga.artifacts.json` with `"version": 2` before
  it will run on a fresh project, and the error doesn't say which field is
  missing.
- `ctg deploy` exits 0 even when its post-deploy hooks fail (we measured
  this in our composable DeFi entry), so `scripts/deploy.sh` checks the
  output itself.
- Generating bindings adds `"buffer": "^6.0.3"` to `package.json` without
  updating `package-lock.json`, which breaks `npm ci` in CI until the
  lockfile is regenerated.
- Numbers passed to `ctg invoke` need a leading backslash (`'\1000000000'`)
  or they're looked up as identity names.
