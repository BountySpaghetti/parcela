#!/usr/bin/env bash
# End-to-end payment run on Stellar testnet. Run after setup-asset.sh and
# deploy.sh. It takes a few minutes, because installments fall due in
# real time (periods of 60 and 30 seconds).
#
#   Plan A: 3 x 100 BRLT. One on-time payment, the receivable sold to an
#   investor, a partial payment, a failed one past the grace period (late
#   fee), the buyer catching up directly, and the last installment.
#
#   Plan B: a buyer with no BRLT. Failed collections until the plan defaults.
#
# Every contract call goes through `ctg invoke`. The fee each transaction
# paid is read back from Horizon into docs/evidence/fees.csv.
set -euo pipefail
cd "$(dirname "$0")/.."

NETWORK=testnet
HORIZON=https://horizon-testnet.stellar.org
UNIT=10000000
export NODE_USE_ENV_PROXY="${NODE_USE_ENV_PROXY:-1}"
FEES=docs/evidence/fees.csv
ASSET_ID="$(node -e "console.log(require('./asset.testnet.json').contractId)")"
ISSUER=parcela-issuer
MERCHANT=parcela-merchant
BUYER=parcela-buyer
BUYER2=parcela-buyer2
INVESTOR=parcela-investor
KEEPER=parcela-platform

mkdir -p docs/evidence
echo "step,operation,signer,fee_stroops,tx_hash" > "$FEES"
declare -A LAST_TX

step() { printf '\n== %s\n' "$*"; }
addr() { stellar keys address "$1"; }
latest_tx() {
  curl -s "$HORIZON/accounts/$(addr "$1")/transactions?order=desc&limit=1" |
    python3 -c 'import json,sys; r=json.load(sys.stdin)["_embedded"]["records"][0]; print(r["hash"], r["fee_charged"])'
}

# Writes the fee of the signer's newest transaction (waits for Horizon to
# index it).
record_fee() {
  local label="$1" op="$2" signer="$3" hash fee tries=0
  while :; do
    read -r hash fee < <(latest_tx "$signer")
    [ "$hash" != "${LAST_TX[$signer]:-}" ] && break
    tries=$((tries + 1)); [ "$tries" -gt 20 ] && { echo "!! no new tx for $signer" >&2; exit 1; }
    sleep 2
  done
  LAST_TX[$signer]="$hash"
  echo "$label,$op,$signer,$fee,$hash" >> "$FEES"
  echo "   fee: $fee stroops ($hash)"
}

# A state-changing contract call, signed by $3, through Caatinga.
call() {
  local label="$1" target="$2" signer="$3"; shift 3
  npx ctg invoke "$target" --network "$NETWORK" --source "$signer" -- "$@" 2>&1 |
    grep -v -e UNDICI-EHPA -e trace-warnings | grep -E "^ℹ (Method|\{|\[|\"|[0-9]|true|false)|Error|error"
  record_fee "$label" "$target" "$signer"
}

# A read-only call: simulated, not submitted, no fee.
view() {
  local target="$1"; shift
  npx ctg invoke "$target" --network "$NETWORK" --source "$KEEPER" -- "$@" 2>&1 | tail -1
}

balance() {
  stellar contract invoke --id "$ASSET_ID" --source "$KEEPER" --network "$NETWORK" --send=no -- \
    balance --id "$(addr "$1")" 2>/dev/null | tr -d '"'
}

show_balances() {
  for who in "$@"; do
    printf '   %-18s %s BRLT\n' "$who" "$(python3 -c "print($(balance "$who")/$UNIT)")"
  done
}

# Waits until the ledger clock (a few seconds behind wall time) has passed
# `target`.
wait_until() {
  local target=$(( $1 + 8 )) now
  now="$(date +%s)"
  if [ "$now" -lt "$target" ]; then
    echo "   waiting $((target - now))s for testnet time to pass $target"
    sleep $((target - now))
  fi
}

plan_field() { view parcela.plan --id "\\$1" | python3 -c "import json,sys; d=json.loads(sys.stdin.read().split('ℹ ',1)[-1]); print(d$2)"; }

for who in "$KEEPER" "$MERCHANT" "$BUYER" "$BUYER2" "$INVESTOR" "$ISSUER"; do
  LAST_TX[$who]="$(latest_tx "$who" | cut -d' ' -f1)"
done

step "Starting balances (the buyer is topped up to 400 BRLT so the run can be repeated)"
have="$(balance "$BUYER")"
if [ "$have" -lt $((400 * UNIT)) ]; then
  stellar contract invoke --id "$ASSET_ID" --source "$ISSUER" --network "$NETWORK" -- \
    mint --to "$(addr "$BUYER")" --amount $((400 * UNIT - have)) >/dev/null 2>&1
  LAST_TX[$ISSUER]="$(latest_tx "$ISSUER" | cut -d' ' -f1)"
fi
show_balances "$BUYER" "$MERCHANT" "$INVESTOR" "$KEEPER"

# ---------------------------------------------------------------- plan A
PERIOD=60
GRACE=30
FIRST_DUE=$(( $(date +%s) + 45 ))

step "A1. the merchant offers 3 x 100 BRLT, every ${PERIOD}s, ${GRACE}s grace, 5 BRLT late fee"
out="$(npx ctg invoke parcela.create_plan --network "$NETWORK" --source "$MERCHANT" -- \
  --merchant "$MERCHANT" --buyer "$BUYER" --installment "\\$((100 * UNIT))" --count "\\3" \
  --period "\\$PERIOD" --grace "\\$GRACE" --late_fee "\\$((5 * UNIT))" --first_due "\\$FIRST_DUE" 2>&1 |
  grep -v -e UNDICI-EHPA -e trace-warnings)"
PLAN_A="$(echo "$out" | tail -1 | grep -oE '[0-9]+$')"
echo "   plan id: $PLAN_A"
record_fee A1 parcela.create_plan "$MERCHANT"

step "A2. the buyer accepts: one signature for the plan and the BRLT allowance"
call A2 parcela.accept_plan "$BUYER" --id "\\$PLAN_A"

step "A3. installment 1 is due: anyone can collect"
wait_until "$FIRST_DUE"
call A3 parcela.collect "$KEEPER" --id "\\$PLAN_A"

step "A4. the merchant sells the remaining two installments to an investor for 180 BRLT"
call A4a parcela.list_receivable "$MERCHANT" --id "\\$PLAN_A" --price "\\$((180 * UNIT))"
call A4b parcela.buy_receivable "$INVESTOR" --id "\\$PLAN_A" --investor "$INVESTOR"
show_balances "$MERCHANT" "$INVESTOR"

step "A5. the buyer spends most of their BRLT elsewhere and keeps 40"
keep=$((40 * UNIT))
spend=$(( $(balance "$BUYER") - keep ))
stellar contract invoke --id "$ASSET_ID" --source "$BUYER" --network "$NETWORK" -- \
  transfer --from "$(addr "$BUYER")" --to "$(addr "$ISSUER")" --amount "$spend" >/dev/null 2>&1
LAST_TX[$BUYER]="$(latest_tx "$BUYER" | cut -d' ' -f1)"
show_balances "$BUYER"

step "A6. installment 2 is due: only 40 is available, so 40 is collected and 60 stays owed"
wait_until $((FIRST_DUE + PERIOD))
call A6 parcela.collect "$KEEPER" --id "\\$PLAN_A"

step "A7. past the grace period with nothing left: late fee, failed attempt, no revert"
wait_until $((FIRST_DUE + PERIOD + GRACE + 2))
call A7 parcela.collect "$KEEPER" --id "\\$PLAN_A"
echo "   outstanding: $(plan_field "$PLAN_A" "['outstanding']") (60 + 5 late fee) | missed: $(plan_field "$PLAN_A" "['missed']") | failed attempts: $(plan_field "$PLAN_A" "['failed_attempts']")"

step "A8. the buyer gets paid and settles installment 2 directly"
stellar contract invoke --id "$ASSET_ID" --source "$ISSUER" --network "$NETWORK" -- \
  mint --to "$(addr "$BUYER")" --amount $((300 * UNIT)) >/dev/null 2>&1
LAST_TX[$ISSUER]="$(latest_tx "$ISSUER" | cut -d' ' -f1)"
call A8 parcela.pay "$BUYER" --id "\\$PLAN_A" --amount "\\$((65 * UNIT))"

step "A9. installment 3 is due and collected: the plan is complete"
wait_until $((FIRST_DUE + 2 * PERIOD))
call A9 parcela.collect "$KEEPER" --id "\\$PLAN_A"
echo "   status: $(plan_field "$PLAN_A" "['status']") | total paid: $(plan_field "$PLAN_A" "['total_paid']")"
show_balances "$BUYER" "$MERCHANT" "$INVESTOR" "$KEEPER"

# ---------------------------------------------------------------- plan B
PERIOD_B=30
GRACE_B=10
DUE_B=$(( $(date +%s) + 25 ))

step "B1. a plan for a buyer with no BRLT"
out="$(npx ctg invoke parcela.create_plan --network "$NETWORK" --source "$MERCHANT" -- \
  --merchant "$MERCHANT" --buyer "$BUYER2" --installment "\\$((50 * UNIT))" --count "\\2" \
  --period "\\$PERIOD_B" --grace "\\$GRACE_B" --late_fee "\\$((2 * UNIT))" --first_due "\\$DUE_B" 2>&1 |
  grep -v -e UNDICI-EHPA -e trace-warnings)"
PLAN_B="$(echo "$out" | tail -1 | grep -oE '[0-9]+$')"
echo "   plan id: $PLAN_B"
record_fee B1 parcela.create_plan "$MERCHANT"
call B2 parcela.accept_plan "$BUYER2" --id "\\$PLAN_B"

step "B3. due: nothing to collect, recorded as a failed attempt"
wait_until "$DUE_B"
call B3 parcela.collect "$KEEPER" --id "\\$PLAN_B"

step "B4. past grace: first missed period"
wait_until $((DUE_B + GRACE_B + 2))
call B4 parcela.collect "$KEEPER" --id "\\$PLAN_B"

step "B5. a full period later: second missed period, the plan defaults"
wait_until $((DUE_B + GRACE_B + PERIOD_B + 2))
call B5 parcela.collect "$KEEPER" --id "\\$PLAN_B"
echo "   status: $(plan_field "$PLAN_B" "['status']") | missed: $(plan_field "$PLAN_B" "['missed']") | failed attempts: $(plan_field "$PLAN_B" "['failed_attempts']")"

step "fees recorded in $FEES"
cat "$FEES"
