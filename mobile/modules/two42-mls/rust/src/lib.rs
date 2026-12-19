//! The OpenMLS calls the two42 phone app makes, behind one function that
//! takes bytes and returns bytes. Every cryptographic step is OpenMLS's or
//! its default provider's, and a device's state is kept by OpenMLS's SQLite
//! storage provider in a SQLCipher database; this crate only frames
//! requests, opens that database and keeps the devices a process has open.
//!
//! Nothing here logs, and an error leaves as a code alone, never as bytes of
//! a key, a message or a state.

mod backup;
mod device;
mod ffi;
#[cfg(test)]
mod interop_vectors;
#[cfg(target_os = "android")]
mod jni;
mod store;
mod wire;

use std::collections::HashMap;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::{Mutex, OnceLock};

use device::Device;
pub use wire::{decode_fields, encode_fields};

/// Why a call failed. The numbers are shared with the TypeScript wrapper.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum Failure {
    BadRequest = 1,
    UnknownDevice = 2,
    UnknownGroup = 3,
    InvalidKeyPackage = 4,
    InvalidMessage = 5,
    InvalidWelcome = 6,
    UnknownMember = 7,
    InvalidState = 8,
    GroupExists = 9,
    Mls = 10,
    /// A commit is staged in the group; merge or clear it first.
    PendingCommit = 11,
    /// Nothing is staged in the group, or not the commit that was named.
    NoPendingCommit = 12,
    /// The store could not be read or written. Nothing changed.
    Storage = 13,
    /// The file already holds a device.
    StoreExists = 14,
    /// The file is the store of a device this process already has open.
    StoreInUse = 15,
    /// The backup did not open with that key, or was changed.
    WrongKey = 16,
    Internal = 255,
}

pub type Outcome<T> = Result<T, Failure>;

/// The operations, numbered as the TypeScript wrapper numbers them.
pub mod op {
    pub const CREATE_DEVICE: u32 = 1;
    pub const OPEN_DEVICE: u32 = 2;
    pub const CLOSE_DEVICE: u32 = 4;
    pub const CREATE_KEY_PACKAGES: u32 = 5;
    pub const CREATE_GROUP: u32 = 6;
    pub const ADD_MEMBERS: u32 = 7;
    pub const REMOVE_MEMBERS: u32 = 8;
    pub const JOIN_FROM_WELCOME: u32 = 9;
    pub const ENCRYPT: u32 = 10;
    pub const PROCESS_MESSAGE: u32 = 11;
    pub const GROUP_MEMBERS: u32 = 12;
    pub const CREATE_STORE_KEY: u32 = 13;
    pub const MERGE_PENDING_COMMIT: u32 = 14;
    pub const CLEAR_PENDING_COMMIT: u32 = 15;
    pub const DEVICE_PUBLIC_KEY: u32 = 16;
    pub const FORGET_OPENED: u32 = 17;
    pub const KEY_PACKAGE_IDENTITY: u32 = 18;
    pub const BACKUP_SEAL: u32 = 19;
    pub const BACKUP_OPEN: u32 = 20;
}

/// What `PROCESS_MESSAGE` opened.
pub mod kind {
    pub const APPLICATION: u8 = 1;
    pub const COMMIT: u8 = 2;
    pub const PROPOSAL: u8 = 3;
    /// A commit that removed this device; the group is closed to it now.
    pub const REMOVED: u8 = 4;
    /// This device's own message, handed back by the server; nothing to open.
    pub const OWN: u8 = 5;
}

struct Devices {
    next: u32,
    open: HashMap<u32, Device>,
}

fn devices() -> &'static Mutex<Devices> {
    static DEVICES: OnceLock<Mutex<Devices>> = OnceLock::new();
    DEVICES.get_or_init(|| {
        Mutex::new(Devices {
            next: 1,
            open: HashMap::new(),
        })
    })
}

/// Runs one operation. The reply is a status byte, zero for success or a
/// [`Failure`] number, followed on success by the reply's fields.
pub fn call(op: u32, input: &[u8]) -> Vec<u8> {
    let result = catch_unwind(AssertUnwindSafe(|| dispatch(op, input)));
    match result {
        Ok(Ok(fields)) => {
            let refs: Vec<&[u8]> = fields.iter().map(Vec::as_slice).collect();
            let mut reply = vec![0u8];
            reply.extend_from_slice(&encode_fields(&refs));
            reply
        }
        Ok(Err(failure)) => vec![failure as u8],
        Err(_) => vec![Failure::Internal as u8],
    }
}

fn handle_of(field: &[u8]) -> Outcome<u32> {
    let bytes: [u8; 4] = field.try_into().map_err(|_| Failure::BadRequest)?;
    Ok(u32::from_be_bytes(bytes))
}

fn dispatch(op: u32, input: &[u8]) -> Outcome<Vec<Vec<u8>>> {
    let fields = decode_fields(input)?;
    // A panic while the lock is held poisons it; the map itself is still
    // sound, since a device is only ever changed through OpenMLS's own calls.
    let mut devices = devices().lock().unwrap_or_else(|e| e.into_inner());

    let insert = |devices: &mut Devices, device: Device| {
        let handle = devices.next;
        devices.next = devices.next.wrapping_add(1).max(1);
        devices.open.insert(handle, device);
        vec![handle.to_be_bytes().to_vec()]
    };

    // Two connections to one file would each keep their own copy of a
    // group in memory, and the second to send would reuse a message key.
    // The file is known by what it is, not by how its path was spelled, so
    // a link to it or another spelling is the same file.
    let unused = |devices: &Devices, path: &[u8]| match store::file_id(path) {
        Some(file) if devices.open.values().any(|d| d.file() == Some(file)) => {
            Err(Failure::StoreInUse)
        }
        _ => Ok(()),
    };

    match (op, fields.as_slice()) {
        (op::CREATE_STORE_KEY, []) => Ok(vec![device::create_store_key()?]),
        (op::BACKUP_SEAL, [key, plaintext]) => Ok(vec![backup::seal(key, plaintext)?]),
        (op::BACKUP_OPEN, [key, sealed]) => Ok(vec![backup::open(key, sealed)?]),
        (op::KEY_PACKAGE_IDENTITY, [key_package]) => {
            Ok(vec![device::key_package_identity(key_package)?])
        }
        (op::CREATE_DEVICE, [identity]) => {
            let device = Device::create(identity, None)?;
            Ok(insert(&mut devices, device))
        }
        (op::CREATE_DEVICE, [identity, path, key]) => {
            unused(&devices, path)?;
            let device = Device::create(identity, Some((path, key)))?;
            Ok(insert(&mut devices, device))
        }
        (op::OPEN_DEVICE, [path, key]) => {
            unused(&devices, path)?;
            let device = Device::open(path, key)?;
            Ok(insert(&mut devices, device))
        }
        (op::CLOSE_DEVICE, [handle]) => {
            devices.open.remove(&handle_of(handle)?);
            Ok(vec![])
        }
        (op::DEVICE_PUBLIC_KEY, [handle]) => {
            let device = devices
                .open
                .get(&handle_of(handle)?)
                .ok_or(Failure::UnknownDevice)?;
            Ok(vec![device.public_key()])
        }
        (_, [handle, rest @ ..]) => {
            let device = devices
                .open
                .get_mut(&handle_of(handle)?)
                .ok_or(Failure::UnknownDevice)?;
            // Every operation but these two names its group first.
            let group_id = match op {
                op::CREATE_KEY_PACKAGES | op::JOIN_FROM_WELCOME => None,
                _ => rest.first().map(Vec::as_slice),
            };
            // An opened message whose save is only in doubt still returns its
            // text: if power loss rolls it back, it opens again. A send,
            // a staged commit or anything else is refused instead.
            let keep_unsynced = op == op::PROCESS_MESSAGE;
            device.transaction(group_id, keep_unsynced, |device| match (op, rest) {
                (op::CREATE_KEY_PACKAGES, [count]) => {
                    device.create_key_packages(handle_of(count)? as usize)
                }
                (op::CREATE_GROUP, [group_id]) => {
                    device.create_group(group_id)?;
                    Ok(vec![])
                }
                (op::ADD_MEMBERS, [group_id, key_packages @ ..]) if !key_packages.is_empty() => {
                    let (commit, welcome) = device.add_members(group_id, key_packages)?;
                    Ok(vec![commit, welcome])
                }
                (op::REMOVE_MEMBERS, [group_id, identities @ ..]) if !identities.is_empty() => {
                    Ok(vec![device.remove_members(group_id, identities)?])
                }
                (op::MERGE_PENDING_COMMIT, [group_id, commit]) => Ok(vec![device
                    .merge_pending_commit(group_id, commit)?
                    .to_be_bytes()
                    .to_vec()]),
                (op::CLEAR_PENDING_COMMIT, [group_id]) => {
                    device.clear_pending_commit(group_id, None)?;
                    Ok(vec![])
                }
                (op::CLEAR_PENDING_COMMIT, [group_id, commit]) => {
                    device.clear_pending_commit(group_id, Some(commit))?;
                    Ok(vec![])
                }
                (op::JOIN_FROM_WELCOME, [welcome]) => Ok(vec![device.join_from_welcome(welcome)?]),
                (op::ENCRYPT, [group_id, plaintext]) => {
                    Ok(vec![device.encrypt(group_id, plaintext)?])
                }
                (op::PROCESS_MESSAGE, [group_id, message]) => {
                    let opened = device.process_message(group_id, message)?;
                    Ok(vec![
                        vec![opened.kind],
                        opened.epoch.to_be_bytes().to_vec(),
                        opened.sender_identity,
                        opened.plaintext,
                    ])
                }
                (op::GROUP_MEMBERS, [group_id]) => device.group_members(group_id),
                (op::FORGET_OPENED, [group_id]) => {
                    device.forget_opened(group_id)?;
                    Ok(vec![])
                }
                _ => Err(Failure::BadRequest),
            })
        }
        _ => Err(Failure::BadRequest),
    }
}
