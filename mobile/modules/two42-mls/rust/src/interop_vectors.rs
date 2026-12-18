//! The RFC 9420 interoperability test vectors from mlswg/mls-implementations,
//! run on this crate's own store: OpenMLS's SQLite storage over SQLCipher,
//! the provider every device uses. The files are not committed (the
//! repository that publishes them carries no license); `fetch-test-vectors.sh`
//! downloads them from a pinned commit and checks each one's SHA-256, and
//! `MLS_TEST_VECTORS` names the folder it wrote.

use std::path::PathBuf;

use openmls::prelude::tls_codec::{self, Deserialize as _, Serialize as _};
use openmls::prelude::*;
use openmls::schedule::PreSharedKeyId;
use openmls::treesync::test_utils::write_keys_from_key_store;
use openmls_rust_crypto::RustCrypto;
use openmls_traits::storage::StorageProvider as _;
use openmls_traits::types::{HpkeCiphertext, HpkeKeyPair, HpkePrivateKey};
use serde::Deserialize;

use crate::device::CIPHERSUITE;
use crate::op;
use crate::store::{Provider, Store};
use crate::Failure;

fn folder() -> Option<PathBuf> {
    match std::env::var_os("MLS_TEST_VECTORS") {
        Some(path) => Some(PathBuf::from(path)),
        // CI always fetches them, so a missing folder there is a broken
        // step, not a choice.
        None if std::env::var_os("CI").is_some() => {
            panic!("MLS_TEST_VECTORS is not set; run fetch-test-vectors.sh first")
        }
        None => {
            eprintln!("MLS_TEST_VECTORS is not set, so the interop vectors did not run; see fetch-test-vectors.sh");
            None
        }
    }
}

fn read<T: serde::de::DeserializeOwned>(name: &str) -> Option<T> {
    let path = folder()?.join(name);
    let text = std::fs::read(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    Some(serde_json::from_slice(&text).unwrap_or_else(|e| panic!("{name}: {e}")))
}

mod hex {
    use serde::{Deserialize, Deserializer};

    pub fn decode(text: &str) -> Vec<u8> {
        assert!(text.len().is_multiple_of(2), "odd-length hex");
        (0..text.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&text[i..i + 2], 16).expect("hex"))
            .collect()
    }

    pub fn bytes<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<u8>, D::Error> {
        Ok(decode(&String::deserialize(d)?))
    }

    pub fn optional<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Vec<u8>>, D::Error> {
        Ok(Option::<String>::deserialize(d)?.map(|text| decode(&text)))
    }
}

#[derive(Deserialize)]
struct Psk {
    #[serde(deserialize_with = "hex::bytes")]
    psk_id: Vec<u8>,
    #[serde(deserialize_with = "hex::bytes")]
    psk: Vec<u8>,
}

#[derive(Deserialize)]
struct Epoch {
    proposals: Vec<String>,
    #[serde(deserialize_with = "hex::bytes")]
    commit: Vec<u8>,
    #[serde(deserialize_with = "hex::bytes")]
    epoch_authenticator: Vec<u8>,
}

#[derive(Deserialize)]
struct PassiveClient {
    cipher_suite: u16,
    external_psks: Vec<Psk>,
    #[serde(deserialize_with = "hex::bytes")]
    key_package: Vec<u8>,
    #[serde(deserialize_with = "hex::bytes")]
    encryption_priv: Vec<u8>,
    #[serde(deserialize_with = "hex::bytes")]
    init_priv: Vec<u8>,
    #[serde(deserialize_with = "hex::bytes")]
    welcome: Vec<u8>,
    #[serde(default, deserialize_with = "hex::optional")]
    ratchet_tree: Option<Vec<u8>>,
    #[serde(deserialize_with = "hex::bytes")]
    initial_epoch_authenticator: Vec<u8>,
    epochs: Vec<Epoch>,
}

/// The settings that differ from a device's own: the vectors send
/// handshake messages in the clear, which a device refuses, and some
/// welcomes leave the tree out and hand it over beside them.
fn join_config() -> MlsGroupJoinConfig {
    MlsGroupJoinConfig::builder()
        .wire_format_policy(MIXED_CIPHERTEXT_WIRE_FORMAT_POLICY)
        .use_ratchet_tree_extension(true)
        .number_of_resumption_psks(16)
        .build()
}

/// A public key's bytes, read from its encoding: OpenMLS keeps its own
/// accessor to itself.
fn public_key(key: &impl tls_codec::Serialize) -> Vec<u8> {
    let encoded = key.tls_serialize_detached().unwrap();
    tls_codec::VLBytes::tls_deserialize_exact(encoded.as_slice())
        .unwrap()
        .as_slice()
        .to_vec()
}

fn run_passive_client(vector: &PassiveClient) {
    let store = Store::in_memory().expect("an in-memory store");
    let crypto = RustCrypto::default();
    let provider: Provider = store.provider(&crypto);

    for psk in &vector.external_psks {
        PreSharedKeyId::external(psk.psk_id.clone(), vec![])
            .store(&provider, &psk.psk)
            .expect("store a PSK");
    }

    let message = MlsMessageIn::tls_deserialize_exact(vector.key_package.as_slice()).unwrap();
    let MlsMessageBodyIn::KeyPackage(key_package) = message.extract() else {
        panic!("not a key package")
    };
    let key_package: KeyPackage = key_package.into();
    let bundle = KeyPackageBundle::new(
        key_package.clone(),
        HpkePrivateKey::from(vector.init_priv.clone()),
        HpkePrivateKey::from(vector.encryption_priv.clone()).into(),
    );
    let hash_ref = key_package.hash_ref(&crypto).unwrap();
    provider
        .storage()
        .write_key_package(&hash_ref, &bundle)
        .unwrap();
    write_keys_from_key_store(
        &provider,
        HpkeKeyPair {
            private: HpkePrivateKey::from(vector.encryption_priv.clone()),
            public: public_key(key_package.leaf_node().encryption_key()),
        },
    );

    let message = MlsMessageIn::tls_deserialize_exact(vector.welcome.as_slice()).unwrap();
    let MlsMessageBodyIn::Welcome(welcome) = message.extract() else {
        panic!("not a welcome")
    };
    let tree = vector
        .ratchet_tree
        .as_ref()
        .map(|bytes| RatchetTreeIn::tls_deserialize_exact(bytes.as_slice()).unwrap());
    let processed = ProcessedWelcome::new_from_welcome(&provider, &join_config(), welcome)
        .unwrap_or_else(|e| panic!("welcome: {e:?}"));
    // The vectors' trees hold leaves whose lifetimes ran out after they were
    // made, and RFC 9420 (section 7.3) lets a joiner skip that check. A
    // device does not; a commit that adds an expired key package still
    // fails on it below.
    let mut builder = JoinBuilder::new(&provider, processed).skip_lifetime_validation();
    if let Some(tree) = tree {
        builder = builder.with_ratchet_tree(tree);
    }
    let staged = builder.build().unwrap_or_else(|e| panic!("welcome: {e:?}"));
    let mut group = staged.into_group(&provider).expect("join");
    assert_eq!(
        group.epoch_authenticator().as_slice(),
        vector.initial_epoch_authenticator.as_slice(),
        "the epoch authenticator after joining"
    );

    for (index, epoch) in vector.epochs.iter().enumerate() {
        let messages = epoch
            .proposals
            .iter()
            .map(|text| hex::decode(text))
            .chain(std::iter::once(epoch.commit.clone()));
        for bytes in messages {
            let message = MlsMessageIn::tls_deserialize_exact(bytes.as_slice()).unwrap();
            let message: ProtocolMessage = match message.extract() {
                MlsMessageBodyIn::PublicMessage(m) => m.into(),
                MlsMessageBodyIn::PrivateMessage(m) => m.into(),
                _ => panic!("epoch {index}: not a handshake message"),
            };
            let processed = group
                .process_message(&provider, message)
                .unwrap_or_else(|e| panic!("epoch {index}: {e:?}"));
            match processed.into_content() {
                ProcessedMessageContent::ProposalMessage(proposal) => group
                    .store_pending_proposal(provider.storage(), *proposal)
                    .unwrap(),
                ProcessedMessageContent::StagedCommitMessage(commit) => {
                    group.merge_staged_commit(&provider, *commit).unwrap()
                }
                _ => panic!("epoch {index}: not a proposal or a commit"),
            }
        }
        assert_eq!(
            group.epoch_authenticator().as_slice(),
            epoch.epoch_authenticator.as_slice(),
            "the epoch authenticator after epoch {index}"
        );
    }
}

/// Runs every vector in the suite a device uses and returns how many ran.
fn passive_clients(file: &str) -> Option<usize> {
    let vectors: Vec<PassiveClient> = read(file)?;
    let ours: Vec<_> = vectors
        .iter()
        .filter(|v| v.cipher_suite == u16::from(CIPHERSUITE))
        .collect();
    ours.iter().for_each(|vector| run_passive_client(vector));
    println!("{file}: {} vectors passed", ours.len());
    Some(ours.len())
}

// The counts are the pinned commit's, so a suite that comes back empty or
// short fails instead of passing on nothing.
#[test]
fn passive_client_welcome() {
    assert_eq!(passive_clients("passive-client-welcome.json"), count(8));
}

#[test]
fn passive_client_handling_commit() {
    assert_eq!(
        passive_clients("passive-client-handling-commit.json"),
        count(13)
    );
}

#[test]
fn passive_client_random() {
    assert_eq!(passive_clients("passive-client-random.json"), count(1));
}

fn count(expected: usize) -> Option<usize> {
    folder().map(|_| expected)
}

#[derive(Deserialize)]
struct Messages {
    #[serde(deserialize_with = "hex::bytes")]
    mls_welcome: Vec<u8>,
    #[serde(deserialize_with = "hex::bytes")]
    mls_group_info: Vec<u8>,
    #[serde(deserialize_with = "hex::bytes")]
    mls_key_package: Vec<u8>,
    #[serde(deserialize_with = "hex::bytes")]
    ratchet_tree: Vec<u8>,
    #[serde(deserialize_with = "hex::bytes")]
    public_message_application: Vec<u8>,
    #[serde(deserialize_with = "hex::bytes")]
    public_message_proposal: Vec<u8>,
    #[serde(deserialize_with = "hex::bytes")]
    public_message_commit: Vec<u8>,
    #[serde(deserialize_with = "hex::bytes")]
    private_message: Vec<u8>,
}

fn round_trip_message(name: &str, bytes: &[u8]) {
    let message = MlsMessageIn::tls_deserialize_exact(bytes)
        .unwrap_or_else(|e| panic!("{name} does not decode: {e:?}"));
    let again = MlsMessageOut::from(message)
        .tls_serialize_detached()
        .unwrap();
    assert_eq!(
        again, bytes,
        "{name} does not encode back to the same bytes"
    );
}

/// Every message the phone app hands the module decodes and encodes back to
/// the same bytes, and a key package goes through the module's own call.
#[test]
fn messages() {
    let Some(vectors) = read::<Vec<Messages>>("messages.json") else {
        return;
    };
    let mut identities = 0;
    for (i, v) in vectors.iter().enumerate() {
        round_trip_message(&format!("{i} mls_welcome"), &v.mls_welcome);
        round_trip_message(&format!("{i} mls_group_info"), &v.mls_group_info);
        round_trip_message(&format!("{i} mls_key_package"), &v.mls_key_package);
        round_trip_message(
            &format!("{i} public_message_application"),
            &v.public_message_application,
        );
        round_trip_message(
            &format!("{i} public_message_proposal"),
            &v.public_message_proposal,
        );
        round_trip_message(
            &format!("{i} public_message_commit"),
            &v.public_message_commit,
        );
        round_trip_message(&format!("{i} private_message"), &v.private_message);

        let tree = RatchetTreeIn::tls_deserialize_exact(v.ratchet_tree.as_slice())
            .unwrap_or_else(|e| panic!("{i} ratchet_tree does not decode: {e:?}"));
        assert_eq!(tree.tls_serialize_detached().unwrap(), v.ratchet_tree);

        // These key packages are random bytes in valid framing: their
        // signatures and lifetimes do not check out, so the module refuses
        // them, and it must refuse them as an invalid key package.
        let reply = crate::call(
            op::KEY_PACKAGE_IDENTITY,
            &crate::encode_fields(&[&v.mls_key_package]),
        );
        match reply.first() {
            Some(0) => identities += 1,
            Some(&code) => assert_eq!(code, Failure::InvalidKeyPackage as u8, "{i}"),
            None => panic!("{i}: an empty reply"),
        }
    }
    println!(
        "messages.json: {} vectors round-tripped, {identities} key packages accepted",
        vectors.len()
    );
}

#[derive(Deserialize)]
struct WelcomeVector {
    cipher_suite: u16,
    #[serde(deserialize_with = "hex::bytes")]
    init_priv: Vec<u8>,
    #[serde(deserialize_with = "hex::bytes")]
    key_package: Vec<u8>,
    #[serde(deserialize_with = "hex::bytes")]
    welcome: Vec<u8>,
}

/// Reads one variable-length field off the front of `input`.
fn field(input: &mut &[u8]) -> Vec<u8> {
    let value = tls_codec::VLBytes::tls_deserialize(input).expect("a field");
    value.as_slice().to_vec()
}

/// The welcome vector's key package opens its welcome's group secrets: the
/// HPKE step a device takes first when it joins. The rest of the welcome
/// needs a signer's key and a tree the vector does not carry; the passive
/// client vectors cover the whole join. OpenMLS keeps the welcome's fields
/// to itself, so they are read here from RFC 9420's layout.
#[test]
fn welcome() {
    let Some(vectors) = read::<Vec<WelcomeVector>>("welcome.json") else {
        return;
    };
    let vector = vectors
        .iter()
        .find(|v| v.cipher_suite == u16::from(CIPHERSUITE))
        .expect("a vector in the device's suite");
    let crypto = RustCrypto::default();
    let message = MlsMessageIn::tls_deserialize_exact(vector.key_package.as_slice()).unwrap();
    let MlsMessageBodyIn::KeyPackage(key_package) = message.extract() else {
        panic!("not a key package")
    };
    let key_package: KeyPackage = key_package.into();
    let hash_ref = key_package.hash_ref(&crypto).unwrap();

    // version, wire format (welcome) and cipher suite, two bytes each.
    let bytes = vector.welcome.as_slice();
    assert_eq!(&bytes[2..4], &[0, 3], "not a welcome");
    let mut input = &bytes[6..];
    let secrets = field(&mut input);
    let group_info = field(&mut input);
    assert!(input.is_empty());

    let mut secrets = secrets.as_slice();
    let mut opened = 0;
    while !secrets.is_empty() {
        let new_member = field(&mut secrets);
        let kem_output = field(&mut secrets);
        let ciphertext = field(&mut secrets);
        if new_member != hash_ref.as_slice() {
            continue;
        }
        // RFC 9420's EncryptWithLabel context: the label and the encrypted
        // group info, each with a variable-length prefix.
        let mut info = tls_codec::VLBytes::new(b"MLS 1.0 Welcome".to_vec())
            .tls_serialize_detached()
            .unwrap();
        info.extend(
            tls_codec::VLBytes::new(group_info.clone())
                .tls_serialize_detached()
                .unwrap(),
        );
        let plain = openmls_traits::crypto::OpenMlsCrypto::hpke_open(
            &crypto,
            CIPHERSUITE.hpke_config(),
            &HpkeCiphertext {
                kem_output: kem_output.into(),
                ciphertext: ciphertext.into(),
            },
            &vector.init_priv,
            &info,
            &[],
        )
        .expect("the group secrets open");
        // GroupSecrets starts with the joiner secret, one hash long.
        let mut plain = plain.as_slice();
        assert_eq!(field(&mut plain).len(), 32);
        opened += 1;
    }
    assert_eq!(opened, 1, "the welcome names the key package once");
}
