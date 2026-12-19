//! Pure, dependency-free accounting rules. Every number the program moves is
//! decided here, so it can be unit-tested exhaustively off-chain.

/// Basis points denominator.
pub const BPS: u64 = 10_000;

/// How a found prize is cut. Must sum to 10_000 bps.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SplitConfig {
    /// to whoever's chunk contained the key
    pub finder_bps: u16,
    /// to the $KEYS treasury (half of it is used for buy-and-burn, by policy)
    pub treasury_bps: u16,
    /// to $KEYS stakers who are not active workers too
    pub stakers_bps: u16,
    /// to every worker, pro rata by weighted keys searched
    pub crew_bps: u16,
}

impl SplitConfig {
    pub const DEFAULT: SplitConfig = SplitConfig { finder_bps: 1_000, treasury_bps: 500, stakers_bps: 500, crew_bps: 8_000 };

    pub fn is_valid(&self) -> bool {
        self.finder_bps as u64 + self.treasury_bps as u64 + self.stakers_bps as u64 + self.crew_bps as u64 == BPS
            && self.finder_bps <= 2_500
            && self.treasury_bps <= 1_500
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Buckets {
    pub finder: u64,
    pub treasury: u64,
    pub stakers: u64,
    pub crew: u64,
}

/// Cut `prize` into buckets. Rounding dust always goes to the crew bucket, so the
/// four buckets sum to exactly `prize`.
pub fn split_prize(prize: u64, cfg: &SplitConfig) -> Option<Buckets> {
    if !cfg.is_valid() {
        return None;
    }
    let cut = |bps: u16| -> u64 { ((prize as u128 * bps as u128) / BPS as u128) as u64 };
    let finder = cut(cfg.finder_bps);
    let treasury = cut(cfg.treasury_bps);
    let stakers = cut(cfg.stakers_bps);
    let crew = prize.checked_sub(finder)?.checked_sub(treasury)?.checked_sub(stakers)?;
    Some(Buckets { finder, treasury, stakers, crew })
}

/// Stake tiers give a modest multiplier on searched work (in bps, 10_000 = 1.0x).
/// Capped at 1.25x so money can't drown out actual compute.
pub fn stake_multiplier_bps(staked: u64, min_bond: u64) -> u64 {
    if min_bond == 0 || staked < min_bond {
        return BPS;
    }
    let tiers = (staked / min_bond).min(6); // 1x bond -> tier 1 ... 6x bond -> tier 6
    BPS + (tiers - 1) * 500 // +5% per tier above the first, max +25%
}

/// Work units credited for a verified chunk.
pub fn weighted_work(keys: u64, multiplier_bps: u64) -> Option<u128> {
    (keys as u128).checked_mul(multiplier_bps as u128).map(|x| x / BPS as u128)
}

/// A worker's share of a bucket, by weight. Floors; the remainder stays in the vault
/// and is swept to the treasury after the claim window.
pub fn pro_rata(bucket: u64, weight: u128, total_weight: u128) -> u64 {
    if total_weight == 0 || weight == 0 {
        return 0;
    }
    let w = weight.min(total_weight);
    ((bucket as u128 * w) / total_weight) as u64
}

/// Slashing: missing checkpoints burns a fraction of the bond, fabricating a
/// "found" claim or withholding a found key burns all of it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Offense {
    MissedCheckpoints,
    LeaseAbandoned,
    Fraud,
}

pub fn slash_amount(bond: u64, offense: Offense) -> u64 {
    match offense {
        Offense::LeaseAbandoned => bond / 100,       // 1%: you went offline
        Offense::MissedCheckpoints => bond / 4,      // 25%: you claimed work you didn't do
        Offense::Fraud => bond,                      // 100%
    }
}

/// Hunt lifecycle.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Phase {
    Searching = 0,
    Claiming = 1,
    Settled = 2,
    Abandoned = 3,
}

pub fn can_transition(from: Phase, to: Phase) -> bool {
    matches!(
        (from, to),
        (Phase::Searching, Phase::Claiming) | (Phase::Claiming, Phase::Settled) | (Phase::Claiming, Phase::Searching) | (Phase::Searching, Phase::Abandoned)
    )
}

/// Minimal SHA-256 (FIPS 180-4) so the seed commitment can be checked on chain
/// without extra crates and tested natively.
pub fn sha256(data: &[u8]) -> [u8; 32] {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    let mut h: [u32; 8] = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut msg = data.to_vec();
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());
    for block in msg.chunks(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([block[4 * i], block[4 * i + 1], block[4 * i + 2], block[4 * i + 3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let (mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh) = (h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7]);
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            hh = g; g = f; f = e; e = d.wrapping_add(t1); d = c; c = b; b = a; a = t1.wrapping_add(t2);
        }
        for (i, v) in [a, b, c, d, e, f, g, hh].iter().enumerate() {
            h[i] = h[i].wrapping_add(*v);
        }
    }
    let mut out = [0u8; 32];
    for i in 0..8 {
        out[4 * i..4 * i + 4].copy_from_slice(&h[i].to_be_bytes());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    const SEED7_COMMITMENT: &str = "4bb06f8e4e3a7715d201d573d0aa423762e55dabd61a2c02278fa56cc6d294e0";

    #[test]
    fn default_split_is_valid_and_exact() {
        assert!(SplitConfig::DEFAULT.is_valid());
        for prize in [0u64, 1, 7, 9_999, 710_198_116, u64::MAX / 3, u64::MAX] {
            let b = split_prize(prize, &SplitConfig::DEFAULT).unwrap();
            assert_eq!(b.finder as u128 + b.treasury as u128 + b.stakers as u128 + b.crew as u128, prize as u128);
        }
        // 7.10198116 BTC (puzzle #71 today) in sats
        let b = split_prize(710_198_116, &SplitConfig::DEFAULT).unwrap();
        assert_eq!(b.finder, 71_019_811);
        assert_eq!(b.treasury, 35_509_905);
        assert_eq!(b.stakers, 35_509_905);
        assert_eq!(b.crew, 568_158_495);
    }

    #[test]
    fn invalid_splits_rejected() {
        let bad = SplitConfig { finder_bps: 5_000, treasury_bps: 0, stakers_bps: 0, crew_bps: 5_000 };
        assert!(split_prize(100, &bad).is_none(), "finder capped at 25%");
        let bad2 = SplitConfig { finder_bps: 1_000, treasury_bps: 1_000, stakers_bps: 1_000, crew_bps: 1_000 };
        assert!(split_prize(100, &bad2).is_none(), "must sum to 100%");
    }

    #[test]
    fn multiplier_tiers_are_capped() {
        assert_eq!(stake_multiplier_bps(0, 1_000), 10_000);
        assert_eq!(stake_multiplier_bps(999, 1_000), 10_000);
        assert_eq!(stake_multiplier_bps(1_000, 1_000), 10_000);
        assert_eq!(stake_multiplier_bps(2_000, 1_000), 10_500);
        assert_eq!(stake_multiplier_bps(6_000, 1_000), 12_500);
        assert_eq!(stake_multiplier_bps(1_000_000, 1_000), 12_500);
    }

    #[test]
    fn pro_rata_never_overpays() {
        let crew = 568_158_495u64;
        let weights = [3u128, 5, 7, 11, 13, 17, 1 << 40];
        let total: u128 = weights.iter().sum();
        let paid: u64 = weights.iter().map(|w| pro_rata(crew, *w, total)).sum();
        assert!(paid <= crew);
        assert!(crew - paid < weights.len() as u64, "dust is at most 1 unit per worker");
        assert_eq!(pro_rata(crew, 0, total), 0);
        assert_eq!(pro_rata(crew, 10, 0), 0);
        assert_eq!(pro_rata(crew, total * 2, total), crew, "weight clamped to total");
    }

    #[test]
    fn weighted_work_math() {
        assert_eq!(weighted_work(1 << 32, 12_500), Some(((1u128 << 32) * 5) / 4));
        assert_eq!(weighted_work(u64::MAX, 12_500).unwrap(), (u64::MAX as u128 * 12_500) / 10_000);
    }

    #[test]
    fn slashing_schedule() {
        assert_eq!(slash_amount(10_000, Offense::LeaseAbandoned), 100);
        assert_eq!(slash_amount(10_000, Offense::MissedCheckpoints), 2_500);
        assert_eq!(slash_amount(10_000, Offense::Fraud), 10_000);
    }

    #[test]
    fn lifecycle() {
        assert!(can_transition(Phase::Searching, Phase::Claiming));
        assert!(can_transition(Phase::Claiming, Phase::Searching), "failed claim reopens");
        assert!(can_transition(Phase::Claiming, Phase::Settled));
        assert!(!can_transition(Phase::Settled, Phase::Searching));
        assert!(!can_transition(Phase::Searching, Phase::Settled), "must go through a claim");
    }

    #[test]
    fn sha256_vectors() {
        let hex = |b: [u8; 32]| b.iter().map(|x| format!("{:02x}", x)).collect::<String>();
        assert_eq!(hex(sha256(b"")), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
        assert_eq!(hex(sha256(b"abc")), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        // same seed + commitment as the TypeScript core (seedCommitment(new Uint8Array(32).fill(7)))
        assert_eq!(hex(sha256(&[7u8; 32])), SEED7_COMMITMENT);
        let long = vec![0x61u8; 1000];
        assert_eq!(hex(sha256(&long)), "41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3");
    }
}
