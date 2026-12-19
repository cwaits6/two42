//! What the fuzz targets feed the module, shared with `tests/boundary.rs`
//! so the same inputs run on the stable compiler in every test run. Every
//! input goes in through `two42_mls_call`, the function Swift calls and the
//! one Kotlin's JNI entry point hands its bytes to.
//!
//! No path or key ever comes from an input: the targets that need a device
//! open a copy of a store this harness wrote to its own temporary folder.
#![allow(dead_code)]

use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};

use two42_mls_core::{decode_fields, encode_fields, op, Failure};

extern "C" {
    fn two42_mls_call(op: u32, input: *const u8, input_len: usize, out_len: *mut usize) -> *mut u8;
    fn two42_mls_free(reply: *mut u8, len: usize);
}

/// One call through the C function, its reply copied out and freed.
pub fn c_call(operation: u32, input: &[u8]) -> Vec<u8> {
    let mut len = 0usize;
    // SAFETY: `input` is a live slice and `len` a writable usize, and the
    // reply goes back to `two42_mls_free` once, with the length it came with.
    unsafe {
        let reply = two42_mls_call(operation, input.as_ptr(), input.len(), &mut len);
        assert!(!reply.is_null(), "a null reply");
        let copy = std::slice::from_raw_parts(reply, len).to_vec();
        two42_mls_free(reply, len);
        copy
    }
}

/// A reply is a status byte, then fields on success or nothing on failure,
/// and the status is never `Internal`: that is a panic the module caught.
pub fn check(reply: &[u8]) -> u8 {
    match reply.split_first() {
        Some((0, rest)) => {
            decode_fields(rest).expect("a success reply's fields are well framed");
            0
        }
        Some((&code, rest)) => {
            assert_ne!(code, Failure::Internal as u8, "the module panicked");
            assert!((1..=15).contains(&code), "an unknown failure code {code}");
            assert!(rest.is_empty(), "a failure carries bytes");
            code
        }
        None => panic!("an empty reply"),
    }
}

fn request(operation: u32, fields: &[&[u8]]) -> Vec<Vec<u8>> {
    let reply = c_call(operation, &encode_fields(fields));
    assert_eq!(reply.first(), Some(&0), "op {operation} failed: {reply:?}");
    decode_fields(&reply[1..]).unwrap()
}

/// Fields decode back to the bytes they came from.
pub fn wire(data: &[u8]) -> u8 {
    match decode_fields(data) {
        Ok(fields) => {
            let refs: Vec<&[u8]> = fields.iter().map(Vec::as_slice).collect();
            assert_eq!(encode_fields(&refs), data);
            0
        }
        Err(failure) => failure as u8,
    }
}

/// Any operation on any bytes, but the two that name a file: those would
/// write wherever an input pointed, and each new device would stay open.
/// No device is open here, so every handle is unknown.
pub fn call(data: &[u8]) -> u8 {
    let Some((&first, input)) = data.split_first() else {
        return check(&c_call(0, &[]));
    };
    let operation = if first == 0xff {
        u32::MAX
    } else {
        u32::from(first)
    };
    if operation == op::CREATE_DEVICE || operation == op::OPEN_DEVICE {
        return Failure::BadRequest as u8;
    }
    check(&c_call(operation, input))
}

const GROUP: &[u8] = b"fuzz-group";

struct Fixture {
    folder: PathBuf,
    key: Vec<u8>,
    /// Ann's store: in the group at its latest epoch.
    ann: PathBuf,
    /// Bob's store: in the group, one message and one commit behind.
    bob: PathBuf,
    /// Cal's store: holds the key package Ann's last welcome is for.
    cal: PathBuf,
    /// Ann's message, then her commit, neither yet seen by Bob.
    messages: [Vec<u8>; 2],
    welcome: Vec<u8>,
    /// A key package of Dan's, a device in no group.
    key_package: Vec<u8>,
}

fn fixture() -> &'static Mutex<Fixture> {
    static FIXTURE: OnceLock<Mutex<Fixture>> = OnceLock::new();
    FIXTURE.get_or_init(|| {
        let folder = std::env::temp_dir().join(format!("two42-mls-fuzz-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(&folder).unwrap();
        let key = request(op::CREATE_STORE_KEY, &[]).remove(0);
        let path = |name: &str| folder.join(name);
        let create = |identity: &str, file: &PathBuf| {
            request(
                op::CREATE_DEVICE,
                &[identity.as_bytes(), file.to_str().unwrap().as_bytes(), &key],
            )
            .remove(0)
        };
        let key_package = |device: &[u8]| {
            request(op::CREATE_KEY_PACKAGES, &[device, &1u32.to_be_bytes()]).remove(0)
        };
        let add = |device: &[u8], key_package: &[u8]| {
            let mut reply = request(op::ADD_MEMBERS, &[device, GROUP, key_package]);
            request(op::MERGE_PENDING_COMMIT, &[device, GROUP, &reply[0]]);
            (reply.remove(0), reply.remove(0))
        };

        let (ann_file, bob_file, cal_file) =
            (path("ann.store"), path("bob.store"), path("cal.store"));
        let ann = create("ann:phone", &ann_file);
        let bob = create("bob:phone", &bob_file);
        let cal = create("cal:phone", &cal_file);
        let dan = request(op::CREATE_DEVICE, &[b"dan:phone"]).remove(0);

        request(op::CREATE_GROUP, &[&ann, GROUP]);
        let (_, welcome) = add(&ann, &key_package(&bob));
        request(op::JOIN_FROM_WELCOME, &[&bob, &welcome]);
        let message = request(op::ENCRYPT, &[&ann, GROUP, b"Dinner at six"]).remove(0);
        let (commit, welcome) = add(&ann, &key_package(&cal));
        let dan_key_package = key_package(&dan);

        for device in [ann, bob, cal, dan] {
            request(op::CLOSE_DEVICE, &[&device]);
        }
        Mutex::new(Fixture {
            folder,
            key,
            ann: ann_file,
            bob: bob_file,
            cal: cal_file,
            messages: [message, commit],
            welcome,
            key_package: dan_key_package,
        })
    })
}

/// `real` with the input laid over it: each input byte is XORed onto the
/// byte at its place, bytes past the end are added, and a set top bit in
/// the first byte cuts the result to the input's length. An input of
/// zeros leaves the real bytes as they were.
fn overlay(real: &[u8], first: u8, edits: &[u8]) -> Vec<u8> {
    let mut out = real.to_vec();
    for (i, byte) in edits.iter().enumerate() {
        match out.get_mut(i) {
            Some(place) => *place ^= byte,
            None => out.push(*byte),
        }
    }
    if first & 0x80 != 0 {
        out.truncate(edits.len());
    }
    out
}

/// Runs `operation` on a fresh copy of `store`, so no input leaves anything
/// behind for the next one.
fn on_copy(fixture: &Fixture, store: &PathBuf, operation: u32, fields: &[&[u8]]) -> u8 {
    let work = fixture.folder.join("work.store");
    let _ = std::fs::remove_file(&work);
    std::fs::copy(store, &work).unwrap();
    let device = request(
        op::OPEN_DEVICE,
        &[work.to_str().unwrap().as_bytes(), &fixture.key],
    )
    .remove(0);
    let mut all: Vec<&[u8]> = vec![&device];
    all.extend_from_slice(fields);
    let status = check(&c_call(operation, &encode_fields(&all)));
    request(op::CLOSE_DEVICE, &[&device]);
    status
}

/// A changed copy of Ann's message or commit, opened by Bob.
pub fn process_message(data: &[u8]) -> u8 {
    let fixture = fixture().lock().unwrap_or_else(|e| e.into_inner());
    let first = data.first().copied().unwrap_or(0);
    let real = &fixture.messages[usize::from(first & 1)];
    let message = overlay(real, first, data.get(1..).unwrap_or_default());
    on_copy(
        &fixture,
        &fixture.bob,
        op::PROCESS_MESSAGE,
        &[GROUP, &message],
    )
}

/// A changed copy of Ann's welcome, joined by Cal.
pub fn welcome(data: &[u8]) -> u8 {
    let fixture = fixture().lock().unwrap_or_else(|e| e.into_inner());
    let first = data.first().copied().unwrap_or(0);
    let welcome = overlay(&fixture.welcome, first, data.get(1..).unwrap_or_default());
    on_copy(&fixture, &fixture.cal, op::JOIN_FROM_WELCOME, &[&welcome])
}

/// A changed copy of Dan's key package, read by the identity check the app
/// runs before an add, then added by Ann. Returns the add's status.
pub fn key_package(data: &[u8]) -> u8 {
    let fixture = fixture().lock().unwrap_or_else(|e| e.into_inner());
    let first = data.first().copied().unwrap_or(0);
    let key_package = overlay(
        &fixture.key_package,
        first,
        data.get(1..).unwrap_or_default(),
    );
    check(&c_call(
        op::KEY_PACKAGE_IDENTITY,
        &encode_fields(&[&key_package]),
    ));
    on_copy(
        &fixture,
        &fixture.ann,
        op::ADD_MEMBERS,
        &[GROUP, &key_package],
    )
}

/// The targets by name, as `fuzz/fuzz_targets/` and `fuzz/corpus/` name them.
/// Runs one input and returns the status of the call it made last.
pub type Target = fn(&[u8]) -> u8;

pub const TARGETS: [(&str, Target); 5] = [
    ("wire", wire),
    ("call", call),
    ("process_message", process_message),
    ("welcome", welcome),
    ("key_package", key_package),
];
