//! A test's view of the crate: the same framed calls the phone app makes.
#![allow(dead_code)]

use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};

use rusqlite::types::Value;
use two42_mls_core::{call, decode_fields, encode_fields, op};

pub const APPLICATION: u8 = 1;
pub const COMMIT: u8 = 2;
pub const REMOVED: u8 = 4;
pub const OWN: u8 = 5;

pub fn request(operation: u32, fields: &[&[u8]]) -> Result<Vec<Vec<u8>>, u8> {
    let reply = call(operation, &encode_fields(fields));
    match reply.split_first() {
        Some((0, rest)) => Ok(decode_fields(rest).expect("a well-formed reply")),
        Some((code, _)) => Err(*code),
        None => panic!("an empty reply"),
    }
}

pub struct Opened {
    pub kind: u8,
    pub epoch: u64,
    pub sender: Vec<u8>,
    pub plaintext: Vec<u8>,
}

/// A folder for one test's store files, removed when the test ends.
pub struct Folder(PathBuf);

impl Folder {
    pub fn new(name: &str) -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let unique = format!(
            "two42-mls-{}-{}-{name}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        );
        let path = std::env::temp_dir().join(unique);
        // One left by an earlier run under the same process id is that
        // run's, and would hand this test its old store files.
        let _ = std::fs::remove_dir_all(&path);
        std::fs::create_dir(&path).unwrap();
        Self(path)
    }

    pub fn file(&self, name: &str) -> String {
        self.0.join(name).to_str().unwrap().to_owned()
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

pub fn store_key() -> Vec<u8> {
    request(op::CREATE_STORE_KEY, &[]).unwrap().remove(0)
}

/// The test's own connection to a store file, beside the device's.
pub fn connect(path: &str, key: &[u8]) -> rusqlite::Connection {
    let connection = rusqlite::Connection::open(path).unwrap();
    let hex: String = key.iter().map(|byte| format!("{byte:02x}")).collect();
    connection
        .pragma_update(None, "key", format!("x'{hex}'"))
        .unwrap();
    connection
}

pub type Rows = Vec<(String, Vec<Vec<Value>>)>;

/// Every row of every table in a store, in an order that does not depend on
/// when a row was written. Leaves out the count of saved transactions, which
/// every write moves.
pub fn rows(path: &str, key: &[u8]) -> Rows {
    let connection = connect(path, key);
    let tables: Vec<String> = connection
        .prepare(
            "SELECT name FROM sqlite_master
             WHERE type = 'table' AND name <> 'two42_commits' ORDER BY name",
        )
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert!(tables.iter().any(|table| table == "openmls_group_data"));
    tables
        .into_iter()
        .map(|table| {
            let mut statement = connection
                .prepare(&format!("SELECT * FROM \"{table}\""))
                .unwrap();
            let columns = statement.column_count();
            let mut found: Vec<Vec<Value>> = statement
                .query_map([], |row| {
                    Ok((0..columns).map(|at| row.get_unwrap(at)).collect())
                })
                .unwrap()
                .map(Result::unwrap)
                .collect();
            found.sort_by_cached_key(|row| format!("{row:?}"));
            (table, found)
        })
        .collect()
}

fn is_message_secrets(table: &str, row: &[Value]) -> bool {
    table == "openmls_group_data"
        && row
            .iter()
            .any(|value| *value == Value::Text("message_secrets".into()))
}

fn json_differences(
    path: String,
    found: &serde_json::Value,
    expected: &serde_json::Value,
    out: &mut Vec<String>,
) {
    use serde_json::Value::{Array, Object};
    match (found, expected) {
        (Object(found), Object(expected)) => {
            for key in found.keys().chain(expected.keys()) {
                match (found.get(key), expected.get(key)) {
                    (Some(a), Some(b)) => json_differences(format!("{path}.{key}"), a, b, out),
                    _ => out.push(format!("{path}.{key}")),
                }
            }
            out.dedup();
        }
        (Array(found), Array(expected)) if found.len() == expected.len() => {
            for (at, (a, b)) in found.iter().zip(expected).enumerate() {
                json_differences(format!("{path}[{at}]"), a, b, out);
            }
        }
        _ if found != expected => out.push(path),
        _ => {}
    }
}

/// Compares two stores row by row. Every row has to be the same but the
/// message secrets of a group, and for those the result names each place
/// inside them that differs. Never prints a row: rows hold key material.
#[track_caller]
pub fn differences(found: &Rows, expected: &Rows) -> Vec<String> {
    assert_eq!(found.len(), expected.len(), "the stores' tables differ");
    let mut inside = Vec::new();
    for ((table, found), (expected_table, expected)) in found.iter().zip(expected) {
        assert_eq!(table, expected_table, "the stores' tables differ");
        let extra: Vec<_> = found.iter().filter(|row| !expected.contains(row)).collect();
        let missing: Vec<_> = expected.iter().filter(|row| !found.contains(row)).collect();
        assert_eq!(found.len(), expected.len(), "{table} gained or lost rows");
        assert!(
            extra.iter().all(|row| is_message_secrets(table, row)),
            "{table} has a changed row that is not a group's message secrets"
        );
        for row in extra {
            let other = missing
                .iter()
                .find(|other| other[..3] == row[..3])
                .expect("message secrets for the same group");
            let json = |row: &[Value]| -> serde_json::Value {
                let Some(Value::Blob(blob)) = row.last() else {
                    panic!("message secrets without a value")
                };
                serde_json::from_slice(blob).unwrap()
            };
            json_differences(String::new(), &json(row), &json(other), &mut inside);
        }
    }
    inside
}

#[track_caller]
pub fn assert_same_rows(found: &Rows, expected: &Rows) {
    assert_eq!(differences(found, expected), Vec::<String>::new());
}

pub struct Device(pub [u8; 4]);

impl Device {
    pub fn create(identity: &str) -> Self {
        let reply = request(op::CREATE_DEVICE, &[identity.as_bytes()]).unwrap();
        Self(reply[0].as_slice().try_into().unwrap())
    }

    /// A device whose state is the encrypted file at `path`.
    pub fn create_in(identity: &str, path: &str, key: &[u8]) -> Result<Self, u8> {
        let reply = request(
            op::CREATE_DEVICE,
            &[identity.as_bytes(), path.as_bytes(), key],
        )?;
        Ok(Self(reply[0].as_slice().try_into().unwrap()))
    }

    pub fn open(path: &str, key: &[u8]) -> Result<Self, u8> {
        let reply = request(op::OPEN_DEVICE, &[path.as_bytes(), key])?;
        Ok(Self(reply[0].as_slice().try_into().unwrap()))
    }

    pub fn close(self) {
        request(op::CLOSE_DEVICE, &[&self.0]).unwrap();
    }

    pub fn public_key(&self) -> Result<Vec<u8>, u8> {
        Ok(request(op::DEVICE_PUBLIC_KEY, &[&self.0])?.remove(0))
    }

    pub fn key_package(&self) -> Vec<u8> {
        request(op::CREATE_KEY_PACKAGES, &[&self.0, &1u32.to_be_bytes()])
            .unwrap()
            .remove(0)
    }

    pub fn create_group(&self, group: &[u8]) {
        request(op::CREATE_GROUP, &[&self.0, group]).unwrap();
    }

    /// Stages an add: the commit and the welcome, with nothing merged.
    pub fn stage_add(
        &self,
        group: &[u8],
        key_packages: &[Vec<u8>],
    ) -> Result<(Vec<u8>, Vec<u8>), u8> {
        let mut fields: Vec<&[u8]> = vec![&self.0, group];
        fields.extend(key_packages.iter().map(Vec::as_slice));
        let mut reply = request(op::ADD_MEMBERS, &fields)?;
        let welcome = reply.remove(1);
        Ok((reply.remove(0), welcome))
    }

    pub fn stage_remove(&self, group: &[u8], identities: &[&str]) -> Result<Vec<u8>, u8> {
        let mut fields: Vec<&[u8]> = vec![&self.0, group];
        fields.extend(identities.iter().map(|i| i.as_bytes()));
        Ok(request(op::REMOVE_MEMBERS, &fields)?.remove(0))
    }

    /// The group's epoch once `commit`, the staged commit, is applied.
    pub fn merge(&self, group: &[u8], commit: &[u8]) -> Result<u64, u8> {
        let reply = request(op::MERGE_PENDING_COMMIT, &[&self.0, group, commit])?;
        Ok(u64::from_be_bytes(reply[0].as_slice().try_into().unwrap()))
    }

    /// Drops whichever commit is staged.
    pub fn clear(&self, group: &[u8]) -> Result<(), u8> {
        request(op::CLEAR_PENDING_COMMIT, &[&self.0, group]).map(|_| ())
    }

    /// Drops the staged commit when it is `commit`.
    pub fn clear_commit(&self, group: &[u8], commit: &[u8]) -> Result<(), u8> {
        request(op::CLEAR_PENDING_COMMIT, &[&self.0, group, commit]).map(|_| ())
    }

    /// An add the server accepted: staged, then merged.
    pub fn add(&self, group: &[u8], key_packages: &[Vec<u8>]) -> (Vec<u8>, Vec<u8>) {
        let staged = self.stage_add(group, key_packages).unwrap();
        self.merge(group, &staged.0).unwrap();
        staged
    }

    /// A removal the server accepted: staged, then merged.
    pub fn remove(&self, group: &[u8], identities: &[&str]) -> Result<Vec<u8>, u8> {
        let commit = self.stage_remove(group, identities)?;
        self.merge(group, &commit).unwrap();
        Ok(commit)
    }

    pub fn join(&self, welcome: &[u8]) -> Result<Vec<u8>, u8> {
        Ok(request(op::JOIN_FROM_WELCOME, &[&self.0, welcome])?.remove(0))
    }

    pub fn encrypt(&self, group: &[u8], plaintext: &[u8]) -> Result<Vec<u8>, u8> {
        Ok(request(op::ENCRYPT, &[&self.0, group, plaintext])?.remove(0))
    }

    pub fn process(&self, group: &[u8], message: &[u8]) -> Result<Opened, u8> {
        let mut reply = request(op::PROCESS_MESSAGE, &[&self.0, group, message])?;
        let plaintext = reply.remove(3);
        let sender = reply.remove(2);
        Ok(Opened {
            kind: reply[0][0],
            epoch: u64::from_be_bytes(reply[1].as_slice().try_into().unwrap()),
            sender,
            plaintext,
        })
    }

    pub fn forget_opened(&self, group: &[u8]) -> Result<(), u8> {
        request(op::FORGET_OPENED, &[&self.0, group]).map(|_| ())
    }

    pub fn members(&self, group: &[u8]) -> Vec<String> {
        request(op::GROUP_MEMBERS, &[&self.0, group])
            .unwrap()
            .into_iter()
            .map(|identity| String::from_utf8(identity).unwrap())
            .collect()
    }
}

/// A group of `size` devices, the first of which created it and added the
/// rest in one commit.
pub fn group_of(group: &[u8], size: usize, prefix: &str) -> Vec<Device> {
    let devices: Vec<Device> = (0..size)
        .map(|i| Device::create(&format!("{prefix}-{i}:phone")))
        .collect();
    devices[0].create_group(group);
    if size > 1 {
        let key_packages: Vec<Vec<u8>> = devices[1..].iter().map(Device::key_package).collect();
        let (_, welcome) = devices[0].add(group, &key_packages);
        for device in &devices[1..] {
            assert_eq!(device.join(&welcome).unwrap(), group);
        }
    }
    devices
}

fn message_secrets(rows: &Rows) -> Vec<&Vec<Value>> {
    rows.iter()
        .flat_map(|(table, rows)| rows.iter().filter(|row| is_message_secrets(table, row)))
        .collect()
}

/// What a staged and then dropped commit may leave behind, and nothing
/// else: the commit was encrypted, so the key that encrypted it is used up
/// in the device's tree of message keys for the epoch, exactly as staging
/// left it. Members, epoch, tree, the group's secrets and the pending commit
/// are as they were before staging.
#[track_caller]
pub fn assert_only_message_keys_moved(found: &Rows, before_staging: &Rows, staged: &Rows) {
    let changed = differences(found, before_staging);
    assert!(!changed.is_empty(), "the commit's key was put back");
    for place in changed {
        assert!(
            place.starts_with(".message_secrets.secret_tree."),
            "{place} changed"
        );
    }
    assert!(
        message_secrets(found) == message_secrets(staged),
        "dropping the commit used up more message keys"
    );
}
