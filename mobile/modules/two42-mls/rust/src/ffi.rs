//! The C functions Swift calls. See `include/two42_mls.h`.

use std::slice;

/// Runs one operation and returns its reply, which the caller hands back to
/// [`two42_mls_free`] with the length written to `out_len`.
///
/// # Safety
/// `input` must point at `input_len` readable bytes (or be null with a zero
/// length) and `out_len` at a writable `usize`.
#[no_mangle]
pub unsafe extern "C" fn two42_mls_call(
    op: u32,
    input: *const u8,
    input_len: usize,
    out_len: *mut usize,
) -> *mut u8 {
    let input = if input.is_null() || input_len == 0 {
        &[][..]
    } else {
        slice::from_raw_parts(input, input_len)
    };
    let reply = crate::call(op, input).into_boxed_slice();
    *out_len = reply.len();
    Box::into_raw(reply) as *mut u8
}

/// Frees a reply from [`two42_mls_call`].
///
/// # Safety
/// `reply` and `len` must be exactly what one `two42_mls_call` returned, and
/// freed once.
#[no_mangle]
pub unsafe extern "C" fn two42_mls_free(reply: *mut u8, len: usize) {
    if !reply.is_null() {
        drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(
            reply, len,
        )));
    }
}
