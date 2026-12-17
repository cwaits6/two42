//! One device: its credential, its signature key and everything OpenMLS
//! stores for it. Each operation runs in one transaction of the store, so
//! what a reply reports is already saved, and a failure saves nothing.

use std::collections::HashMap;

use openmls::prelude::tls_codec::{Deserialize as _, Serialize as _};
use openmls::prelude::*;
use openmls_basic_credential::{SignatureKeyPair, StorageId};
use openmls_rust_crypto::RustCrypto;
use openmls_traits::random::OpenMlsRand;
use openmls_traits::storage::StorageProvider as _;
use openmls_traits::types::HashType;

use crate::store::{unreadable, FileId, Provider, Saved, Store, StoredDevice, KEY_LENGTH};
use crate::{kind, Failure, Outcome};

pub const CIPHERSUITE: Ciphersuite = Ciphersuite::MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519;

pub struct Device {
    identity: Vec<u8>,
    signer: SignatureKeyPair,
    crypto: RustCrypto,
    store: Store,
    /// Groups read from the store so far. One is dropped whenever an
    /// operation on it fails, so memory is never ahead of what was saved.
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

/// The identity in a key package's credential, once its signature checks
/// out: who a device that claims the package will be adding.
pub fn key_package_identity(bytes: &[u8]) -> Outcome<Vec<u8>> {
    let message =
        MlsMessageIn::tls_deserialize_exact(bytes).map_err(|_| Failure::InvalidKeyPackage)?;
    let MlsMessageBodyIn::KeyPackage(key_package) = message.extract() else {
        return Err(Failure::InvalidKeyPackage);
    };
    let key_package = key_package
        .validate(&RustCrypto::default(), ProtocolVersion::Mls10)
        .map_err(|_| Failure::InvalidKeyPackage)?;
    if key_package.ciphersuite() != CIPHERSUITE {
        return Err(Failure::InvalidKeyPackage);
    }
    identity_of(key_package.leaf_node().credential())
}

/// A key for a new store, from the same random source OpenMLS draws on.
pub fn create_store_key() -> Outcome<Vec<u8>> {
    RustCrypto::default()
        .random_vec(KEY_LENGTH)
        .map_err(|_| Failure::Internal)
}

/// What a staged commit is remembered by, to know it when the server hands
/// it back: a device cannot open its own commit to look inside.
fn digest(provider: &Provider, message: &[u8]) -> Outcome<Vec<u8>> {
    provider
        .crypto()
        .hash(HashType::Sha2_256, message)
        .map_err(|_| Failure::Internal)
}

/// The key `openmls_basic_credential` stores a signature key pair under, a
/// copy of its private `id`; recheck it when that crate's pin moves.
fn signer_storage_id(public_key: &[u8]) -> Vec<u8> {
    let mut id = public_key.to_vec();
    id.extend_from_slice(b"RustCryptoSignatureKey");
    id.extend_from_slice(&(CIPHERSUITE.signature_algorithm() as u16).to_be_bytes());
    id
}

fn loaded<'g>(
    groups: &'g mut HashMap<Vec<u8>, MlsGroup>,
    provider: &Provider,
    group_id: &[u8],
) -> Outcome<&'g mut MlsGroup> {
    if !groups.contains_key(group_id) {
        let group = MlsGroup::load(provider.storage(), &GroupId::from_slice(group_id))
            .map_err(|error| unreadable(&error))?
            .ok_or(Failure::UnknownGroup)?;
        groups.insert(group_id.to_vec(), group);
    }
    groups.get_mut(group_id).ok_or(Failure::UnknownGroup)
}

impl Device {
    /// `file` is the path and key of the encrypted store to make; without
    /// it the device lives in memory and is gone when it is closed.
    pub fn create(identity: &[u8], file: Option<(&[u8], &[u8])>) -> Outcome<Self> {
        if identity.is_empty() {
            return Err(Failure::BadRequest);
        }
        let store = match file {
            Some((path, key)) => Store::create(path, key)?,
            None => Store::in_memory()?,
        };
        let crypto = RustCrypto::default();
        store.begin()?;
        let made = (|| {
            if store.device()?.is_some() {
                return Err(Failure::StoreExists);
            }
            let signer = SignatureKeyPair::new(CIPHERSUITE.signature_algorithm())
                .map_err(|_| Failure::Mls)?;
            signer
                .store(store.provider(&crypto).storage())
                .map_err(|_| Failure::Storage)?;
            store.set_device(&StoredDevice {
                identity: identity.to_vec(),
                signature_public_key: signer.to_public_vec(),
            })?;
            Ok(signer)
        })();
        // A device whose save may not be on disk is still returned: if power
        // loss rolls it back, the file no longer opens and a new one is made.
        let signer = match made.and_then(|signer| store.commit().map(|_| signer)) {
            Ok(signer) => signer,
            Err(failure) => {
                let _ = store.rollback();
                return Err(failure);
            }
        };
        Ok(Self {
            identity: identity.to_vec(),
            signer,
            crypto,
            store,
            groups: HashMap::new(),
        })
    }

    pub fn open(path: &[u8], key: &[u8]) -> Outcome<Self> {
        let store = Store::open(path, key)?;
        let crypto = RustCrypto::default();
        let stored = store.device()?.ok_or(Failure::InvalidState)?;
        // `SignatureKeyPair::read` turns a failed read into "no key", which
        // would report a passing I/O error as a damaged store.
        let signer: SignatureKeyPair = store
            .provider(&crypto)
            .storage()
            .signature_key_pair(&StorageId::from(signer_storage_id(
                &stored.signature_public_key,
            )))
            .map_err(|error| unreadable(&error))?
            .ok_or(Failure::InvalidState)?;
        Ok(Self {
            identity: stored.identity,
            signer,
            crypto,
            store,
            groups: HashMap::new(),
        })
    }

    /// The store's file, or none for a device in memory.
    pub fn file(&self) -> Option<FileId> {
        self.store.file()
    }

    /// Runs `work` in one transaction of the store: saved before this
    /// returns, or not at all. `group_id` names the one group `work` can
    /// change, when there is one. `keep_unsynced` returns the result of a
    /// save that is in the file but not known to be on disk; leave it off
    /// for anything that hands out what a message key encrypted, since power
    /// loss could roll the key back and it would be used again.
    pub fn transaction<T>(
        &mut self,
        group_id: Option<&[u8]>,
        keep_unsynced: bool,
        work: impl FnOnce(&mut Self) -> Outcome<T>,
    ) -> Outcome<T> {
        // Only a panic inside an earlier operation leaves one open.
        if self.store.in_transaction() {
            self.groups.clear();
            self.store.rollback()?;
        }
        self.store.begin()?;
        let result = work(self);
        // SQLite ends the transaction itself when a write fails badly
        // enough (a full disk, an I/O error); OpenMLS may have reported that
        // write as something else.
        let ended = !self.store.in_transaction();
        let result = match result {
            Ok(value) => match self.store.commit() {
                Ok(Saved::Synced) => Ok(value),
                Ok(Saved::Unsynced) if keep_unsynced => Ok(value),
                Ok(Saved::Unsynced) => Err(Failure::Storage),
                Err(failure) => Err(failure),
            },
            Err(_) if ended => Err(Failure::Storage),
            Err(failure) => Err(failure),
        };
        if result.is_err() {
            if self.store.in_transaction() {
                let _ = self.store.rollback();
            }
            match group_id {
                Some(group_id) => {
                    self.groups.remove(group_id);
                }
                None => self.groups.clear(),
            }
        }
        result
    }

    /// The public half of the key this device signs with: what its
    /// credential carries in every group, and nothing secret.
    pub fn public_key(&self) -> Vec<u8> {
        self.signer.to_public_vec()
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
        let provider = self.store.provider(&self.crypto);
        (0..count)
            .map(|_| {
                let bundle = KeyPackage::builder()
                    .build(
                        CIPHERSUITE,
                        &provider,
                        &self.signer,
                        self.credential_with_key(),
                    )
                    .map_err(|error| match error {
                        KeyPackageNewError::StorageError => Failure::Storage,
                        _ => Failure::Mls,
                    })?;
                message_bytes(&MlsMessageOut::from(bundle.key_package().clone()))
            })
            .collect()
    }

    pub fn create_group(&mut self, group_id: &[u8]) -> Outcome<()> {
        if group_id.is_empty() {
            return Err(Failure::BadRequest);
        }
        let provider = self.store.provider(&self.crypto);
        match loaded(&mut self.groups, &provider, group_id) {
            Ok(_) => return Err(Failure::GroupExists),
            Err(Failure::UnknownGroup) => {}
            Err(failure) => return Err(failure),
        }
        let group = MlsGroup::new_with_group_id(
            &provider,
            &self.signer,
            &create_config(),
            GroupId::from_slice(group_id),
            self.credential_with_key(),
        )
        .map_err(|error| match error {
            NewGroupError::StorageError(_) => Failure::Storage,
            _ => Failure::Mls,
        })?;
        self.groups.insert(group_id.to_vec(), group);
        Ok(())
    }

    /// Stages the commit: the group changes only when it is merged.
    pub fn add_members(
        &mut self,
        group_id: &[u8],
        key_packages: &[Vec<u8>],
    ) -> Outcome<(Vec<u8>, Vec<u8>)> {
        let provider = self.store.provider(&self.crypto);
        let key_packages = key_packages
            .iter()
            .map(|bytes| {
                let message = MlsMessageIn::tls_deserialize_exact(bytes.as_slice())
                    .map_err(|_| Failure::InvalidKeyPackage)?;
                let MlsMessageBodyIn::KeyPackage(key_package) = message.extract() else {
                    return Err(Failure::InvalidKeyPackage);
                };
                key_package
                    .validate(provider.crypto(), ProtocolVersion::Mls10)
                    .map_err(|_| Failure::InvalidKeyPackage)
            })
            .collect::<Outcome<Vec<KeyPackage>>>()?;
        if key_packages.iter().any(|k| k.ciphersuite() != CIPHERSUITE) {
            return Err(Failure::InvalidKeyPackage);
        }
        let group = loaded(&mut self.groups, &provider, group_id)?;
        if group.pending_commit().is_some() {
            return Err(Failure::PendingCommit);
        }
        let (commit, welcome, _) = group
            .add_members(&provider, &self.signer, &key_packages)
            // Staging a commit that is already built fails only on a write:
            // OpenMLS reports a failed write of the message secrets, made
            // while it encrypts the commit, as a library error.
            .map_err(|error| match error {
                AddMembersError::StorageError(_) | AddMembersError::CommitBuilderStageError(_) => {
                    Failure::Storage
                }
                _ => Failure::Mls,
            })?;
        let commit = message_bytes(&commit)?;
        self.store
            .set_staged_commit(group_id, &digest(&provider, &commit)?)?;
        Ok((commit, message_bytes(&welcome)?))
    }

    /// Stages the commit: the group changes only when it is merged.
    pub fn remove_members(&mut self, group_id: &[u8], identities: &[Vec<u8>]) -> Outcome<Vec<u8>> {
        let provider = self.store.provider(&self.crypto);
        let group = loaded(&mut self.groups, &provider, group_id)?;
        if group.pending_commit().is_some() {
            return Err(Failure::PendingCommit);
        }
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
            .remove_members(&provider, &self.signer, &leaves)
            // As in `add_members`: staging fails only on a write.
            .map_err(|error| match error {
                RemoveMembersError::StorageError(_)
                | RemoveMembersError::CommitBuilderStageError(_) => Failure::Storage,
                _ => Failure::Mls,
            })?;
        let commit = message_bytes(&commit)?;
        self.store
            .set_staged_commit(group_id, &digest(&provider, &commit)?)?;
        Ok(commit)
    }

    /// Applies the staged commit, once the server has accepted it. Returns
    /// the group's new epoch. `commit` is the commit the server answered
    /// for: an answer that arrives after that commit was settled another way
    /// must not merge a later one, which the server has not seen.
    pub fn merge_pending_commit(&mut self, group_id: &[u8], commit: &[u8]) -> Outcome<u64> {
        let provider = self.store.provider(&self.crypto);
        let group = loaded(&mut self.groups, &provider, group_id)?;
        if group.pending_commit().is_none()
            || self.store.staged_commit(group_id)? != Some(digest(&provider, commit)?)
        {
            return Err(Failure::NoPendingCommit);
        }
        group
            .merge_pending_commit(&provider)
            .map_err(|error| match error {
                MergePendingCommitError::MergeCommitError(MergeCommitError::StorageError(_)) => {
                    Failure::Storage
                }
                _ => Failure::Mls,
            })?;
        self.store.forget_staged_commit(group_id)?;
        Ok(group.epoch().as_u64())
    }

    /// Drops the staged commit, once the server has refused it. With
    /// `commit`, only that commit: a group with none staged, or with a later
    /// one, is left alone, so a repeated or late call is safe. Without it,
    /// whichever commit is staged.
    pub fn clear_pending_commit(&mut self, group_id: &[u8], commit: Option<&[u8]>) -> Outcome<()> {
        let provider = self.store.provider(&self.crypto);
        let group = loaded(&mut self.groups, &provider, group_id)?;
        if group.pending_commit().is_none() {
            return Ok(());
        }
        if let Some(commit) = commit {
            if self.store.staged_commit(group_id)? != Some(digest(&provider, commit)?) {
                return Ok(());
            }
        }
        group
            .clear_pending_commit(provider.storage())
            .map_err(|_| Failure::Storage)?;
        self.store.forget_staged_commit(group_id)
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
        let provider = self.store.provider(&self.crypto);
        let invalid = |error: WelcomeError<rusqlite::Error>| match error {
            WelcomeError::StorageError(_) => Failure::Storage,
            _ => Failure::InvalidWelcome,
        };
        // OpenMLS takes the key package out of the store before it has
        // checked the whole welcome. The transaction puts it back when the
        // welcome fails, so the unchanged welcome can still be joined.
        let processed = ProcessedWelcome::new_from_welcome(&provider, &join_config(), welcome)
            .map_err(invalid)?;
        let group_id = processed.unverified_group_info().group_id().to_vec();
        // A group this device was removed from stays in its store, and a
        // welcome back into it takes its place. One it is still in is kept.
        let removed = match loaded(&mut self.groups, &provider, &group_id) {
            Ok(group) => !group.is_active(),
            Err(Failure::UnknownGroup) => false,
            Err(failure) => return Err(failure),
        };
        let mut builder = JoinBuilder::new(&provider, processed);
        if removed {
            builder = builder.replace_old_group();
        }
        let group = builder
            .build()
            .map_err(invalid)?
            .into_group(&provider)
            .map_err(invalid)?;
        self.groups.insert(group_id.clone(), group);
        Ok(group_id)
    }

    pub fn encrypt(&mut self, group_id: &[u8], plaintext: &[u8]) -> Outcome<Vec<u8>> {
        let provider = self.store.provider(&self.crypto);
        let group = loaded(&mut self.groups, &provider, group_id)?;
        if !group.is_active() {
            return Err(Failure::Mls);
        }
        // A message sent now would be in the epoch the staged commit ends;
        // the caller settles the commit first.
        if group.pending_commit().is_some() {
            return Err(Failure::PendingCommit);
        }
        if group.pending_proposals().next().is_some() {
            return Err(Failure::Mls);
        }
        // OpenMLS reports a failed write of the message secrets as a library
        // error, with nothing to tell it by. The checks above leave a failed
        // write as the cause.
        let message = group
            .create_message(&provider, &self.signer, plaintext)
            .map_err(|_| Failure::Storage)?;
        message_bytes(&message)
    }

    /// A message opens once, since opening it uses up its key. What it
    /// opened to is kept beside the key's removal, in the same transaction,
    /// and the same bytes return it again until `forget_opened`: an app
    /// stopped before it saved the text loses nothing.
    pub fn process_message(&mut self, group_id: &[u8], message: &[u8]) -> Outcome<Opened> {
        let bytes = message;
        let provider = self.store.provider(&self.crypto);
        let message_digest = digest(&provider, bytes)?;
        if let Some(opened) = self.store.opened(group_id, &message_digest)? {
            return Ok(opened);
        }
        let message =
            MlsMessageIn::tls_deserialize_exact(bytes).map_err(|_| Failure::InvalidMessage)?;
        let protocol_message = message
            .try_into_protocol_message()
            .map_err(|_| Failure::InvalidMessage)?;
        let is_commit = protocol_message.content_type() == ContentType::Commit;
        let group = loaded(&mut self.groups, &provider, group_id)?;
        let processed = group
            .process_message(&provider, protocol_message)
            // OpenMLS reports a failed read of this device's own epoch keys
            // as a missing key; nothing in the message can cause it.
            .map_err(|error| match error {
                ProcessMessageError::StorageError(_)
                | ProcessMessageError::InvalidCommit(StageCommitError::MissingDecryptionKey) => {
                    Failure::Storage
                }
                _ => Failure::InvalidMessage,
            })?;
        let sender_identity = identity_of(processed.credential())?;
        let merged = |error: MergeCommitError<rusqlite::Error>| match error {
            MergeCommitError::StorageError(_) => Failure::Storage,
            _ => Failure::Mls,
        };
        let (kind, plaintext) = match processed.into_content() {
            ProcessedMessageContent::ApplicationMessage(message) => {
                (kind::APPLICATION, message.into_bytes())
            }
            // Merging another device's commit also drops a commit staged
            // here: the server took theirs for this epoch, so ours can never
            // be accepted.
            ProcessedMessageContent::StagedCommitMessage(commit) => {
                group
                    .merge_staged_commit(&provider, *commit)
                    .map_err(merged)?;
                self.store.forget_staged_commit(group_id)?;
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
                    .map_err(|_| Failure::Storage)?;
                (kind::PROPOSAL, Vec::new())
            }
            // The commit staged here, handed back by the server: it was
            // accepted. Who sent a message is not proven until it is opened,
            // and a device cannot open its own, so only the exact bytes that
            // were staged count; anything else of its own changes nothing.
            ProcessedMessageContent::OwnPendingCommit
            | ProcessedMessageContent::OwnPrivateMessage => {
                let staged = is_commit
                    && group.pending_commit().is_some()
                    && self.store.staged_commit(group_id)? == Some(digest(&provider, bytes)?);
                if staged {
                    group
                        .merge_pending_commit(&provider)
                        .map_err(|error| match error {
                            MergePendingCommitError::MergeCommitError(error) => merged(error),
                            _ => Failure::Mls,
                        })?;
                    self.store.forget_staged_commit(group_id)?;
                }
                (kind::OWN, Vec::new())
            }
        };
        let opened = Opened {
            kind,
            epoch: group.epoch().as_u64(),
            sender_identity: if kind == kind::OWN {
                Vec::new()
            } else {
                sender_identity
            },
            plaintext,
        };
        if kind == kind::APPLICATION {
            self.store.set_opened(group_id, &message_digest, &opened)?;
        }
        Ok(opened)
    }

    /// Drops what the group's messages opened to, once the app has saved it.
    pub fn forget_opened(&mut self, group_id: &[u8]) -> Outcome<()> {
        self.store.forget_opened(group_id)
    }

    pub fn group_members(&mut self, group_id: &[u8]) -> Outcome<Vec<Vec<u8>>> {
        let provider = self.store.provider(&self.crypto);
        loaded(&mut self.groups, &provider, group_id)?
            .members()
            .map(|member| identity_of(&member.credential))
            .collect()
    }
}
