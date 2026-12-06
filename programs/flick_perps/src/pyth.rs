use anchor_lang::prelude::*;

use crate::errors::FlickPerpsError;

/// Pyth Solana Receiver program ID on devnet and mainnet.
/// Source: https://docs.pyth.network/price-feeds/contract-addresses/solana
pub const PYTH_RECEIVER_PROGRAM_ID: Pubkey =
    pubkey!("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");

/// Official Pyth Solana Push Oracle program ID (derives canonical shard-0 sponsored feed PDAs).
pub const PYTH_PUSH_ORACLE_PROGRAM_ID: Pubkey =
    pubkey!("pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT");

/// Anchor discriminator for Pyth `PriceUpdateV2`: sha256("account:PriceUpdateV2")[..8].
pub const PRICE_UPDATE_V2_DISCRIMINATOR: [u8; 8] = [34, 241, 35, 99, 157, 126, 244, 205];

/// Maximum permitted Pyth price age in seconds (non-negotiable spec requirement).
pub const MAX_ORACLE_AGE_SECS: i64 = 30;

/// Maximum permitted confidence interval as basis points of price (100 bps = 1%).
pub const MAX_ORACLE_CONF_BPS: u128 = 100;

/// Basis points denominator (100% = 10_000 bps).
pub const BPS_DENOMINATOR: u128 = 10_000;

/// Target fixed-point exponent for all on-chain prices (6 decimals, matching USDC 1e6).
pub const TARGET_PRICE_EXPONENT: i32 = -6;

/// Minimum byte length of a `Full`-verified `PriceUpdateV2` account:
/// 8 (disc) + 32 (write_authority) + 1 (VerificationLevel::Full) + 84 (PriceFeedMessage) + 8 (posted_slot).
const MIN_FULL_PRICE_UPDATE_LEN: usize = 8 + 32 + 1 + 84 + 8;

/// Validated, normalized oracle price in 1e6 fixed-point USD.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ValidatedPrice {
    /// Spot index price scaled to 1e6 (e.g. $150.25 -> 150_250_000).
    pub price: u64,
    /// Confidence interval scaled to 1e6.
    pub conf: u64,
    /// Unix timestamp when Pyth published this price.
    pub publish_time: i64,
}

/// Reads and validates the canonical Pyth Push Oracle shard-0 `PriceUpdateV2` PDA against:
/// 1. Canonical PDA derivation (`[0u16, feed_id]` under `PYTH_PUSH_ORACLE_PROGRAM_ID`) — kills stale-VAA replay
/// 2. Account owner == `PYTH_RECEIVER_PROGRAM_ID` — kills account forgery
/// 3. `VerificationLevel::Full`, matching `feed_id`, `-5 <= age <= 30s`, `conf / price <= 1%`.
pub fn read_pyth_price(
    oracle_info: &AccountInfo,
    expected_feed_id: &[u8; 32],
    now_ts: i64,
) -> Result<ValidatedPrice> {
    let (canonical_pda, _) = Pubkey::find_program_address(
        &[&0u16.to_le_bytes(), expected_feed_id],
        &PYTH_PUSH_ORACLE_PROGRAM_ID,
    );
    require_keys_eq!(
        *oracle_info.key,
        canonical_pda,
        FlickPerpsError::OracleFeedMismatch
    );
    require_keys_eq!(
        *oracle_info.owner,
        PYTH_RECEIVER_PROGRAM_ID,
        FlickPerpsError::InvalidOracleOwner
    );

    let data = oracle_info
        .try_borrow_data()
        .map_err(|_| error!(FlickPerpsError::InvalidOracleAccount))?;

    parse_and_validate_price_update_v2(&data, expected_feed_id, now_ts)
}

/// Parses raw `PriceUpdateV2` bytes and enforces all oracle safety checks.
/// Split from `read_pyth_price` so unit tests can exercise every rejection path directly.
pub fn parse_and_validate_price_update_v2(
    data: &[u8],
    expected_feed_id: &[u8; 32],
    now_ts: i64,
) -> Result<ValidatedPrice> {
    if data.len() < MIN_FULL_PRICE_UPDATE_LEN {
        return err!(FlickPerpsError::InvalidOracleAccount);
    }
    if data[0..8] != PRICE_UPDATE_V2_DISCRIMINATOR {
        return err!(FlickPerpsError::InvalidOracleAccount);
    }

    // VerificationLevel::Full is enum variant 1 (single byte). Reject Partial (0) for safety.
    if data[40] != 1 {
        return err!(FlickPerpsError::InvalidOracleAccount);
    }

    let msg_start = 41usize;
    let feed_id: [u8; 32] = data[msg_start..msg_start + 32]
        .try_into()
        .map_err(|_| error!(FlickPerpsError::InvalidOracleAccount))?;
    if &feed_id != expected_feed_id {
        return err!(FlickPerpsError::OracleFeedMismatch);
    }

    let raw_price = i64::from_le_bytes(
        data[msg_start + 32..msg_start + 40]
            .try_into()
            .map_err(|_| error!(FlickPerpsError::InvalidOracleAccount))?,
    );
    let raw_conf = u64::from_le_bytes(
        data[msg_start + 40..msg_start + 48]
            .try_into()
            .map_err(|_| error!(FlickPerpsError::InvalidOracleAccount))?,
    );
    let exponent = i32::from_le_bytes(
        data[msg_start + 48..msg_start + 52]
            .try_into()
            .map_err(|_| error!(FlickPerpsError::InvalidOracleAccount))?,
    );
    let publish_time = i64::from_le_bytes(
        data[msg_start + 52..msg_start + 60]
            .try_into()
            .map_err(|_| error!(FlickPerpsError::InvalidOracleAccount))?,
    );

    validate_price_fields(raw_price, raw_conf, exponent, publish_time, now_ts)
}

/// Validates raw Pyth price fields and normalizes to 1e6 fixed-point USD.
pub fn validate_price_fields(
    raw_price: i64,
    raw_conf: u64,
    exponent: i32,
    publish_time: i64,
    now_ts: i64,
) -> Result<ValidatedPrice> {
    if raw_price <= 0 {
        return err!(FlickPerpsError::InvalidOraclePrice);
    }

    // Reject prices older than 30s or more than 5s in the future.
    let age = now_ts
        .checked_sub(publish_time)
        .ok_or_else(|| error!(FlickPerpsError::MathOverflow))?;
    if age > MAX_ORACLE_AGE_SECS || age < -5 {
        return err!(FlickPerpsError::OraclePriceStale);
    }

    let price_u128 = raw_price as u128;
    let conf_u128 = raw_conf as u128;

    // Reject if conf / price > 1%  <=>  conf * 10_000 > price * 100.
    let conf_scaled = conf_u128
        .checked_mul(BPS_DENOMINATOR)
        .ok_or_else(|| error!(FlickPerpsError::MathOverflow))?;
    let max_conf_scaled = price_u128
        .checked_mul(MAX_ORACLE_CONF_BPS)
        .ok_or_else(|| error!(FlickPerpsError::MathOverflow))?;
    if conf_scaled > max_conf_scaled {
        return err!(FlickPerpsError::OracleConfidenceTooWide);
    }

    let norm_price = normalize_to_1e6(price_u128, exponent)?;
    let norm_conf = normalize_to_1e6(conf_u128, exponent)?;
    if norm_price == 0 {
        return err!(FlickPerpsError::InvalidOraclePrice);
    }

    Ok(ValidatedPrice {
        price: norm_price,
        conf: norm_conf,
        publish_time,
    })
}

/// Converts a raw Pyth value with decimal `exponent` into 1e6 fixed-point (exponent = -6).
fn normalize_to_1e6(val: u128, exponent: i32) -> Result<u64> {
    let diff = exponent
        .checked_sub(TARGET_PRICE_EXPONENT)
        .ok_or_else(|| error!(FlickPerpsError::InvalidOraclePrice))?;

    let scaled = if diff >= 0 {
        let factor = 10u128
            .checked_pow(diff as u32)
            .ok_or_else(|| error!(FlickPerpsError::MathOverflow))?;
        val.checked_mul(factor)
            .ok_or_else(|| error!(FlickPerpsError::MathOverflow))?
    } else {
        let factor = 10u128
            .checked_pow((-diff) as u32)
            .ok_or_else(|| error!(FlickPerpsError::MathOverflow))?;
        val.checked_div(factor)
            .ok_or_else(|| error!(FlickPerpsError::MathOverflow))?
    };

    u64::try_from(scaled).map_err(|_| error!(FlickPerpsError::MathOverflow))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn build_mock_price_update(
        feed_id: [u8; 32],
        price: i64,
        conf: u64,
        exponent: i32,
        publish_time: i64,
    ) -> Vec<u8> {
        let mut buf = vec![0u8; MIN_FULL_PRICE_UPDATE_LEN];
        buf[0..8].copy_from_slice(&PRICE_UPDATE_V2_DISCRIMINATOR);
        buf[40] = 1; // VerificationLevel::Full
        let m = 41;
        buf[m..m + 32].copy_from_slice(&feed_id);
        buf[m + 32..m + 40].copy_from_slice(&price.to_le_bytes());
        buf[m + 40..m + 48].copy_from_slice(&conf.to_le_bytes());
        buf[m + 48..m + 52].copy_from_slice(&exponent.to_le_bytes());
        buf[m + 52..m + 60].copy_from_slice(&publish_time.to_le_bytes());
        buf
    }

    #[test]
    fn accepts_fresh_tight_pyth_price() {
        let feed = [7u8; 32];
        // $150.25 with exponent -8 -> 15025000000; conf $0.15 -> 15000000 (0.1%)
        let buf = build_mock_price_update(feed, 15_025_000_000, 15_000_000, -8, 1_000);
        let parsed = parse_and_validate_price_update_v2(&buf, &feed, 1_025).unwrap();
        assert_eq!(parsed.price, 150_250_000);
        assert_eq!(parsed.conf, 150_000);
    }

    #[test]
    fn rejects_stale_price_over_30s() {
        let feed = [7u8; 32];
        let buf = build_mock_price_update(feed, 15_000_000_000, 10_000_000, -8, 1_000);
        assert!(parse_and_validate_price_update_v2(&buf, &feed, 1_031).is_err());
        // Exactly 30s is still valid.
        assert!(parse_and_validate_price_update_v2(&buf, &feed, 1_030).is_ok());
    }

    #[test]
    fn rejects_confidence_over_1_percent() {
        let feed = [7u8; 32];
        // 1.01% confidence -> rejected
        let bad = build_mock_price_update(feed, 10_000_000_000, 101_000_000, -8, 1_000);
        assert!(parse_and_validate_price_update_v2(&bad, &feed, 1_005).is_err());
        // Exactly 1.00% confidence -> accepted
        let edge = build_mock_price_update(feed, 10_000_000_000, 100_000_000, -8, 1_000);
        assert!(parse_and_validate_price_update_v2(&edge, &feed, 1_005).is_ok());
    }

    #[test]
    fn rejects_wrong_feed_id() {
        let feed = [7u8; 32];
        let other = [9u8; 32];
        let buf = build_mock_price_update(feed, 15_000_000_000, 10_000_000, -8, 1_000);
        assert!(parse_and_validate_price_update_v2(&buf, &other, 1_005).is_err());
    }
}
