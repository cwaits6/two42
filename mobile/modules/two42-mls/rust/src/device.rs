//! One device: its credential, its signature key and everything OpenMLS
//! stores for it, all in memory until the app exports it.

use std::collections::HashMap;

use openmls::prelude::tls_codec::{Deserialize as _, Serialize as _};
use openmls::prelude::*;
use openmls_basic_credential::SignatureKeyPair;
use openmls_memory_storage::MemoryStorage;
use openmls_rust_crypto::RustCrypto;

use crate::wire::{decode_fields, encode_fields};
use crate::{kind, Failure, Outcome};

pub const CIPHERSUITE: Ciphersuite = Ciphersuite::MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519;

/// The first field of an exported state; raise it when the layout changes.
const STATE_VERSION: &[u8] = b"two42-mls-state-1";

/// OpenMLS's default crypto with a store this crate can fill from an export,
/// which `OpenMlsRustCrypto` keeps private.
#[derive(Default)]
struct Provider {
    crypto: RustCrypto,
    storage: MemoryStorage,
}

impl OpenMlsProvider for Provider {
    type CryptoProvider = RustCrypto;
    type RandProvider = RustCrypto;
    type StorageProvider = MemoryStorage;

    fn storage(&self) -> &Self::StorageProvider {
        &self.storage
    }

    fn crypto(&self) -> &Self::CryptoProvider {
        &self.crypto
    }

    fn rand(&self) -> &Self::RandProvider {
        &self.crypto
    }
}

pub struct Device {
    identity: Vec<u8>,
    signer: SignatureKeyPair,
    provider: Provider,
    groups: HashMap<Vec<u8>, MlsGroup>,
}

pub struct Opened {
    pub kind: u8,
    pub epoch: u64,
    pub sender_identity: Vec<u8>,
    pub plaintext: Vec<u8>,
}

fn join_config() -> MlsGroupJoinConfig {
    MlsGroupJoinConfig::builder()
        // Commits and proposals travel encrypted too, so the server stores
        // no handshake message it can read.
        .wire_format_policy(PURE_CIPHERTEXT_WIRE_FORMAT_POLICY)
        // A welcome then carries the tree, and a new device needs nothing
        // else from the server to join.
        .use_ratchet_tree_extension(true)
        .build()
}

fn create_config() -> MlsGroupCreateConfig {
    MlsGroupCreateConfig::builder()
        .ciphersuite(CIPHERSUITE)
        .wire_format_policy(PURE_CIPHERTEXT_WIRE_FORMAT_POLICY)
        .use_ratchet_tree_extension(true)
        .build()
}

fn identity_of(credential: &Credential) -> Outcome<Vec<u8>> {
    let basic = BasicCredential::try_from(credential.clone()).map_err(|_| Failure::Mls)?;
    Ok(basic.identity().to_vec())
}

fn message_bytes(message: &MlsMessageOut) -> Outcome<Vec<u8>> {
    message.tls_serialize_detached().map_err(|_| Failure::Mls)
}

impl Device {
    pub fn create(identity: &[u8]) -> Outcome<Self> {
        if identity.is_empty() {
            return Err(Failure::BadRequest);
        }
        let provider = Provider::default();
        let signer =
            SignatureKeyPair::new(CIPHERSUITE.signature_algorithm()).map_err(|_| Failure::Mls)?;
        signer.store(provider.storage()).map_err(|_| Failure::Mls)?;
        Ok(Self {
            identity: identity.to_vec(),
            signer,
            provider,
            groups: HashMap::new(),
        })
    }

    pub fn open(state: &[u8]) -> Outcome<Self> {
        let fields = decode_fields(state).map_err(|_| Failure::InvalidState)?;
        let [version, identity, public_key, entries @ ..] = fields.as_slice() else {
            return Err(Failure::InvalidState);
        };
        if version != STATE_VERSION || identity.is_empty() || entries.len() % 2 != 0 {
            return Err(Failure::InvalidState);
        }
        let provider = Provider::default();
        {
            let mut values = provider
                .storage
                .values
                .write()
                .map_err(|_| Failure::Internal)?;
            for [key, value] in entries.as_chunks::<2>().0 {
                values.insert(key.clone(), value.clone());
            }
        }
        let signer = SignatureKeyPair::read(
            provider.storage(),
            public_key,
            CIPHERSUITE.signature_algorithm(),
        )
        .ok_or(Failure::InvalidState)?;
        Ok(Self {
            identity: identity.clone(),
            signer,
            provider,
            groups: HashMap::new(),
        })
    }

    pub fn export_state(&self) -> Outcome<Vec<u8>> {
        let values = self
            .provider
            .storage
            .values
            .read()
            .map_err(|_| Failure::Internal)?;
        let mut entries: Vec<(&Vec<u8>, &Vec<u8>)> = values.iter().collect();
        entries.sort();
        let public_key = self.signer.to_public_vec();
        let mut fields: Vec<&[u8]> = vec![STATE_VERSION, &self.identity, &public_key];
        for (key, value) in entries {
            fields.push(key);
            fields.push(value);
        }
        Ok(encode_fields(&fields))
    }

    fn credential_with_key(&self) -> CredentialWithKey {
        CredentialWithKey {
            credential: BasicCredential::new(self.identity.clone()).into(),
            signature_key: self.signer.to_public_vec().into(),
        }
    }

    pub fn create_key_packages(&self, count: usize) -> Outcome<Vec<Vec<u8>>> {
        // One request cannot ask for an unbounded amount of key generation.
        if count == 0 || count > 500 {
            return Err(Failure::BadRequest);
        }
        (0..count)
            .map(|_| {
                let bundle = KeyPackage::builder()
                    .build(
                        CIPHERSUITE,
                        &self.provider,
                        &self.signer,
                        self.credential_with_key(),
                    )
                    .map_err(|_| Failure::Mls)?;
                message_bytes(&MlsMessageOut::from(bundle.key_package().clone()))
            })
            .collect()
    }

    fn group(&mut self, group_id: &[u8]) -> Outcome<&mut MlsGroup> {
        if !self.groups.contains_key(group_id) {
            let loaded = MlsGroup::load(self.provider.storage(), &GroupId::from_slice(group_id))
                .map_err(|_| Failure::InvalidState)?
                .ok_or(Failure::UnknownGroup)?;
            self.groups.insert(group_id.to_vec(), loaded);
        }
        self.groups.get_mut(group_id).ok_or(Failure::UnknownGroup)
    }

    pub fn create_group(&mut self, group_id: &[u8]) -> Outcome<()> {
        if group_id.is_empty() {
            return Err(Failure::BadRequest);
        }
        if self.group(group_id).is_ok() {
            return Err(Failure::GroupExists);
        }
        let group = MlsGroup::new_with_group_id(
            &self.provider,
            &self.signer,
            &create_config(),
            GroupId::from_slice(group_id),
            self.credential_with_key(),
        )
        .map_err(|_| Failure::Mls)?;
        self.groups.insert(group_id.to_vec(), group);
        Ok(())
    }

    pub fn add_members(
        &mut self,
        group_id: &[u8],
        key_packages: &[Vec<u8>],
    ) -> Outcome<(Vec<u8>, Vec<u8>)> {
        let key_packages = key_packages
            .iter()
            .map(|bytes| {
                let message = MlsMessageIn::tls_deserialize_exact(bytes.as_slice())
                    .map_err(|_| Failure::InvalidKeyPackage)?;
                let MlsMessageBodyIn::KeyPackage(key_package) = message.extract() else {
                    return Err(Failure::InvalidKeyPackage);
                };
                key_package
                    .validate(self.provider.crypto(), ProtocolVersion::Mls10)
                    .map_err(|_| Failure::InvalidKeyPackage)
            })
            .collect::<Outcome<Vec<KeyPackage>>>()?;
        if key_packages.iter().any(|k| k.ciphersuite() != CIPHERSUITE) {
            return Err(Failure::InvalidKeyPackage);
        }
        self.group(group_id)?;
        let Self {
            provider,
            signer,
            groups,
            ..
        } = self;
        let group = groups.get_mut(group_id).ok_or(Failure::UnknownGroup)?;
        let (commit, welcome, _) = group
            .add_members(provider, signer, &key_packages)
            .map_err(|_| Failure::Mls)?;
        // Merged at once: this module has no server yet to refuse a commit.
        // When delivery exists, a commit the server did not accept has to be
        // dropped instead (OpenMLS's clear_pending_commit).
        group
            .merge_pending_commit(provider)
            .map_err(|_| Failure::Mls)?;
        Ok((message_bytes(&commit)?, message_bytes(&welcome)?))
    }

    pub fn remove_members(&mut self, group_id: &[u8], identities: &[Vec<u8>]) -> Outcome<Vec<u8>> {
        self.group(group_id)?;
        let Self {
            provider,
            signer,
            groups,
            ..
        } = self;
        let group = groups.get_mut(group_id).ok_or(Failure::UnknownGroup)?;
        let mut leaves = Vec::with_capacity(identities.len());
        for identity in identities {
            // Nothing keeps two devices from joining under one identity, and
            // a removal that left one of them would leave it reading.
            let matching: Vec<_> = group
                .members()
                .filter(|member| identity_of(&member.credential).as_ref() == Ok(identity))
                .map(|member| member.index)
                .collect();
            if matching.is_empty() {
                return Err(Failure::UnknownMember);
            }
            if matching.contains(&group.own_leaf_index()) {
                return Err(Failure::BadRequest);
            }
            for leaf in matching {
                if !leaves.contains(&leaf) {
                    leaves.push(leaf);
                }
            }
        }
        let (commit, _, _) = group
            .remove_members(provider, signer, &leaves)
            .map_err(|_| Failure::Mls)?;
        group
            .merge_pending_commit(provider)
            .map_err(|_| Failure::Mls)?;
        message_bytes(&commit)
    }

    pub fn join_from_welcome(&mut self, welcome: &[u8]) -> Outcome<Vec<u8>> {
        let message =
            MlsMessageIn::tls_deserialize_exact(welcome).map_err(|_| Failure::InvalidWelcome)?;
        let MlsMessageBodyIn::Welcome(welcome) = message.extract() else {
            return Err(Failure::InvalidWelcome);
        };
        if welcome.ciphersuite() != CIPHERSUITE {
            return Err(Failure::InvalidWelcome);
        }
        // OpenMLS takes the key package out of the store before it has
        // checked the whole welcome, so a welcome that fails puts the store
        // back: the unchanged welcome can still be joined afterwards.
        let before = self
            .provider
            .storage
            .values
            .read()
            .map_err(|_| Failure::Internal)?
            .clone();
        let joined = self.join(welcome);
        if joined.is_err() {
            *self
                .provider
                .storage
                .values
                .write()
                .map_err(|_| Failure::Internal)? = before;
        }
        let group = joined?;
        let group_id = group.group_id().to_vec();
        self.groups.insert(group_id.clone(), group);
        Ok(group_id)
    }

    fn join(&mut self, welcome: Welcome) -> Outcome<MlsGroup> {
        let processed = ProcessedWelcome::new_from_welcome(&self.provider, &join_config(), welcome)
            .map_err(|_| Failure::InvalidWelcome)?;
        let group_id = processed.unverified_group_info().group_id().to_vec();
        // A group this device was removed from stays in its store, and a
        // welcome back into it takes its place. One it is still in is kept.
        let removed = matches!(self.group(&group_id), Ok(group) if !group.is_active());
        let mut builder = JoinBuilder::new(&self.provider, processed);
        if removed {
            builder = builder.replace_old_group();
        }
        builder
            .build()
            .map_err(|_| Failure::InvalidWelcome)?
            .into_group(&self.provider)
            .map_err(|_| Failure::InvalidWelcome)
    }

    pub fn encrypt(&mut self, group_id: &[u8], plaintext: &[u8]) -> Outcome<Vec<u8>> {
        self.group(group_id)?;
        let Self {
            provider,
            signer,
            groups,
            ..
        } = self;
        let group = groups.get_mut(group_id).ok_or(Failure::UnknownGroup)?;
        let message = group
            .create_message(provider, signer, plaintext)
            .map_err(|_| Failure::Mls)?;
        message_bytes(&message)
    }

    pub fn process_message(&mut self, group_id: &[u8], message: &[u8]) -> Outcome<Opened> {
        let message =
            MlsMessageIn::tls_deserialize_exact(message).map_err(|_| Failure::InvalidMessage)?;
        let protocol_message = message
            .try_into_protocol_message()
            .map_err(|_| Failure::InvalidMessage)?;
        self.group(group_id)?;
        let Self {
            provider, groups, ..
        } = self;
        let group = groups.get_mut(group_id).ok_or(Failure::UnknownGroup)?;
        let processed = group
            .process_message(provider, protocol_message)
            .map_err(|_| Failure::InvalidMessage)?;
        let sender_identity = identity_of(processed.credential())?;
        let (kind, plaintext) = match processed.into_content() {
            ProcessedMessageContent::ApplicationMessage(message) => {
                (kind::APPLICATION, message.into_bytes())
            }
            ProcessedMessageContent::StagedCommitMessage(commit) => {
                group
                    .merge_staged_commit(provider, *commit)
                    .map_err(|_| Failure::Mls)?;
                let kind = if group.is_active() {
                    kind::COMMIT
                } else {
                    kind::REMOVED
                };
                (kind, Vec::new())
            }
            ProcessedMessageContent::ProposalMessage(proposal)
            | ProcessedMessageContent::ExternalJoinProposalMessage(proposal) => {
                group
                    .store_pending_proposal(provider.storage(), *proposal)
                    .map_err(|_| Failure::Mls)?;
                (kind::PROPOSAL, Vec::new())
            }
            ProcessedMessageContent::OwnPendingCommit => {
                group
                    .merge_pending_commit(provider)
                    .map_err(|_| Failure::Mls)?;
                (kind::OWN, Vec::new())
            }
            // A device cannot open what it sent; the app already has it.
            ProcessedMessageContent::OwnPrivateMessage => (kind::OWN, Vec::new()),
        };
        Ok(Opened {
            kind,
            epoch: group.epoch().as_u64(),
            sender_identity: if kind == kind::OWN {
                Vec::new()
            } else {
                sender_identity
            },
            plaintext,
        })
    }

    pub fn group_members(&mut self, group_id: &[u8]) -> Outcome<Vec<Vec<u8>>> {
        self.group(group_id)?
            .members()
            .map(|member| identity_of(&member.credential))
            .collect()
    }
}
