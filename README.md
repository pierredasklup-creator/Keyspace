# KEYSPACE

**Bitcoin has a real, unsolved treasure hunt worth millions. KEYSPACE turns it into a crew: everyone searches a piece of the map, and when the key is found, the treasure is split.**

This folder holds everything for the launch: the website, the real search code, the Solana program and the design for claiming a prize safely.

---

## 1. What it is (for a non-technical reader)

In January 2015 someone sent Bitcoin to 256 "puzzle" addresses in one transaction. Puzzle N's secret key is a number between 2^(N-1) and 2^N. Guessing it means checking numbers one by one, and every puzzle is twice as hard as the one before. Funds were topped up in 2017 and 2023, so puzzle N now holds about N/10 BTC. In July 2017 the creator emptied #161–#256, leaving #1–#160.

**Where things stand (live chain data, 19 Dec 2026, from the mempool.space API):**

* **77 puzzles are still open, holding 903.02 BTC** (≈ $42.5M at $47,025/BTC).
* Solved: #1–#70, plus every 5th puzzle up to #135. Recent solves: #66 (12 Sep 2024), #130 (23 Sep 2024), #67 (21 Feb 2025), #68 (6 Apr 2025), #69 (30 Apr 2025) and **#135 (28 Jul 2026)**.
* The smallest open puzzle is **#71: 7.10 BTC**. The largest is **#160: 16.00 BTC**.
* **#140, #145, #150, #155 and #160 have public keys on chain** (the creator made small test spends in 2019). That makes them far easier than their number suggests ("kangaroo" maths needs about the square root of the work).

KEYSPACE's pitch:

1. **Search together.** Thousands of GPUs each take a different slice of the map. A Solana program records who searched what.
2. **Prove it.** Hidden "checkpoint" keys in every slice prove the work was really done. Fakers lose their $KEYS bond.
3. **Claim it safely.** When #66 was solved in 2024, bots stole most of the prize from the public mempool. KEYSPACE sends the claim privately, straight to mining pools. *We don't get front-run.*
4. **Split it on chain.** 80% to the crew by work done, 10% to the finder, 5% to stakers, 5% to the treasury.

---

## 2. What's in the box

| Folder | What it is | Status |
|---|---|---|
| `site/` | The website: WebGL star chart, keyspace map, heist story, live board, browser miner | Works. Static files, no build step |
| `core/` | TypeScript: chunk allocator, checkpoint proofs, real secp256k1 search worker, CLI | **16/16 tests pass**. Finds puzzle #20 from scratch in ~5 s |
| `program/` | Anchor (Rust) Solana program: crew, bonds, chunk receipts, slashing, seed reveal, prize split | **9/9 tests pass**, compiles. Not yet deployed (see below) |
| `docs/private-claim.md` | How the prize is claimed without being front-run, and the honest trust model | Design |

### What's real vs demo on the site

| Real | Demo / estimate |
|---|---|
| Every puzzle's balance and status (snapshot from mempool.space; refreshed live for the price and frontier puzzles when the site can reach the API) | Crew speed, workers online, % searched, leaderboard, checkpoint feed, who searched which sector (all labelled "Simulated demo") |
| Solve dates (on-chain spend times) | GPU speed of ~5 billion keys/s (labelled estimate) |
| The browser miner: it really derives keys and checks them against #71's real address | Sand and star counts (public estimates, labelled) |
| The #66 numbers (fee, 5.94 BTC) and #66's public key, read from the chain | Terrain on the map is decorative; the cells and keys are real positions |
| Key labels and the "down to single keys" stream on the map | $KEYS tokenomics are a proposal |

---

## 3. How to run it

```bash
# website (any static server)
cd site && python3 -m http.server 8080      # open http://localhost:8080

# search code + tests  (Node 22.18+; uses built-in TypeScript type stripping)
cd core && npm install && npm test
node src/cli.ts find 20          # brute-forces solved puzzle #20 (~5 s)
node src/cli.ts crew 22 4        # full simulated crew: allocator → checkpoints → search → proof → find

# Solana program tests (Rust)
cd program && cargo test
```

After changing `core/src/browser-worker.ts`, rebuild the browser miner: `cd core && npm run build:browser`.

**What could not run in this build environment:** the Solana toolchain (`solana`, `anchor`, `cargo build-sbf`) could not be downloaded because its host was blocked. So the program was compiled and unit-tested natively, but **not built to SBF, not tested in a local validator and not deployed**. Next step: on a machine with Anchor 0.31, run `anchor build && anchor test` (adding LiteSVM or bankrun integration tests for each instruction), then `anchor deploy` to devnet. The program ID in `lib.rs` is a placeholder. Replace it with your deploy keypair's.

---

## 4. The honest risks

**Odds.** #71 is 2^70 keys. With ~10,000 high-end GPUs (~5 billion keys/s each, an estimate), the expected time is ~4–5 months, and someone else may find it first. Then the crew's share is zero. #160 is out of reach for any computer that exists. The site says this plainly.

**Trust.**
* *A finder could keep the key* on address-only puzzles: the machine that hits it sees it first. Bonds, the finder's bonus and a signed client make this costly, **not impossible**. Public-key puzzles (#140+) are much safer: workers only submit waypoints, and the coordinator detects the match.
* *The coordinator is trusted* in v1. It publishes `sha256(seed)` on chain and reveals the seed after each epoch, so every checkpoint and slash is auditable. It could still withhold a found key; a multisig and independent signers reduce but don't remove that.
* *Mining pools* that receive the private claim can see the key. Split the submission across competing pools with a track record.

**Legal.** The creator described the puzzles as a public challenge to measure cracking strength (BitcoinTalk, 2019). Still: rules on computer misuse, prize pools, gaming and **token offerings** differ by country. A token that pays out of prizes can be treated as a security. **Get a lawyer before launching $KEYS or taking deposits.** Nothing here is legal or financial advice.

**Technical.** The program has not been audited. The browser search is single-threaded (~20–100k keys/s): real participation needs a GPU client, which is not built yet. Live data on the site reads mempool.space directly from the browser and falls back to the snapshot.

---

## 5. Launch checklist

- [ ] Legal review: puzzle participation, prize distribution, $KEYS classification, terms, jurisdictions to block
- [ ] Decide prize asset: wrapped BTC on Solana vs native BTC payouts
- [ ] Contract ≥2 private transaction submission services / pools; test with a dummy transaction
- [ ] Set up the 2-of-3 Bitcoin multisig with independent signers; coordinator signing in an HSM
- [ ] Anchor: `anchor build`, integration tests per instruction, devnet deploy, real program ID
- [ ] External audit of the program
- [ ] GPU client (CUDA/OpenCL) built on the `core/` allocator and checkpoint protocol; reproducible signed builds
- [ ] Kangaroo coordinator for #140 (distinguished-point collection, collision detection)
- [ ] Coordinator service: leases, checkpoint verification, on-chain receipts, epoch seed commit and reveal
- [ ] Replace the simulated dashboard with real network stats (keep the "demo" labels until then)
- [ ] $KEYS: mint, vesting contracts, liquidity plan; no presale
- [ ] Deploy the site (e.g. Vercel), custom domain, privacy-friendly analytics
- [ ] Launch copy: say plainly that it's a long shot

---

## Data sources

* Puzzle transaction `08389f34…cd15` (block 339,085, 15 Jan 2015), all 256 outputs, and current balances: mempool.space REST API (`/api/tx`, `/api/address`), read 19 Dec 2026. Raw snapshot: `core/data/puzzles.json`; solve dates and claim txids: `core/data/spends.json`.
* BTC price: mempool.space `/api/v1/prices` ($47,025 at snapshot).
* #66 front-run, and #67/#68 claimed via private submission: widely reported (e.g. privatekeys.pw, BitcoinTalk, CoinTribune, Habr), cross-checked against the on-chain claim transactions.
