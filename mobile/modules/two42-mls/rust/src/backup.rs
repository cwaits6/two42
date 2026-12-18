//! Sealing a backup of the app's opened messages under the person's Messages
//! key. The key is stretched with Argon2id and a random salt into an AES-256
//! key, which never leaves this module; the provider's AES-256-GCM seals the
//! backup. What comes out carries everything opening it needs but the key:
//!
//! `"T42B"` | version (1) | memory KiB | passes | lanes | salt | nonce | sealed
//!
//! The numbers are four bytes, big-endian. Everything before the sealed bytes
//! is bound to them as associated data, so a changed cost or salt fails like a
//! wrong key.

use argon2::{Algorithm, Argon2, Params, Version};
use openmls_rust_crypto::RustCrypto;
use openmls_traits::crypto::OpenMlsCrypto;
use openmls_traits::random::OpenMlsRand;
use openmls_traits::types::AeadType;
use zeroize::Zeroizing;

use crate::{Failure, Outcome};

const MAGIC: &[u8; 4] = b"T42B";
const VERSION: u8 = 1;
const SALT_LENGTH: usize = 16;
const NONCE_LENGTH: usize = 12;
const KEY_LENGTH: usize = 32;
const HEADER_LENGTH: usize = MAGIC.len() + 1 + 12 + SALT_LENGTH + NONCE_LENGTH;

/// Argon2's own defaults: 19 MiB, two passes, one lane.
const MEMORY_KIB: u32 = Params::DEFAULT_M_COST;
const PASSES: u32 = Params::DEFAULT_T_COST;
const LANES: u32 = Params::DEFAULT_P_COST;

/// The most a backup may ask of the phone that opens it, so a changed one
/// can't make it stretch a key for minutes or run out of memory.
const MAX_MEMORY_KIB: u32 = 256 * 1024;
const MAX_PASSES: u32 = 10;
const MAX_LANES: u32 = 4;

fn stretch(
    key: &[u8],
    salt: &[u8],
    memory: u32,
    passes: u32,
    lanes: u32,
) -> Outcome<Zeroizing<[u8; KEY_LENGTH]>> {
    let params =
        Params::new(memory, passes, lanes, Some(KEY_LENGTH)).map_err(|_| Failure::BadRequest)?;
    let mut out = Zeroizing::new([0u8; KEY_LENGTH]);
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_into(key, salt, out.as_mut())
        .map_err(|_| Failure::BadRequest)?;
    Ok(out)
}

/// Seals `plaintext` under `key`, with a new salt and nonce each time.
pub fn seal(key: &[u8], plaintext: &[u8]) -> Outcome<Vec<u8>> {
    if key.is_empty() {
        return Err(Failure::BadRequest);
    }
    let provider = RustCrypto::default();
    let salt = provider
        .random_vec(SALT_LENGTH)
        .map_err(|_| Failure::Internal)?;
    let nonce = provider
        .random_vec(NONCE_LENGTH)
        .map_err(|_| Failure::Internal)?;
    let mut out = Vec::with_capacity(HEADER_LENGTH + plaintext.len() + 16);
    out.extend_from_slice(MAGIC);
    out.push(VERSION);
    out.extend_from_slice(&MEMORY_KIB.to_be_bytes());
    out.extend_from_slice(&PASSES.to_be_bytes());
    out.extend_from_slice(&LANES.to_be_bytes());
    out.extend_from_slice(&salt);
    out.extend_from_slice(&nonce);
    let stretched = stretch(key, &salt, MEMORY_KIB, PASSES, LANES)?;
    let sealed = provider
        .aead_encrypt(
            AeadType::Aes256Gcm,
            stretched.as_ref(),
            plaintext,
            &nonce,
            &out,
        )
        .map_err(|_| Failure::Internal)?;
    out.extend_from_slice(&sealed);
    Ok(out)
}

fn number(bytes: &[u8], at: usize) -> u32 {
    u32::from_be_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]])
}

/// Opens what [`seal`] made. A wrong key and a changed backup are both
/// `WrongKey`: nothing tells them apart. `BadRequest` for bytes that are not
/// a backup at all, or one that asks too much of the phone.
pub fn open(key: &[u8], sealed: &[u8]) -> Outcome<Vec<u8>> {
    if key.is_empty()
        || sealed.len() < HEADER_LENGTH + 16
        || &sealed[..4] != MAGIC
        || sealed[4] != VERSION
    {
        return Err(Failure::BadRequest);
    }
    let (memory, passes, lanes) = (number(sealed, 5), number(sealed, 9), number(sealed, 13));
    if memory > MAX_MEMORY_KIB || passes > MAX_PASSES || lanes > MAX_LANES {
        return Err(Failure::BadRequest);
    }
    let salt = &sealed[17..17 + SALT_LENGTH];
    let nonce = &sealed[17 + SALT_LENGTH..HEADER_LENGTH];
    let stretched = stretch(key, salt, memory, passes, lanes)?;
    RustCrypto::default()
        .aead_decrypt(
            AeadType::Aes256Gcm,
            stretched.as_ref(),
            &sealed[HEADER_LENGTH..],
            nonce,
            &sealed[..HEADER_LENGTH],
        )
        .map_err(|_| Failure::WrongKey)
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY: &[u8] = b"ABCDEFGHJKMNPQRSTVWXYZ23";

    #[test]
    fn opens_with_the_key_it_was_sealed_with() {
        let sealed = seal(KEY, b"hello").unwrap();
        assert_eq!(open(KEY, &sealed).unwrap(), b"hello");
    }

    #[test]
    fn says_nothing_of_the_plaintext() {
        let sealed = seal(KEY, b"hello hello hello").unwrap();
        assert!(!sealed.windows(5).any(|w| w == b"hello"));
        assert!(!sealed.windows(KEY.len()).any(|w| w == KEY));
    }

    #[test]
    fn each_seal_has_its_own_salt_and_nonce() {
        let a = seal(KEY, b"same").unwrap();
        let b = seal(KEY, b"same").unwrap();
        assert_ne!(a[17..HEADER_LENGTH], b[17..HEADER_LENGTH]);
    }

    #[test]
    fn a_wrong_key_opens_nothing() {
        let sealed = seal(KEY, b"hello").unwrap();
        assert_eq!(
            open(b"ABCDEFGHJKMNPQRSTVWXYZ24", &sealed),
            Err(Failure::WrongKey)
        );
    }

    #[test]
    fn a_changed_backup_opens_nothing() {
        let sealed = seal(KEY, b"hello").unwrap();
        let mut body = sealed.clone();
        *body.last_mut().unwrap() ^= 1;
        assert_eq!(open(KEY, &body), Err(Failure::WrongKey));
        let mut salt = sealed.clone();
        salt[20] ^= 1;
        assert_eq!(open(KEY, &salt), Err(Failure::WrongKey));
        let mut cost = sealed;
        cost[12] ^= 1;
        assert_eq!(open(KEY, &cost), Err(Failure::WrongKey));
    }

    #[test]
    fn reads_its_costs_from_the_backup() {
        let sealed = seal(KEY, b"hello").unwrap();
        assert_eq!(&sealed[..5], b"T42B\x01");
        assert_eq!(number(&sealed, 5), MEMORY_KIB);
        assert_eq!(number(&sealed, 9), PASSES);
        assert_eq!(number(&sealed, 13), LANES);
    }

    #[test]
    fn refuses_what_is_not_a_backup_or_asks_too_much() {
        assert_eq!(open(KEY, b"short"), Err(Failure::BadRequest));
        let mut sealed = seal(KEY, b"hello").unwrap();
        sealed[0] = b'X';
        assert_eq!(open(KEY, &sealed), Err(Failure::BadRequest));
        let mut greedy = seal(KEY, b"hello").unwrap();
        greedy[5..9].copy_from_slice(&(MAX_MEMORY_KIB + 1).to_be_bytes());
        assert_eq!(open(KEY, &greedy), Err(Failure::BadRequest));
        assert_eq!(seal(b"", b"hello"), Err(Failure::BadRequest));
    }
}
