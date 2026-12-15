//! The OpenMLS calls the two42 phone app makes, behind one function that
//! takes bytes and returns bytes. Every cryptographic step is OpenMLS's or
//! its default provider's; this crate only frames requests and keeps the
//! devices a process has open.
//!
//! Nothing here logs, and an error leaves as a code alone, never as bytes of
//! a key, a message or a state.

mod device;
mod ffi;
#[cfg(target_os = "android")]
mod jni;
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
    Internal = 255,
}

pub type Outcome<T> = Result<T, Failure>;

/// The operations, numbered as the TypeScript wrapper numbers them.
pub mod op {
    pub const CREATE_DEVICE: u32 = 1;
    pub const OPEN_DEVICE: u32 = 2;
    pub const EXPORT_STATE: u32 = 3;
    pub const CLOSE_DEVICE: u32 = 4;
    pub const CREATE_KEY_PACKAGES: u32 = 5;
    pub const CREATE_GROUP: u32 = 6;
    pub const ADD_MEMBERS: u32 = 7;
    pub const REMOVE_MEMBERS: u32 = 8;
    pub const JOIN_FROM_WELCOME: u32 = 9;
    pub const ENCRYPT: u32 = 10;
    pub const PROCESS_MESSAGE: u32 = 11;
    pub const GROUP_MEMBERS: u32 = 12;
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

    match (op, fields.as_slice()) {
        (op::CREATE_DEVICE, [identity]) => {
            let device = Device::create(identity)?;
            Ok(insert(&mut devices, device))
        }
        (op::OPEN_DEVICE, [state]) => {
            let device = Device::open(state)?;
            Ok(insert(&mut devices, device))
        }
        (op::CLOSE_DEVICE, [handle]) => {
            devices.open.remove(&handle_of(handle)?);
            Ok(vec![])
        }
        (_, [handle, rest @ ..]) => {
            let device = devices
                .open
                .get_mut(&handle_of(handle)?)
                .ok_or(Failure::UnknownDevice)?;
            match (op, rest) {
                (op::EXPORT_STATE, []) => Ok(vec![device.export_state()?]),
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
                _ => Err(Failure::BadRequest),
            }
        }
        _ => Err(Failure::BadRequest),
    }
}
