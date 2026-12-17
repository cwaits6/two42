//! Where a device's state is kept: OpenMLS's own SQLite storage provider on
//! a SQLCipher database. A device the app keeps has a file, encrypted with a
//! key the app holds in the keychain; one that only lives for a test has a
//! database in memory, through the same code.
//!
//! No cipher code is written here. The page encryption is SQLCipher's and the
//! tables and statements are the provider's; this module opens the database,
//! hands it the key and brackets each operation in a transaction.

use std::cell::Cell;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};

use openmls_rust_crypto::RustCrypto;
use openmls_sqlite_storage::{Codec, SqliteStorageProvider};
use openmls_traits::OpenMlsProvider;
use rusqlite::{Connection, OpenFlags, OptionalExtension};
use zeroize::Zeroizing;

use crate::device::Opened;
use crate::{Failure, Outcome};

pub const KEY_LENGTH: usize = 32;

/// Raise it when the device table changes shape; a file written by a newer
/// layout is refused, not guessed at.
const LAYOUT: i64 = 1;

/// How the provider turns OpenMLS's values into the bytes of a row.
#[derive(Default)]
pub struct JsonCodec;

impl Codec for JsonCodec {
    type Error = serde_json::Error;

    fn to_vec<T: serde::Serialize>(value: &T) -> Result<Vec<u8>, Self::Error> {
        serde_json::to_vec(value)
    }

    fn from_slice<T: serde::de::DeserializeOwned>(slice: &[u8]) -> Result<T, Self::Error> {
        serde_json::from_slice(slice)
    }
}

pub type Storage<'a> = SqliteStorageProvider<JsonCodec, &'a Connection>;

/// OpenMLS's default crypto over the store, for the length of one operation.
pub struct Provider<'a> {
    crypto: &'a RustCrypto,
    storage: Storage<'a>,
}

impl<'a> OpenMlsProvider for Provider<'a> {
    type CryptoProvider = RustCrypto;
    type RandProvider = RustCrypto;
    type StorageProvider = Storage<'a>;

    fn storage(&self) -> &Self::StorageProvider {
        &self.storage
    }

    fn crypto(&self) -> &Self::CryptoProvider {
        self.crypto
    }

    fn rand(&self) -> &Self::RandProvider {
        self.crypto
    }
}

/// What a refused read says about the store. Only a failure that can pass
/// (a lock, the disk, memory, a permission) is `Storage`, which the caller
/// may try again; anything else means the file is not a store this key
/// opens.
pub(crate) fn unreadable(error: &rusqlite::Error) -> Failure {
    use rusqlite::ErrorCode::{
        CannotOpen, DatabaseBusy, DatabaseLocked, DiskFull, FileLockingProtocolFailed,
        OperationInterrupted, OutOfMemory, PermissionDenied, ReadOnly, SystemIoFailure,
    };
    match error.sqlite_error_code() {
        Some(
            CannotOpen
            | DatabaseBusy
            | DatabaseLocked
            | DiskFull
            | FileLockingProtocolFailed
            | OperationInterrupted
            | OutOfMemory
            | PermissionDenied
            | ReadOnly
            | SystemIoFailure,
        ) => Failure::Storage,
        _ => Failure::InvalidState,
    }
}

/// How a transaction's COMMIT ended.
#[derive(Debug, PartialEq, Eq)]
pub enum Saved {
    /// On disk.
    Synced,
    /// In the file, but power loss could still roll it back.
    Unsynced,
}

/// Which file a store is, however its path was spelled: the device and
/// inode numbers.
pub type FileId = (u64, u64);

pub struct Store {
    connection: Connection,
    file: Option<FileId>,
    /// The folder the file is in, to sync after a COMMIT that failed late.
    folder: Option<PathBuf>,
    /// The connection's count of changed rows when the open transaction
    /// began, to know at its end whether it wrote anything.
    changes_at_begin: Cell<u64>,
}

/// The identity and the signature public key of the device a store holds.
pub struct StoredDevice {
    pub identity: Vec<u8>,
    pub signature_public_key: Vec<u8>,
}

/// SQLite reads some names as something other than a file: `:memory:`, and
/// a `file:` URI with its own options. An absolute path is never one of them.
fn file_path(path: &[u8]) -> Outcome<&Path> {
    match std::str::from_utf8(path) {
        Ok(path) if path.starts_with('/') => Ok(Path::new(path)),
        _ => Err(Failure::BadRequest),
    }
}

fn folder_of(path: &[u8]) -> Option<PathBuf> {
    Some(file_path(path).ok()?.parent()?.to_path_buf())
}

/// Whether the last part of `path` is a symbolic link, dangling or not. The
/// link itself is read, never what it names.
fn is_link(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|metadata| metadata.file_type().is_symlink())
}

/// The file at `path`, when there is one. A symbolic link is not a store's
/// file, so it names none.
pub fn file_id(path: &[u8]) -> Option<FileId> {
    let path = file_path(path).ok()?;
    if is_link(path) {
        return None;
    }
    let metadata = std::fs::metadata(path).ok()?;
    Some((metadata.dev(), metadata.ino()))
}

impl Store {
    pub fn in_memory() -> Outcome<Self> {
        let connection = Connection::open_in_memory().map_err(|_| Failure::Storage)?;
        Self::prepare(connection, None, None)
    }

    /// Opens the file at `path`, making it when it is not there yet.
    pub fn create(path: &[u8], key: &[u8]) -> Outcome<Self> {
        let flags = OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE;
        let connection = Self::unlock(path, key, flags)?;
        let file = file_id(path).ok_or(Failure::Storage)?;
        // Checked before anything is written, as in `open`: a file that
        // already holds a device, in any layout, is left as it was found.
        let table = connection
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'two42_device'",
                [],
                |row| row.get::<_, i64>(0),
            )
            .map_err(|error| unreadable(&error))?;
        if table != 0 {
            let layout = connection
                .query_row("SELECT layout FROM two42_device WHERE id = 1", [], |row| {
                    row.get::<_, i64>(0)
                })
                .optional()
                .map_err(|error| unreadable(&error))?;
            match layout {
                None => {}
                Some(LAYOUT) => return Err(Failure::StoreExists),
                Some(_) => return Err(Failure::InvalidState),
            }
        }
        Self::prepare(connection, Some(file), folder_of(path))
    }

    /// Opens a file that is already there. A missing file, a damaged one and
    /// a wrong key all fail the same way; a file that could not be read this
    /// time fails as `Storage`.
    pub fn open(path: &[u8], key: &[u8]) -> Outcome<Self> {
        let flags = OpenFlags::SQLITE_OPEN_READ_WRITE;
        let connection = Self::unlock(path, key, flags)?;
        let file = file_id(path).ok_or(Failure::Storage)?;
        // Checked before anything is written: a file that is not a device's
        // store, or is one in a newer layout, is left as it was found.
        let layout =
            connection.query_row("SELECT layout FROM two42_device WHERE id = 1", [], |row| {
                row.get::<_, i64>(0)
            });
        match layout {
            Ok(LAYOUT) => {}
            Ok(_) => return Err(Failure::InvalidState),
            Err(error) => return Err(unreadable(&error)),
        }
        Self::prepare(connection, Some(file), folder_of(path))
    }

    fn unlock(path: &[u8], key: &[u8], flags: OpenFlags) -> Outcome<Connection> {
        if key.len() != KEY_LENGTH {
            return Err(Failure::BadRequest);
        }
        let path = file_path(path)?;
        // SQLite follows a link and keeps the journal beside the file it
        // names, while the folder synced after a late COMMIT failure is this
        // path's own. A store is opened only under the name of its file.
        if is_link(path) {
            return Err(Failure::InvalidState);
        }
        // This store never uses a write-ahead log, yet SQLite reads one it
        // finds beside a database, whoever wrote it. A store that has one
        // was not left that way by this module.
        let mut log = path.as_os_str().to_owned();
        log.push("-wal");
        if Path::new(&log).exists() {
            return Err(Failure::InvalidState);
        }
        let metadata = std::fs::metadata(path);
        let missing = matches!(
            &metadata,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound
        );
        // SQLite finds a hot journal by the name a database was opened
        // under, so a file with a second name could be opened under the
        // other one after a crash and skip the rollback of a cut-short write.
        if matches!(&metadata, Ok(metadata) if metadata.nlink() != 1) {
            return Err(Failure::InvalidState);
        }
        if missing && !flags.contains(OpenFlags::SQLITE_OPEN_CREATE) {
            return Err(Failure::InvalidState);
        }
        // The devices map's lock already serializes every call on a
        // connection.
        let connection = Connection::open_with_flags(path, flags | OpenFlags::SQLITE_OPEN_NO_MUTEX)
            .map_err(|_| Failure::Storage)?;
        // The raw-key form: the key is already random, so SQLCipher uses it
        // as it is and derives nothing from a passphrase.
        let mut literal = Zeroizing::new(String::with_capacity(3 + 2 * KEY_LENGTH));
        literal.push_str("x'");
        for byte in key {
            literal.push(char::from_digit(u32::from(byte >> 4), 16).ok_or(Failure::Internal)?);
            literal.push(char::from_digit(u32::from(byte & 15), 16).ok_or(Failure::Internal)?);
        }
        literal.push('\'');
        connection
            .pragma_update(None, "key", literal.as_str())
            .map_err(|error| unreadable(&error))?;
        // SQLCipher checks the key on the first page it reads, not when the
        // key is set.
        connection
            .query_row("SELECT count(*) FROM sqlite_master", [], |row| {
                row.get::<_, i64>(0)
            })
            .map_err(|error| unreadable(&error))?;
        Ok(connection)
    }

    fn prepare(
        mut connection: Connection,
        file: Option<FileId>,
        folder: Option<PathBuf>,
    ) -> Outcome<Self> {
        // A send must be on disk before its ciphertext leaves the call: a
        // write lost after it would hand out the same message key twice.
        // EXTRA, not FULL: FULL leaves the journal's removal unsynced, and a
        // journal that power loss brings back rolls the write back.
        connection
            .pragma_update(None, "synchronous", "EXTRA")
            .map_err(|_| Failure::Storage)?;
        // A replaced or deleted secret is overwritten, not left readable in
        // a free page of the file for whoever later holds the key.
        connection
            .pragma_update(None, "secure_delete", "ON")
            .map_err(|_| Failure::Storage)?;
        SqliteStorageProvider::<JsonCodec, &mut Connection>::new(&mut connection)
            .run_migrations()
            .map_err(|_| Failure::Storage)?;
        connection
            .execute_batch(
                "CREATE TABLE IF NOT EXISTS two42_device (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    layout INTEGER NOT NULL,
                    identity BLOB NOT NULL,
                    signature_public_key BLOB NOT NULL
                );
                CREATE TABLE IF NOT EXISTS two42_staged_commits (
                    group_id BLOB PRIMARY KEY,
                    digest BLOB NOT NULL
                );
                CREATE TABLE IF NOT EXISTS two42_commits (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    count INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS two42_opened (
                    group_id BLOB NOT NULL,
                    digest BLOB NOT NULL,
                    kind INTEGER NOT NULL,
                    epoch INTEGER NOT NULL,
                    sender_identity BLOB NOT NULL,
                    plaintext BLOB NOT NULL,
                    PRIMARY KEY (group_id, digest)
                );
                INSERT OR IGNORE INTO two42_commits (id, count) VALUES (1, 0)",
            )
            .map_err(|_| Failure::Storage)?;
        Ok(Self {
            connection,
            file,
            folder,
            changes_at_begin: Cell::new(0),
        })
    }

    /// The file this store is, or none for one in memory.
    pub fn file(&self) -> Option<FileId> {
        self.file
    }

    pub fn provider<'a>(&'a self, crypto: &'a RustCrypto) -> Provider<'a> {
        Provider {
            crypto,
            storage: SqliteStorageProvider::new(&self.connection),
        }
    }

    pub fn device(&self) -> Outcome<Option<StoredDevice>> {
        let row = self
            .connection
            .query_row(
                "SELECT layout, identity, signature_public_key FROM two42_device WHERE id = 1",
                [],
                |row| {
                    Ok((
                        row.get::<_, i64>(0)?,
                        row.get::<_, Vec<u8>>(1)?,
                        row.get::<_, Vec<u8>>(2)?,
                    ))
                },
            )
            .optional()
            .map_err(|error| unreadable(&error))?;
        match row {
            None => Ok(None),
            Some((LAYOUT, identity, signature_public_key)) => Ok(Some(StoredDevice {
                identity,
                signature_public_key,
            })),
            Some(_) => Err(Failure::InvalidState),
        }
    }

    pub fn set_device(&self, device: &StoredDevice) -> Outcome<()> {
        self.connection
            .execute(
                "INSERT INTO two42_device (id, layout, identity, signature_public_key)
                 VALUES (1, ?, ?, ?)",
                (LAYOUT, &device.identity, &device.signature_public_key),
            )
            .map(|_| ())
            .map_err(|_| Failure::Storage)
    }

    /// Remembers which commit is staged in a group, by its digest.
    pub fn set_staged_commit(&self, group_id: &[u8], digest: &[u8]) -> Outcome<()> {
        self.connection
            .execute(
                "INSERT OR REPLACE INTO two42_staged_commits (group_id, digest) VALUES (?, ?)",
                (group_id, digest),
            )
            .map(|_| ())
            .map_err(|_| Failure::Storage)
    }

    pub fn staged_commit(&self, group_id: &[u8]) -> Outcome<Option<Vec<u8>>> {
        self.connection
            .query_row(
                "SELECT digest FROM two42_staged_commits WHERE group_id = ?",
                [group_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|_| Failure::Storage)
    }

    pub fn forget_staged_commit(&self, group_id: &[u8]) -> Outcome<()> {
        self.connection
            .execute(
                "DELETE FROM two42_staged_commits WHERE group_id = ?",
                [group_id],
            )
            .map(|_| ())
            .map_err(|_| Failure::Storage)
    }

    /// What a message opened to, kept in the transaction that used up its
    /// key, until the app has saved it and forgets it.
    pub fn opened(&self, group_id: &[u8], digest: &[u8]) -> Outcome<Option<Opened>> {
        self.connection
            .query_row(
                "SELECT kind, epoch, sender_identity, plaintext FROM two42_opened
                 WHERE group_id = ? AND digest = ?",
                (group_id, digest),
                |row| {
                    Ok(Opened {
                        kind: row.get(0)?,
                        epoch: row.get::<_, i64>(1)? as u64,
                        sender_identity: row.get(2)?,
                        plaintext: row.get(3)?,
                    })
                },
            )
            .optional()
            .map_err(|_| Failure::Storage)
    }

    pub fn set_opened(&self, group_id: &[u8], digest: &[u8], opened: &Opened) -> Outcome<()> {
        let epoch = i64::try_from(opened.epoch).map_err(|_| Failure::Internal)?;
        self.connection
            .execute(
                "INSERT OR REPLACE INTO two42_opened
                 (group_id, digest, kind, epoch, sender_identity, plaintext)
                 VALUES (?, ?, ?, ?, ?, ?)",
                (
                    group_id,
                    digest,
                    opened.kind,
                    epoch,
                    &opened.sender_identity,
                    &opened.plaintext,
                ),
            )
            .map(|_| ())
            .map_err(|_| Failure::Storage)
    }

    pub fn forget_opened(&self, group_id: &[u8]) -> Outcome<()> {
        self.connection
            .execute("DELETE FROM two42_opened WHERE group_id = ?", [group_id])
            .map(|_| ())
            .map_err(|_| Failure::Storage)
    }

    /// Whether a transaction is open on the connection.
    pub fn in_transaction(&self) -> bool {
        !self.connection.is_autocommit()
    }

    pub fn begin(&self) -> Outcome<()> {
        self.run("BEGIN IMMEDIATE")?;
        self.changes_at_begin.set(self.connection.total_changes());
        Ok(())
    }

    /// A COMMIT can fail after its change is already on disk: SQLite deletes
    /// the journal, then syncs the folder, and reports a failed sync. So a
    /// transaction that wrote anything also counts itself, and a failed
    /// COMMIT whose count is in the file afterwards was saved. Until the
    /// folder is synced, though, power loss can bring the journal back and
    /// roll the change back, so the folder is synced again here, and a save
    /// that still is not known to be on disk is `Saved::Unsynced`.
    pub fn commit(&self) -> Outcome<Saved> {
        let wrote = self.connection.total_changes() != self.changes_at_begin.get();
        let count = if wrote {
            self.connection
                .execute(
                    "UPDATE two42_commits SET count = count + 1 WHERE id = 1",
                    [],
                )
                .map_err(|_| Failure::Storage)?;
            Some(self.commits()?)
        } else {
            None
        };
        match (self.run("COMMIT"), count) {
            (Ok(()), _) => Ok(Saved::Synced),
            (Err(_), Some(count)) if !self.in_transaction() && self.commits() == Ok(count) => {
                let synced = self.folder.as_ref().is_some_and(|folder| {
                    std::fs::File::open(folder)
                        .and_then(|folder| folder.sync_all())
                        .is_ok()
                });
                Ok(if synced {
                    Saved::Synced
                } else {
                    Saved::Unsynced
                })
            }
            (Err(failure), _) => Err(failure),
        }
    }

    fn commits(&self) -> Outcome<i64> {
        self.connection
            .query_row("SELECT count FROM two42_commits WHERE id = 1", [], |row| {
                row.get(0)
            })
            .map_err(|_| Failure::Storage)
    }

    pub fn rollback(&self) -> Outcome<()> {
        self.run("ROLLBACK")
    }

    fn run(&self, statement: &str) -> Outcome<()> {
        self.connection
            .execute_batch(statement)
            .map_err(|_| Failure::Storage)
    }
}
