//! KEYSPACE on-chain program (Solana / Anchor).
//!
//! What lives on chain:
//!   * the crew config and the $KEYS bond vault
//!   * one `Hunt` per puzzle the crew attacks, with the coordinator's seed commitment
//!   * a `ChunkReceipt` per verified chunk: who searched which slice of the map, and when
//!   * each worker's bond, stake multiplier and accumulated (weighted) work
//!   * the prize split once a key is found and the prize has been deposited
//!
//! What does NOT live on chain: the search itself, checkpoint verification (done by
//! the coordinator, re-checkable by anyone after the seed reveal), and the Bitcoin
//! claim transaction (sent privately to a mining pool; see docs/private-claim.md).

use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};

pub mod logic;
use logic::{Offense, Phase, SplitConfig};

declare_id!("ApcS3FpKE6Lwg7aiAzs8hEzmjXXWpMFsuu8Bqxg19NcA");

pub const UNBOND_COOLDOWN_SECS: i64 = 7 * 24 * 60 * 60;
pub const CLAIM_WINDOW_SECS: i64 = 180 * 24 * 60 * 60;

#[program]
pub mod keyspace {
    use super::*;

    /// One-time setup. `authority` should be a multisig / DAO.
    pub fn init_crew(ctx: Context<InitCrew>, coordinator: Pubkey, min_bond: u64, split: SplitArgs) -> Result<()> {
        let cfg: SplitConfig = split.into();
        require!(cfg.is_valid(), KsError::BadSplit);
        require!(min_bond > 0, KsError::BadAmount);
        let crew = &mut ctx.accounts.crew;
        crew.authority = ctx.accounts.authority.key();
        crew.coordinator = coordinator;
        crew.keys_mint = ctx.accounts.keys_mint.key();
        crew.bond_vault = ctx.accounts.bond_vault.key();
        crew.treasury = ctx.accounts.treasury.key();
        crew.min_bond = min_bond;
        crew.split = split;
        crew.total_bonded = 0;
        crew.bump = ctx.bumps.crew;
        Ok(())
    }

    pub fn set_coordinator(ctx: Context<AuthorityOnly>, coordinator: Pubkey) -> Result<()> {
        ctx.accounts.crew.coordinator = coordinator;
        Ok(())
    }

    /// Join the crew: post a $KEYS bond (>= min_bond). Topping up uses the same call.
    pub fn bond(ctx: Context<Bond>, amount: u64) -> Result<()> {
        require!(amount > 0, KsError::BadAmount);
        let w = &mut ctx.accounts.worker;
        if w.owner == Pubkey::default() {
            w.owner = ctx.accounts.owner.key();
            w.bump = ctx.bumps.worker;
        }
        require!(w.unbonding_at == 0, KsError::Unbonding);
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.owner_keys.to_account_info(),
                    to: ctx.accounts.bond_vault.to_account_info(),
                    authority: ctx.accounts.owner.to_account_info(),
                },
            ),
            amount,
        )?;
        w.bond = w.bond.checked_add(amount).ok_or(KsError::Overflow)?;
        require!(w.bond >= ctx.accounts.crew.min_bond, KsError::BondTooSmall);
        let crew = &mut ctx.accounts.crew;
        crew.total_bonded = crew.total_bonded.checked_add(amount).ok_or(KsError::Overflow)?;
        emit!(Bonded { worker: w.owner, amount, total: w.bond });
        Ok(())
    }

    /// Start the 7-day exit. No new work is credited while unbonding, but you can still be slashed.
    pub fn begin_unbond(ctx: Context<WorkerSelf>) -> Result<()> {
        let w = &mut ctx.accounts.worker;
        require!(w.unbonding_at == 0, KsError::Unbonding);
        w.unbonding_at = Clock::get()?.unix_timestamp;
        Ok(())
    }

    pub fn withdraw_bond(ctx: Context<WithdrawBond>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let w = &mut ctx.accounts.worker;
        require!(w.unbonding_at != 0 && now >= w.unbonding_at + UNBOND_COOLDOWN_SECS, KsError::CooldownActive);
        let amount = w.bond;
        w.bond = 0;
        w.unbonding_at = 0;
        let crew = &mut ctx.accounts.crew;
        crew.total_bonded = crew.total_bonded.saturating_sub(amount);
        let seeds: &[&[u8]] = &[b"crew", &[crew.bump]];
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.bond_vault.to_account_info(),
                    to: ctx.accounts.owner_keys.to_account_info(),
                    authority: crew.to_account_info(),
                },
                &[seeds],
            ),
            amount,
        )?;
        Ok(())
    }

    /// Open a hunt on puzzle `puzzle` (its key lies in [2^(puzzle-1), 2^puzzle)).
    pub fn open_hunt(ctx: Context<OpenHunt>, puzzle: u8, target_hash160: [u8; 20], chunk_bits: u8, seed_commitment: [u8; 32]) -> Result<()> {
        require!((1..=160).contains(&puzzle), KsError::BadPuzzle);
        require!(chunk_bits <= 64 && (chunk_bits as u16) < puzzle as u16, KsError::BadChunk);
        let h = &mut ctx.accounts.hunt;
        h.crew = ctx.accounts.crew.key();
        h.puzzle = puzzle;
        h.target_hash160 = target_hash160;
        h.chunk_bits = chunk_bits;
        h.seed_commitment = seed_commitment;
        h.epoch = 0;
        h.phase = Phase::Searching as u8;
        h.prize_mint = ctx.accounts.prize_mint.key();
        h.prize_vault = ctx.accounts.prize_vault.key();
        h.bump = ctx.bumps.hunt;
        emit!(HuntOpened { puzzle, chunk_bits, seed_commitment });
        Ok(())
    }

    /// Coordinator attests: `worker` searched chunk `index` and returned every checkpoint.
    /// One receipt per chunk (PDA), so a chunk can never be credited twice.
    pub fn record_chunk(ctx: Context<RecordChunk>, index: u128) -> Result<()> {
        let hunt = &mut ctx.accounts.hunt;
        require!(hunt.phase == Phase::Searching as u8, KsError::WrongPhase);
        let total_chunks: u128 = 1u128 << (hunt.puzzle as u32 - 1 - hunt.chunk_bits as u32);
        require!(index < total_chunks, KsError::BadChunk);
        let worker = &ctx.accounts.worker;
        require!(worker.unbonding_at == 0, KsError::Unbonding);
        require!(worker.bond >= ctx.accounts.crew.min_bond, KsError::BondTooSmall);

        let keys: u64 = 1u64.checked_shl(hunt.chunk_bits as u32).unwrap_or(u64::MAX);
        let mult = logic::stake_multiplier_bps(worker.bond, ctx.accounts.crew.min_bond);
        let weight = logic::weighted_work(keys, mult).ok_or(KsError::Overflow)?;

        let r = &mut ctx.accounts.receipt;
        r.hunt = hunt.key();
        r.index = index;
        r.worker = worker.owner;
        r.keys = keys;
        r.weight = weight;
        r.epoch = hunt.epoch;
        r.at = Clock::get()?.unix_timestamp;
        r.bump = ctx.bumps.receipt;

        let wh = &mut ctx.accounts.work;
        if wh.owner == Pubkey::default() {
            wh.owner = worker.owner;
            wh.hunt = hunt.key();
            wh.bump = ctx.bumps.work;
        }
        wh.weight = wh.weight.checked_add(weight).ok_or(KsError::Overflow)?;
        wh.keys = wh.keys.checked_add(keys as u128).ok_or(KsError::Overflow)?;
        wh.chunks = wh.chunks.checked_add(1).ok_or(KsError::Overflow)?;

        hunt.total_weight = hunt.total_weight.checked_add(weight).ok_or(KsError::Overflow)?;
        hunt.keys_searched = hunt.keys_searched.checked_add(keys as u128).ok_or(KsError::Overflow)?;
        hunt.chunks_done = hunt.chunks_done.checked_add(1).ok_or(KsError::Overflow)?;
        emit!(ChunkSearched { puzzle: hunt.puzzle, index, worker: worker.owner, keys });
        Ok(())
    }

    /// Slash a worker's bond. If a receipt is supplied it is voided and its work removed,
    /// and the coordinator re-queues the chunk off chain.
    pub fn slash(ctx: Context<Slash>, offense: OffenseArg) -> Result<()> {
        let off: Offense = offense.into();
        let w = &mut ctx.accounts.worker;
        let amount = logic::slash_amount(w.bond, off);
        w.bond -= amount;
        w.slashed_total = w.slashed_total.saturating_add(amount);
        let crew = &mut ctx.accounts.crew;
        crew.total_bonded = crew.total_bonded.saturating_sub(amount);

        if let Some(receipt) = ctx.accounts.receipt.as_ref() {
            require_keys_eq!(receipt.worker, w.owner, KsError::WrongWorker);
            let hunt = ctx.accounts.hunt.as_mut().ok_or(KsError::MissingAccount)?;
            let work = ctx.accounts.work.as_mut().ok_or(KsError::MissingAccount)?;
            require_keys_eq!(receipt.hunt, hunt.key(), KsError::WrongHunt);
            require!(hunt.phase == Phase::Searching as u8, KsError::WrongPhase);
            work.weight = work.weight.saturating_sub(receipt.weight);
            work.keys = work.keys.saturating_sub(receipt.keys as u128);
            work.chunks = work.chunks.saturating_sub(1);
            hunt.total_weight = hunt.total_weight.saturating_sub(receipt.weight);
            hunt.keys_searched = hunt.keys_searched.saturating_sub(receipt.keys as u128);
            hunt.chunks_done = hunt.chunks_done.saturating_sub(1);
            receipt.close(ctx.accounts.coordinator.to_account_info())?;
        }

        let seeds: &[&[u8]] = &[b"crew", &[crew.bump]];
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.bond_vault.to_account_info(),
                    to: ctx.accounts.treasury.to_account_info(),
                    authority: crew.to_account_info(),
                },
                &[seeds],
            ),
            amount,
        )?;
        emit!(Slashed { worker: w.owner, amount, offense: offense as u8 });
        Ok(())
    }

    /// End an epoch: reveal the checkpoint seed (anyone can now audit every checkpoint
    /// of that epoch) and commit to the next one.
    pub fn rotate_epoch(ctx: Context<CoordinatorHunt>, revealed_seed: [u8; 32], next_commitment: [u8; 32]) -> Result<()> {
        let h = &mut ctx.accounts.hunt;
        require!(logic::sha256(&revealed_seed) == h.seed_commitment, KsError::BadReveal);
        emit!(SeedRevealed { puzzle: h.puzzle, epoch: h.epoch, seed: revealed_seed });
        h.seed_commitment = next_commitment;
        h.epoch = h.epoch.checked_add(1).ok_or(KsError::Overflow)?;
        Ok(())
    }

    /// The key was found inside `receipt`'s chunk. Freeze the map; the private claim is in flight.
    pub fn begin_claim(ctx: Context<BeginClaim>) -> Result<()> {
        let h = &mut ctx.accounts.hunt;
        require!(logic::can_transition(phase(h.phase), Phase::Claiming), KsError::WrongPhase);
        require_keys_eq!(ctx.accounts.receipt.hunt, h.key(), KsError::WrongHunt);
        h.finder = ctx.accounts.receipt.worker;
        h.phase = Phase::Claiming as u8;
        emit!(KeyFound { puzzle: h.puzzle, finder: h.finder, chunk: ctx.accounts.receipt.index });
        Ok(())
    }

    /// The claim failed (e.g. a false positive). Back to searching.
    pub fn abort_claim(ctx: Context<CoordinatorHunt>) -> Result<()> {
        let h = &mut ctx.accounts.hunt;
        require!(logic::can_transition(phase(h.phase), Phase::Searching), KsError::WrongPhase);
        h.finder = Pubkey::default();
        h.phase = Phase::Searching as u8;
        Ok(())
    }

    /// The Bitcoin claim confirmed and the proceeds (e.g. wrapped BTC) were deposited in the
    /// prize vault. Lock in the split. Authority (multisig) only.
    pub fn settle(ctx: Context<Settle>, prize: u64) -> Result<()> {
        let h = &mut ctx.accounts.hunt;
        require!(logic::can_transition(phase(h.phase), Phase::Settled), KsError::WrongPhase);
        require!(prize > 0 && ctx.accounts.prize_vault.amount >= prize, KsError::BadAmount);
        let cfg: SplitConfig = ctx.accounts.crew.split.into();
        let b = logic::split_prize(prize, &cfg).ok_or(KsError::BadSplit)?;
        h.prize = prize;
        h.finder_bucket = b.finder;
        h.treasury_bucket = b.treasury;
        h.stakers_bucket = b.stakers;
        h.crew_bucket = b.crew;
        h.settled_at = Clock::get()?.unix_timestamp;
        h.phase = Phase::Settled as u8;

        // treasury + stakers buckets leave immediately
        let crew_key = ctx.accounts.crew.key();
        let puzzle = [h.puzzle];
        let seeds: &[&[u8]] = &[b"hunt", crew_key.as_ref(), &puzzle, &[h.bump]];
        let hunt_ai = h.to_account_info();
        for (to, amt) in [(&ctx.accounts.treasury_prize, b.treasury), (&ctx.accounts.stakers_prize, b.stakers)] {
            if amt > 0 {
                token::transfer(
                    CpiContext::new_with_signer(
                        ctx.accounts.token_program.to_account_info(),
                        Transfer { from: ctx.accounts.prize_vault.to_account_info(), to: to.to_account_info(), authority: hunt_ai.clone() },
                        &[seeds],
                    ),
                    amt,
                )?;
            }
        }
        emit!(Settled { puzzle: h.puzzle, prize, finder: b.finder, crew: b.crew });
        Ok(())
    }

    /// Each worker pulls their own share: pro rata of the crew bucket by weighted work,
    /// plus the finder's bonus if their chunk held the key.
    pub fn claim_share(ctx: Context<ClaimShare>) -> Result<()> {
        let h = &ctx.accounts.hunt;
        require!(h.phase == Phase::Settled as u8, KsError::WrongPhase);
        require!(Clock::get()?.unix_timestamp <= h.settled_at + CLAIM_WINDOW_SECS, KsError::ClaimWindowClosed);
        let work = &mut ctx.accounts.work;
        require!(!work.claimed, KsError::AlreadyClaimed);
        let mut amount = logic::pro_rata(h.crew_bucket, work.weight, h.total_weight);
        if h.finder == work.owner {
            amount = amount.checked_add(h.finder_bucket).ok_or(KsError::Overflow)?;
        }
        work.claimed = true;
        let crew_key = ctx.accounts.crew.key();
        let puzzle = [h.puzzle];
        let seeds: &[&[u8]] = &[b"hunt", crew_key.as_ref(), &puzzle, &[h.bump]];
        if amount > 0 {
            token::transfer(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.to_account_info(),
                    Transfer {
                        from: ctx.accounts.prize_vault.to_account_info(),
                        to: ctx.accounts.owner_prize.to_account_info(),
                        authority: ctx.accounts.hunt.to_account_info(),
                    },
                    &[seeds],
                ),
                amount,
            )?;
        }
        emit!(ShareClaimed { puzzle: h.puzzle, worker: work.owner, amount });
        Ok(())
    }
}

fn phase(p: u8) -> Phase {
    match p {
        0 => Phase::Searching,
        1 => Phase::Claiming,
        2 => Phase::Settled,
        _ => Phase::Abandoned,
    }
}

// ---------- types ----------

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq, InitSpace)]
pub struct SplitArgs {
    pub finder_bps: u16,
    pub treasury_bps: u16,
    pub stakers_bps: u16,
    pub crew_bps: u16,
}
impl From<SplitArgs> for SplitConfig {
    fn from(a: SplitArgs) -> Self {
        SplitConfig { finder_bps: a.finder_bps, treasury_bps: a.treasury_bps, stakers_bps: a.stakers_bps, crew_bps: a.crew_bps }
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub enum OffenseArg {
    MissedCheckpoints,
    LeaseAbandoned,
    Fraud,
}
impl From<OffenseArg> for Offense {
    fn from(o: OffenseArg) -> Self {
        match o {
            OffenseArg::MissedCheckpoints => Offense::MissedCheckpoints,
            OffenseArg::LeaseAbandoned => Offense::LeaseAbandoned,
            OffenseArg::Fraud => Offense::Fraud,
        }
    }
}

#[account]
#[derive(InitSpace)]
pub struct Crew {
    pub authority: Pubkey,
    pub coordinator: Pubkey,
    pub keys_mint: Pubkey,
    pub bond_vault: Pubkey,
    pub treasury: Pubkey,
    pub min_bond: u64,
    pub total_bonded: u64,
    pub split: SplitArgs,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Worker {
    pub owner: Pubkey,
    pub bond: u64,
    pub slashed_total: u64,
    pub unbonding_at: i64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Hunt {
    pub crew: Pubkey,
    pub puzzle: u8,
    pub target_hash160: [u8; 20],
    pub chunk_bits: u8,
    pub seed_commitment: [u8; 32],
    pub epoch: u32,
    pub phase: u8,
    pub total_weight: u128,
    pub keys_searched: u128,
    pub chunks_done: u64,
    pub finder: Pubkey,
    pub prize_mint: Pubkey,
    pub prize_vault: Pubkey,
    pub prize: u64,
    pub finder_bucket: u64,
    pub treasury_bucket: u64,
    pub stakers_bucket: u64,
    pub crew_bucket: u64,
    pub settled_at: i64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct WorkerHunt {
    pub owner: Pubkey,
    pub hunt: Pubkey,
    pub weight: u128,
    pub keys: u128,
    pub chunks: u64,
    pub claimed: bool,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct ChunkReceipt {
    pub hunt: Pubkey,
    pub index: u128,
    pub worker: Pubkey,
    pub keys: u64,
    pub weight: u128,
    pub epoch: u32,
    pub at: i64,
    pub bump: u8,
}

// ---------- contexts ----------

#[derive(Accounts)]
pub struct InitCrew<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(init, payer = authority, space = 8 + Crew::INIT_SPACE, seeds = [b"crew"], bump)]
    pub crew: Account<'info, Crew>,
    pub keys_mint: Account<'info, Mint>,
    #[account(token::mint = keys_mint, token::authority = crew)]
    pub bond_vault: Account<'info, TokenAccount>,
    #[account(token::mint = keys_mint)]
    pub treasury: Account<'info, TokenAccount>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AuthorityOnly<'info> {
    pub authority: Signer<'info>,
    #[account(mut, seeds = [b"crew"], bump = crew.bump, has_one = authority)]
    pub crew: Account<'info, Crew>,
}

#[derive(Accounts)]
pub struct Bond<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, seeds = [b"crew"], bump = crew.bump, has_one = bond_vault)]
    pub crew: Account<'info, Crew>,
    #[account(init_if_needed, payer = owner, space = 8 + Worker::INIT_SPACE, seeds = [b"worker", owner.key().as_ref()], bump)]
    pub worker: Account<'info, Worker>,
    #[account(mut, token::mint = crew.keys_mint, token::authority = owner)]
    pub owner_keys: Account<'info, TokenAccount>,
    #[account(mut)]
    pub bond_vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct WorkerSelf<'info> {
    pub owner: Signer<'info>,
    #[account(mut, seeds = [b"worker", owner.key().as_ref()], bump = worker.bump, has_one = owner)]
    pub worker: Account<'info, Worker>,
}

#[derive(Accounts)]
pub struct WithdrawBond<'info> {
    pub owner: Signer<'info>,
    #[account(mut, seeds = [b"crew"], bump = crew.bump, has_one = bond_vault)]
    pub crew: Account<'info, Crew>,
    #[account(mut, seeds = [b"worker", owner.key().as_ref()], bump = worker.bump, has_one = owner)]
    pub worker: Account<'info, Worker>,
    #[account(mut, token::mint = crew.keys_mint, token::authority = owner)]
    pub owner_keys: Account<'info, TokenAccount>,
    #[account(mut)]
    pub bond_vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
#[instruction(puzzle: u8)]
pub struct OpenHunt<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [b"crew"], bump = crew.bump, has_one = authority)]
    pub crew: Account<'info, Crew>,
    #[account(init, payer = authority, space = 8 + Hunt::INIT_SPACE, seeds = [b"hunt", crew.key().as_ref(), &[puzzle]], bump)]
    pub hunt: Account<'info, Hunt>,
    pub prize_mint: Account<'info, Mint>,
    #[account(token::mint = prize_mint, token::authority = hunt)]
    pub prize_vault: Account<'info, TokenAccount>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(index: u128)]
pub struct RecordChunk<'info> {
    #[account(mut)]
    pub coordinator: Signer<'info>,
    #[account(seeds = [b"crew"], bump = crew.bump, has_one = coordinator)]
    pub crew: Account<'info, Crew>,
    #[account(mut, seeds = [b"hunt", crew.key().as_ref(), &[hunt.puzzle]], bump = hunt.bump, has_one = crew)]
    pub hunt: Account<'info, Hunt>,
    #[account(seeds = [b"worker", worker.owner.as_ref()], bump = worker.bump)]
    pub worker: Account<'info, Worker>,
    #[account(init_if_needed, payer = coordinator, space = 8 + WorkerHunt::INIT_SPACE, seeds = [b"work", hunt.key().as_ref(), worker.owner.as_ref()], bump)]
    pub work: Account<'info, WorkerHunt>,
    #[account(init, payer = coordinator, space = 8 + ChunkReceipt::INIT_SPACE, seeds = [b"chunk", hunt.key().as_ref(), &index.to_le_bytes()], bump)]
    pub receipt: Account<'info, ChunkReceipt>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Slash<'info> {
    #[account(mut)]
    pub coordinator: Signer<'info>,
    #[account(mut, seeds = [b"crew"], bump = crew.bump, has_one = coordinator, has_one = bond_vault, has_one = treasury)]
    pub crew: Account<'info, Crew>,
    #[account(mut, seeds = [b"worker", worker.owner.as_ref()], bump = worker.bump)]
    pub worker: Account<'info, Worker>,
    #[account(mut)]
    pub bond_vault: Account<'info, TokenAccount>,
    #[account(mut)]
    pub treasury: Account<'info, TokenAccount>,
    #[account(mut, has_one = crew)]
    pub hunt: Option<Account<'info, Hunt>>,
    #[account(mut)]
    pub work: Option<Account<'info, WorkerHunt>>,
    #[account(mut)]
    pub receipt: Option<Account<'info, ChunkReceipt>>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct CoordinatorHunt<'info> {
    pub coordinator: Signer<'info>,
    #[account(seeds = [b"crew"], bump = crew.bump, has_one = coordinator)]
    pub crew: Account<'info, Crew>,
    #[account(mut, seeds = [b"hunt", crew.key().as_ref(), &[hunt.puzzle]], bump = hunt.bump, has_one = crew)]
    pub hunt: Account<'info, Hunt>,
}

#[derive(Accounts)]
pub struct BeginClaim<'info> {
    pub coordinator: Signer<'info>,
    #[account(seeds = [b"crew"], bump = crew.bump, has_one = coordinator)]
    pub crew: Account<'info, Crew>,
    #[account(mut, seeds = [b"hunt", crew.key().as_ref(), &[hunt.puzzle]], bump = hunt.bump, has_one = crew)]
    pub hunt: Account<'info, Hunt>,
    pub receipt: Account<'info, ChunkReceipt>,
}

#[derive(Accounts)]
pub struct Settle<'info> {
    pub authority: Signer<'info>,
    #[account(seeds = [b"crew"], bump = crew.bump, has_one = authority)]
    pub crew: Account<'info, Crew>,
    #[account(mut, seeds = [b"hunt", crew.key().as_ref(), &[hunt.puzzle]], bump = hunt.bump, has_one = crew, has_one = prize_vault)]
    pub hunt: Account<'info, Hunt>,
    #[account(mut)]
    pub prize_vault: Account<'info, TokenAccount>,
    #[account(mut, token::mint = hunt.prize_mint)]
    pub treasury_prize: Account<'info, TokenAccount>,
    #[account(mut, token::mint = hunt.prize_mint)]
    pub stakers_prize: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct ClaimShare<'info> {
    pub owner: Signer<'info>,
    #[account(seeds = [b"crew"], bump = crew.bump)]
    pub crew: Account<'info, Crew>,
    #[account(seeds = [b"hunt", crew.key().as_ref(), &[hunt.puzzle]], bump = hunt.bump, has_one = crew, has_one = prize_vault)]
    pub hunt: Account<'info, Hunt>,
    #[account(mut, seeds = [b"work", hunt.key().as_ref(), owner.key().as_ref()], bump = work.bump, has_one = owner, has_one = hunt)]
    pub work: Account<'info, WorkerHunt>,
    #[account(mut)]
    pub prize_vault: Account<'info, TokenAccount>,
    #[account(mut, token::mint = hunt.prize_mint, token::authority = owner)]
    pub owner_prize: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

// ---------- events & errors ----------

#[event]
pub struct Bonded { pub worker: Pubkey, pub amount: u64, pub total: u64 }
#[event]
pub struct HuntOpened { pub puzzle: u8, pub chunk_bits: u8, pub seed_commitment: [u8; 32] }
#[event]
pub struct ChunkSearched { pub puzzle: u8, pub index: u128, pub worker: Pubkey, pub keys: u64 }
#[event]
pub struct Slashed { pub worker: Pubkey, pub amount: u64, pub offense: u8 }
#[event]
pub struct SeedRevealed { pub puzzle: u8, pub epoch: u32, pub seed: [u8; 32] }
#[event]
pub struct KeyFound { pub puzzle: u8, pub finder: Pubkey, pub chunk: u128 }
#[event]
pub struct Settled { pub puzzle: u8, pub prize: u64, pub finder: u64, pub crew: u64 }
#[event]
pub struct ShareClaimed { pub puzzle: u8, pub worker: Pubkey, pub amount: u64 }

#[error_code]
pub enum KsError {
    #[msg("split must total 100% with finder <= 25% and treasury <= 15%")]
    BadSplit,
    #[msg("amount must be positive")]
    BadAmount,
    #[msg("bond below the crew minimum")]
    BondTooSmall,
    #[msg("worker is unbonding")]
    Unbonding,
    #[msg("unbonding cooldown still active")]
    CooldownActive,
    #[msg("puzzle must be 1..=160")]
    BadPuzzle,
    #[msg("bad chunk size or index")]
    BadChunk,
    #[msg("hunt is in the wrong phase")]
    WrongPhase,
    #[msg("revealed seed does not match commitment")]
    BadReveal,
    #[msg("receipt belongs to another worker")]
    WrongWorker,
    #[msg("receipt belongs to another hunt")]
    WrongHunt,
    #[msg("required account missing")]
    MissingAccount,
    #[msg("share already claimed")]
    AlreadyClaimed,
    #[msg("claim window closed")]
    ClaimWindowClosed,
    #[msg("arithmetic overflow")]
    Overflow,
}
