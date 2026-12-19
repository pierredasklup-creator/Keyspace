# The private claim path ("We don't get front-run")

## The problem, in one paragraph

To spend from a puzzle address you must sign a transaction, and that transaction contains the address's **public key**. For an address-only puzzle (like #71) the public key was the one thing standing between attackers and a square-root shortcut. Once it is visible, the remaining problem is a ~2^35-step Pollard kangaroo search over the known 70-bit range, which takes seconds to minutes on one GPU. If the claim sits in the public mempool, bots can recompute the key and broadcast a replacement (RBF) with a higher fee. That is what happened on puzzle #66 on 12 September 2024. The confirmed spend (txid `57a88f47…2f5f`, block 861,068, fee 76,395 sats) paid 5.94 BTC to an address other than the finder's.

Puzzles whose public key is **already** public (#140, #145, #150, #155, #160) are not at extra risk at claim time: the signature reveals nothing new. The private path still matters there for fee-sniping and censorship reasons, but the front-run problem is specific to address-only puzzles.

## The design

```
 finder's client ──(key, encrypted to coordinator)──▶ coordinator HSM
                                                       │  builds + signs claim tx
                                                       │  output: crew multisig (Bitcoin)
                                                       ▼
                                         private submission to ≥2 mining pools
                                         (e.g. MARA Slipstream-style services;
                                          never `sendrawtransaction` to a public node)
                                                       │
                                            mined in a block, then public
                                                       ▼
                         Solana: begin_claim (map frozen) → settle (split locked) → claim_share
```

1. **Detect.** The worker's client finds a HASH160 match. It immediately encrypts the private key to the coordinator's published key, sends it, and wipes it locally. (A *signed, open-source* client makes "it wipes it" checkable, but not enforceable. See the residual risk below.)
2. **Freeze.** The coordinator calls `begin_claim` with the chunk receipt that contained the key. The program records the finder, and the hunt stops crediting work.
3. **Build.** Inside an HSM or air-gapped signer, the coordinator builds a transaction that spends every puzzle UTXO to a 2-of-3 crew multisig (Bitcoin). It uses **no RBF signalling** (nSequence = 0xffffffff) and a generous fee, so a pool has every reason to include it in its next block.
4. **Submit privately.** The raw transaction goes **only** to private submission endpoints run by large pools (two or more, together covering ≥30% of hashrate, to keep the expected wait short). It never touches a public node. The tx is not visible to anyone except the pool until it's in a mined block.
5. **Wait, don't panic.** Expected wait ≈ 10 min ÷ combined pool share. With 30% of hashrate, about 33 min on average. While waiting, nothing about the key is public.
6. **Bridge and settle.** After 6 confirmations, the multisig converts the BTC to a wrapped BTC on Solana (or holds BTC and pays out natively; see open choices). It deposits the proceeds in the hunt's prize vault, and the authority calls `settle(prize)`. The program locks the split: 80% crew, 10% finder, 5% stakers, 5% treasury.
7. **Pay.** Every worker calls `claim_share` within 180 days. The amounts are pro-rata by weighted, verified work, and nobody can change them after `settle`.

## Failure modes and answers

| What goes wrong | What happens |
|---|---|
| A pool leaks the transaction | The key is exposed exactly as in #66. Mitigation: use pools with a track record (#67 and #68 were reportedly claimed this way). Keep the window short with high fees. Contractually, pool private-submission terms. |
| A pool mines its own replacement | Possible in theory: a pool that sees the tx can derive the key. Mitigation: split submission across pools that compete with each other; reputational and legal exposure for the pool. This is a real, named residual risk. |
| False positive / wrong key | `abort_claim` returns the hunt to Searching; no funds move. |
| Coordinator goes rogue | The coordinator never holds the Bitcoin destination keys alone (2-of-3 multisig with independent signers). It could still keep the private key it received. That is the coordinator trust assumption below. |

## Honest trust model (v1)

* **Finder risk (address-only puzzles).** The machine that hits the key sees it first. A finder who knows about private submission could claim alone. Bond slashing (100% for fraud), the 10% finder's bonus and the signed client make this costly and visible, but **not impossible**. The bond is small next to a 7 BTC prize, so do not pretend otherwise.
* **Kangaroo hunts are better.** On public-key puzzles (#140+), workers submit distinguished points, and the *coordinator* detects the collision that yields the key. No worker ever sees the key. This is why #140 is the flagship target.
* **Coordinator risk.** v1 trusts the coordinator to verify proofs and to forward the key. It publishes `sha256(seed)` on chain each epoch and reveals the seed afterwards, so every checkpoint and slash can be audited. Later options: a threshold of coordinators, or running the coordinator in a TEE with remote attestation.
* **Pool risk.** Covered above.

## Open choices for the founder

* Pay prizes in wrapped BTC on Solana vs native BTC from the multisig (simpler for users vs no bridge risk).
* Which private submission services and pools to contract with. Get written terms first.
* Size of the minimum bond vs accessibility.
