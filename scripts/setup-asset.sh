#!/usr/bin/env bash
# Creates the testnet accounts and the BRLT asset that Parcela uses.
#
#   1. seven accounts (issuer, platform, two merchants, two buyers,
#      investor), funded by friendbot. Existing identities are reused.
#   2. a BRLT trustline for every account that will hold BRLT, except the
#      second merchant: the demo uses it to show a payment to someone who
#      can't receive BRLT yet
#   3. the Stellar Asset Contract for BRLT:<issuer>, so Soroban can move it
#   4. test balances, minted by the issuer through the asset contract
#   5. asset.testnet.json, which caatinga.config.ts reads the asset ID from
#
# BRLT is a testnet-only stand-in for a BRL stablecoin. No real funds.
set -euo pipefail
cd "$(dirname "$0")/.."

NETWORK=testnet
CODE=BRLT
ISSUER=parcela-issuer
HOLDERS=(parcela-platform parcela-merchant parcela-buyer parcela-investor parcela-buyer2)
NO_TRUSTLINE=(parcela-merchant2)
UNIT=10000000

step() { printf '\n== %s\n' "$*"; }

step "1/5 accounts"
for name in "$ISSUER" "${HOLDERS[@]}" "${NO_TRUSTLINE[@]}"; do
  if ! stellar keys address "$name" >/dev/null 2>&1; then
    stellar keys generate "$name" >/dev/null
  fi
  addr="$(stellar keys address "$name")"
  # friendbot answers 400 for an account that already exists; that's fine
  curl -s -o /dev/null "https://friendbot.stellar.org/?addr=$addr" || true
  echo "$name $addr"
done
ISSUER_ADDR="$(stellar keys address "$ISSUER")"
ASSET="$CODE:$ISSUER_ADDR"

step "2/5 BRLT trustlines"
for name in "${HOLDERS[@]}"; do
  stellar tx new change-trust --source "$name" --line "$ASSET" --network "$NETWORK" >/dev/null
  echo "$name trusts $CODE"
done

step "3/5 asset contract for $ASSET"
SAC="$(stellar contract id asset --asset "$ASSET" --network "$NETWORK")"
if stellar contract asset deploy --asset "$ASSET" --source "$ISSUER" --network "$NETWORK" >/dev/null 2>&1; then
  echo "deployed $SAC"
else
  echo "already deployed: $SAC"
fi

step "4/5 test balances"
mint() {
  stellar contract invoke --id "$SAC" --source "$ISSUER" --network "$NETWORK" -- \
    mint --to "$(stellar keys address "$1")" --amount "$2" >/dev/null
  echo "minted $(( $2 / UNIT )) $CODE to $1"
}
mint parcela-buyer $((1000 * UNIT))
mint parcela-investor $((1000 * UNIT))

step "5/5 asset.testnet.json"
cat > asset.testnet.json <<JSON
{
  "code": "$CODE",
  "issuer": "$ISSUER_ADDR",
  "contractId": "$SAC"
}
JSON
cat asset.testnet.json
