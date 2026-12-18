//! The iPhone notification service extension opens a pushed row in a copy of
//! the app's store, taken while the app has the store open, and never writes
//! the store itself. The app has to open the same row afterwards, and its
//! store must be just as it was.

mod common;

use common::*;

const GROUP: &[u8] = b"push-copy-group";

#[test]
fn a_row_opened_in_a_copy_of_the_store_still_opens_in_the_store() {
    let folder = Folder::new("push-copy");
    let store = folder.file("device.store");
    let key = store_key();

    let ann = Device::create("ann:phone");
    let bob = Device::create_in("bob:phone", &store, &key).unwrap();
    ann.create_group(GROUP);
    let (_, welcome) = ann.add(GROUP, &[bob.key_package()]);
    assert_eq!(bob.join(&welcome).unwrap(), GROUP);

    let pushed = ann.encrypt(GROUP, b"Dinner at six").unwrap();
    let before = rows(&store, &key);

    // The extension: copy the open store, open the copy, open the row, close.
    let copy = folder.file("copy.store");
    std::fs::copy(&store, &copy).unwrap();
    let extension = Device::open(&copy, &key).unwrap();
    let opened = extension.process(GROUP, &pushed).unwrap();
    assert_eq!(opened.kind, APPLICATION);
    assert_eq!(opened.sender, b"ann:phone");
    assert_eq!(opened.plaintext, b"Dinner at six");
    extension.close();
    std::fs::remove_file(&copy).unwrap();

    assert_same_rows(&rows(&store, &key), &before);

    // The app catches up as if no push had come.
    let caught_up = bob.process(GROUP, &pushed).unwrap();
    assert_eq!(caught_up.plaintext, b"Dinner at six");
    let next = ann.encrypt(GROUP, b"See you there").unwrap();
    assert_eq!(
        bob.process(GROUP, &next).unwrap().plaintext,
        b"See you there"
    );
    bob.close();
    ann.close();
}

#[test]
fn a_copy_taken_before_a_commit_cannot_open_the_rows_after_it() {
    let folder = Folder::new("push-copy-epoch");
    let store = folder.file("device.store");
    let key = store_key();

    let ann = Device::create("ann:phone");
    let bob = Device::create_in("bob:phone", &store, &key).unwrap();
    let cal = Device::create("cal:phone");
    ann.create_group(GROUP);
    let (_, welcome) = ann.add(GROUP, &[bob.key_package()]);
    bob.join(&welcome).unwrap();

    let copy = folder.file("copy.store");
    std::fs::copy(&store, &copy).unwrap();

    // A commit the copy never saw moves the group on.
    let (commit, _) = ann.add(GROUP, &[cal.key_package()]);
    bob.process(GROUP, &commit).unwrap();
    let pushed = ann.encrypt(GROUP, b"Welcome, Cal").unwrap();

    // The extension then shows "New message"; the app opens the row.
    let extension = Device::open(&copy, &key).unwrap();
    assert!(extension.process(GROUP, &pushed).is_err());
    extension.close();
    assert_eq!(
        bob.process(GROUP, &pushed).unwrap().plaintext,
        b"Welcome, Cal"
    );
    bob.close();
    ann.close();
    cal.close();
}
