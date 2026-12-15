//! The framing of a request and a reply: each field is a four-byte
//! big-endian length and then that many bytes.

use crate::{Failure, Outcome};

pub fn encode_fields(fields: &[&[u8]]) -> Vec<u8> {
    let size = fields.iter().map(|f| 4 + f.len()).sum();
    let mut out = Vec::with_capacity(size);
    for field in fields {
        out.extend_from_slice(&(field.len() as u32).to_be_bytes());
        out.extend_from_slice(field);
    }
    out
}

pub fn decode_fields(mut input: &[u8]) -> Outcome<Vec<Vec<u8>>> {
    let mut fields = Vec::new();
    while !input.is_empty() {
        let (length, rest) = input.split_first_chunk::<4>().ok_or(Failure::BadRequest)?;
        let length = u32::from_be_bytes(*length) as usize;
        if rest.len() < length {
            return Err(Failure::BadRequest);
        }
        let (field, rest) = rest.split_at(length);
        fields.push(field.to_vec());
        input = rest;
    }
    Ok(fields)
}
