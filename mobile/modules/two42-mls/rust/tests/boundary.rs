//! The byte boundary the Swift and Kotlin bindings call, on the stable
//! compiler: the C functions' edge cases, every input in the fuzz corpus,
//! and a fixed sweep of changed inputs through each fuzz target. A reply is
//! always framed, a failure is always a known code, and nothing panics.

mod harness;

use harness::{c_call, check, TARGETS};
use two42_mls_core::{encode_fields, op};

extern "C" {
    fn two42_mls_call(op: u32, input: *const u8, input_len: usize, out_len: *mut usize) -> *mut u8;
    fn two42_mls_free(reply: *mut u8, len: usize);
}

#[test]
fn a_null_input_with_no_length_is_an_empty_request() {
    let mut len = usize::MAX;
    // SAFETY: a null input with a zero length is allowed by the header, and
    // the reply is freed once with its own length.
    let reply = unsafe {
        let reply = two42_mls_call(op::CREATE_STORE_KEY, std::ptr::null(), 0, &mut len);
        let copy = std::slice::from_raw_parts(reply, len).to_vec();
        two42_mls_free(reply, len);
        copy
    };
    check(&reply);
    assert_eq!(reply[0], 0);
    // SAFETY: freeing null is a no-op.
    unsafe { two42_mls_free(std::ptr::null_mut(), 0) };
}

#[test]
fn every_operation_number_answers_with_a_known_code() {
    let inputs: [Vec<u8>; 4] = [
        vec![],
        encode_fields(&[b""]),
        encode_fields(&[&0u32.to_be_bytes(), b"group"]),
        vec![0, 0, 0, 9, 1],
    ];
    for operation in (0..=20).chain([u32::MAX]) {
        // These two would open files; `scenarios.rs` covers them.
        if operation == op::CREATE_DEVICE || operation == op::OPEN_DEVICE {
            continue;
        }
        for input in &inputs {
            check(&c_call(operation, input));
        }
    }
}

#[test]
fn the_fuzz_corpus_replays() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("fuzz/corpus");
    let mut replayed = 0;
    for (name, target) in TARGETS {
        let folder = root.join(name);
        let entries =
            std::fs::read_dir(&folder).unwrap_or_else(|e| panic!("{}: {e}", folder.display()));
        for entry in entries {
            let path = entry.unwrap().path();
            let _ = target(&std::fs::read(&path).unwrap());
            replayed += 1;
        }
    }
    assert!(replayed > 0, "an empty corpus");
}

/// The targets' real inputs work unchanged, so a change the fuzzer makes
/// is what fails, not the fixture.
#[test]
fn the_unchanged_inputs_succeed() {
    use harness::{key_package, process_message, welcome};
    assert_eq!(process_message(&[0]), 0, "Ann's message");
    assert_eq!(process_message(&[1]), 0, "Ann's commit");
    assert_eq!(welcome(&[0]), 0, "Ann's welcome");
    assert_eq!(key_package(&[0]), 0, "Dan's key package");
}

/// A small fixed generator, so a failure here repeats exactly.
struct XorShift(u64);

impl XorShift {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }

    /// Mostly zeros with a few changed bytes, so the real input underneath
    /// stays close enough to pass the first checks.
    fn input(&mut self) -> Vec<u8> {
        let len = (self.next() % 300) as usize;
        let mut out = vec![0u8; len];
        let changes = 1 + self.next() % 4;
        for _ in 0..changes {
            if len == 0 {
                break;
            }
            let at = (self.next() as usize) % len;
            out[at] = self.next() as u8;
        }
        if let Some(first) = out.first_mut() {
            *first = self.next() as u8;
        }
        out
    }
}

#[test]
fn a_fixed_sweep_through_every_target() {
    for (seed, (_, target)) in TARGETS.iter().enumerate() {
        let mut random = XorShift(0x2420_0000 + seed as u64);
        for _ in 0..150 {
            let _ = target(&random.input());
        }
    }
}
