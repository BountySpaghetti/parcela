#!/usr/bin/env bash
# Clean deployment of the Parcela contract with Caatinga.
#
#   1. moves any existing caatinga.artifacts.json aside
#   2. ctg build
#   3. uploads the WASM, then `ctg estimate deploy` (the estimate can only
#      simulate the deploy once the code is on-chain; see the friction log)
#   4. ctg deploy, which also runs the postDeployRead checks
#   5. ctg deploy again: the contract must be skipped
#   6. the platform prepays 90 days of rent for the contract instance and
#      code, so the first user call doesn't pay it (see docs/transaction-costs.md)
#   7. ctg status --strict, ctg smoke, ctg doctor
#
# The fee of every transaction is read back from Horizon into
# docs/evidence/deploy-fees.csv.
#
# Run scripts/setup-asset.sh first: the config reads the BRLT asset
# contract ID from asset.testnet.json.
set -euo pipefail
cd "$(dirname "$0")/.."

SOURCE="${CAATINGA_SOURCE:-parcela-platform}"
NETWORK=testnet
export NODE_USE_ENV_PROXY="${NODE_USE_ENV_PROXY:-1}"

RENT_LEDGERS=$((90 * 17280))
FEES=docs/evidence/deploy-fees.csv

step() { printf '\n== %s\n' "$*"; }
ctg() { npx ctg "$@" 2>&1 | grep -v -e UNDICI-EHPA -e trace-warnings; }
latest_tx() {
  curl -s "https://horizon-testnet.stellar.org/accounts/$(stellar keys address "$SOURCE")/transactions?order=desc&limit=1" |
    python3 -c 'import json,sys; r=json.load(sys.stdin)["_embedded"]["records"][0]; print(r["hash"], r["fee_charged"])'
}
LAST="$(latest_tx | cut -d' ' -f1)"
# Records the fee of the source account's newest transaction.
record() {
  local hash fee tries=0
  while :; do
    read -r hash fee < <(latest_tx)
    [ "$hash" != "$LAST" ] && break
    tries=$((tries + 1)); [ "$tries" -gt 20 ] && { echo "!! no new transaction to record for $1" >&2; exit 1; }
    sleep 2
  done
  LAST="$hash"
  echo "$1,$fee,$hash" >> "$FEES"
  echo "   fee: $fee stroops"
}
mkdir -p docs/evidence
echo "operation,fee_stroops,tx_hash" > "$FEES"

step "1/7 reset artifacts"
if [ -f caatinga.artifacts.json ]; then
  mv caatinga.artifacts.json "caatinga.artifacts.$(date +%Y%m%d-%H%M%S).bak.json"
fi
printf '{\n  "version": 2,\n  "project": "parcela",\n  "networks": {}\n}\n' > caatinga.artifacts.json

step "2/7 ctg build"
ctg build

step "3/7 upload WASM, then ctg estimate deploy"
WASM_HASH="$(stellar contract upload --wasm target/wasm32v1-none/release/parcela.wasm \
  --source "$SOURCE" --network "$NETWORK" 2>/dev/null | tail -1)"
echo "wasm hash: $WASM_HASH"
sleep 8  # let Horizon index a new upload, if one was sent
# Uploading code that is already on-chain sends no transaction.
if [ "$(latest_tx | cut -d' ' -f1)" != "$LAST" ]; then record upload_wasm; fi
ctg estimate deploy parcela --network "$NETWORK" --source "$SOURCE"

step "4/7 ctg deploy"
log="$(mktemp)"
ctg deploy --network "$NETWORK" --source "$SOURCE" | tee "$log"
if grep -q "post-deploy wiring failed" "$log" || ! grep -q "Wire complete" "$log"; then
  echo "!! post-deploy checks failed (ctg deploy exits 0 anyway)" >&2
  exit 1
fi
record deploy_contract
CONTRACT_ID="$(node -e "console.log(require('./caatinga.artifacts.json').networks.testnet.contracts.parcela.contractId)")"

step "5/7 ctg deploy again: nothing to do"
ctg deploy --network "$NETWORK" --source "$SOURCE" | tee "$log"
grep -q "\[skipped\] parcela" "$log" || { echo "!! expected parcela to be skipped" >&2; exit 1; }

step "6/7 prepay rent: extend the contract instance and code by 90 days"
stellar contract extend --id "$CONTRACT_ID" --ledgers-to-extend "$RENT_LEDGERS" --durability persistent \
  --source "$SOURCE" --network "$NETWORK" --ttl-ledger-only 2>/dev/null | sed 's/^/   instance live until ledger /'
record extend_instance_90d
stellar contract extend --wasm-hash "$WASM_HASH" --ledgers-to-extend "$RENT_LEDGERS" --durability persistent \
  --source "$SOURCE" --network "$NETWORK" --ttl-ledger-only 2>/dev/null | sed 's/^/   code live until ledger /'
record extend_code_90d

step "7/7 ctg status --strict, ctg smoke, ctg doctor"
ctg status --network "$NETWORK" --strict
ctg smoke --network "$NETWORK" --source "$SOURCE"
ctg doctor --network "$NETWORK"
