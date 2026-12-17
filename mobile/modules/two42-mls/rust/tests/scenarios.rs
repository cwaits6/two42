mod common;

use std::os::unix::fs::PermissionsExt;

use common::{
    assert_only_message_keys_moved, assert_same_rows, connect, group_of, request, rows, store_key,
    Device, Folder, APPLICATION, COMMIT, OWN, REMOVED,
};
use two42_mls_core::{op, Failure};

#[test]
fn two_devices_exchange_messages_and_a_tampered_one_fails() {
    let group = b"exchange";
    let devices = group_of(group, 2, "exchange");
    let (a, b) = (&devices[0], &devices[1]);

    let to_b = a.encrypt(group, b"hello from a").unwrap();
    assert!(!to_b.windows(12).any(|w| w == b"hello from a"));
    let opened = b.process(group, &to_b).unwrap();
    assert_eq!(opened.kind, APPLICATION);
    assert_eq!(opened.plaintext, b"hello from a");
    assert_eq!(opened.sender, b"exchange-0:phone");

    let to_a = b.encrypt(group, b"hello from b").unwrap();
    let opened = a.process(group, &to_a).unwrap();
    assert_eq!(opened.plaintext, b"hello from b");
    assert_eq!(opened.sender, b"exchange-1:phone");

    let sent = a.encrypt(group, b"do not change me").unwrap();
    for position in [sent.len() - 1, sent.len() / 2, sent.len() - 20] {
        let mut tampered = sent.clone();
        tampered[position] ^= 0x01;
        assert_eq!(
            b.process(group, &tampered).err(),
            Some(Failure::InvalidMessage as u8),
            "a changed byte at {position} still opened"
        );
    }
    let mut truncated = sent.clone();
    truncated.truncate(sent.len() - 4);
    assert_eq!(
        b.process(group, &truncated).err(),
        Some(Failure::InvalidMessage as u8)
    );
    // The untouched message still opens after the failed attempts.
    assert_eq!(
        b.process(group, &sent).unwrap().plaintext,
        b"do not change me"
    );
    // Opening it used up its key; the same bytes return what it opened to
    // until the app has saved it and forgets it, and then open no more.
    let again = b.process(group, &sent).unwrap();
    assert_eq!(
        (again.kind, again.plaintext, again.sender),
        (
            APPLICATION,
            b"do not change me".to_vec(),
            b"exchange-0:phone".to_vec()
        )
    );
    b.forget_opened(group).unwrap();
    assert_eq!(
        b.process(group, &sent).err(),
        Some(Failure::InvalidMessage as u8)
    );
}

#[test]
fn an_opened_message_survives_a_stop_before_the_app_saved_it() {
    let (group, other) = (&b"kept-open"[..], &b"kept-open-other"[..]);
    let folder = Folder::new("kept-open");
    let (path, key) = (folder.file("b.store"), store_key());
    let a = Device::create("kept-open-0:phone");
    let b = Device::create_in("kept-open-1:phone", &path, &key).unwrap();
    for group in [group, other] {
        a.create_group(group);
        let (_, welcome) = a.add(group, &[b.key_package()]);
        b.join(&welcome).unwrap();
    }
    let first = a.encrypt(group, b"first").unwrap();
    let second = a.encrypt(group, b"second").unwrap();
    let elsewhere = a.encrypt(other, b"elsewhere").unwrap();
    for (group, message) in [(group, &first), (group, &second), (other, &elsewhere)] {
        b.process(group, message).unwrap();
    }
    // The app stops before it writes the text anywhere of its own.
    b.close();

    let b = Device::open(&path, &key).unwrap();
    assert_eq!(b.process(group, &second).unwrap().plaintext, b"second");
    assert_eq!(b.process(group, &first).unwrap().plaintext, b"first");
    b.forget_opened(group).unwrap();
    assert_eq!(
        b.process(group, &first).err(),
        Some(Failure::InvalidMessage as u8)
    );
    // Forgetting one group's leaves another's until it is saved too.
    assert_eq!(
        b.process(other, &elsewhere).unwrap().plaintext,
        b"elsewhere"
    );
    // A commit applied before a stop returns what it came to, epoch and all.
    let (commit, _) = a.add(group, &[Device::create("kept-open-2:phone").key_package()]);
    let applied = b.process(group, &commit).unwrap();
    assert_eq!(applied.kind, COMMIT);
    b.close();
    let b = Device::open(&path, &key).unwrap();
    let again = b.process(group, &commit).unwrap();
    assert_eq!((again.kind, again.epoch), (COMMIT, applied.epoch));
    b.forget_opened(group).unwrap();
    assert_eq!(
        b.process(group, &commit).err(),
        Some(Failure::InvalidMessage as u8)
    );
}

#[test]
fn a_key_package_names_the_identity_its_device_signed() {
    let device = Device::create("named-0:phone");
    let key_package = device.key_package();
    assert_eq!(
        request(op::KEY_PACKAGE_IDENTITY, &[&key_package]).unwrap(),
        vec![b"named-0:phone".to_vec()]
    );
    let mut tampered = key_package.clone();
    let at = tampered.len() - 1;
    tampered[at] ^= 0x01;
    assert_eq!(
        request(op::KEY_PACKAGE_IDENTITY, &[&tampered]).err(),
        Some(Failure::InvalidKeyPackage as u8)
    );
    assert_eq!(
        request(op::KEY_PACKAGE_IDENTITY, &[b"not a key package"]).err(),
        Some(Failure::InvalidKeyPackage as u8)
    );
}

#[test]
fn a_fifty_member_group_adds_removes_and_sends() {
    let group = b"fifty";
    let devices = group_of(group, 50, "fifty");
    assert_eq!(devices[0].members(group).len(), 50);

    let newcomer = Device::create("fifty-new:phone");
    let (commit, welcome) = devices[0].add(group, &[newcomer.key_package()]);
    for device in &devices[1..] {
        assert_eq!(device.process(group, &commit).unwrap().kind, COMMIT);
    }
    newcomer.join(&welcome).unwrap();
    assert_eq!(newcomer.members(group).len(), 51);

    let commit = devices[0].remove(group, &["fifty-49:phone"]).unwrap();
    for device in &devices[1..49] {
        assert_eq!(device.process(group, &commit).unwrap().kind, COMMIT);
    }
    assert_eq!(newcomer.process(group, &commit).unwrap().kind, COMMIT);
    assert_eq!(devices[49].process(group, &commit).unwrap().kind, REMOVED);

    let message = devices[7].encrypt(group, b"to everyone").unwrap();
    for (index, device) in devices[..49].iter().enumerate() {
        if index != 7 {
            assert_eq!(
                device.process(group, &message).unwrap().plaintext,
                b"to everyone"
            );
        }
    }
    assert_eq!(
        newcomer.process(group, &message).unwrap().plaintext,
        b"to everyone"
    );
    // The removed device has no key for anything sent after its removal.
    assert!(devices[49].process(group, &message).is_err());
    assert!(devices[49].encrypt(group, b"still here?").is_err());
}

#[test]
fn an_offline_device_catches_up_in_order() {
    let group = b"offline";
    let devices = group_of(group, 3, "offline");
    let (a, b, offline) = (&devices[0], &devices[1], &devices[2]);

    // Twenty commits and two hundred messages the offline device misses.
    let mut queue = Vec::new();
    let mut joined = Vec::new();
    for round in 0..20 {
        let newcomer = Device::create(&format!("offline-late-{round}:phone"));
        let (commit, welcome) = a.add(group, &[newcomer.key_package()]);
        b.process(group, &commit).unwrap();
        for device in &joined {
            Device::process(device, group, &commit).unwrap();
        }
        newcomer.join(&welcome).unwrap();
        joined.push(newcomer);
        queue.push((COMMIT, Vec::new(), commit));
        for n in 0..10 {
            let (sender, name) = if n % 2 == 0 { (a, "a") } else { (b, "b") };
            let text = format!("round {round} message {n} from {name}").into_bytes();
            let message = sender.encrypt(group, &text).unwrap();
            let reader = if n % 2 == 0 { b } else { a };
            assert_eq!(reader.process(group, &message).unwrap().plaintext, text);
            queue.push((APPLICATION, text, message));
        }
    }
    assert_eq!(queue.len(), 220);

    // A message from a later epoch does not open before the commits ahead of it.
    assert!(offline.process(group, &queue[219].2).is_err());

    let mut epoch = 0;
    for (kind, text, message) in &queue {
        let opened = offline.process(group, message).unwrap();
        assert_eq!(opened.kind, *kind);
        assert_eq!(&opened.plaintext, text);
        assert!(opened.epoch >= epoch);
        epoch = opened.epoch;
    }
    assert_eq!(offline.members(group).len(), 23);

    let reply = offline.encrypt(group, b"caught up").unwrap();
    assert_eq!(a.process(group, &reply).unwrap().plaintext, b"caught up");
    assert_eq!(
        joined[19].process(group, &reply).unwrap().plaintext,
        b"caught up"
    );
}

#[test]
fn a_second_device_of_the_same_person_joins_as_a_second_member() {
    let group = b"devices";
    let ana_phone = Device::create("ana:phone");
    let ben_phone = Device::create("ben:phone");
    ana_phone.create_group(group);
    let (_, welcome) = ana_phone.add(group, &[ben_phone.key_package()]);
    ben_phone.join(&welcome).unwrap();

    let ana_tablet = Device::create("ana:tablet");
    let (commit, welcome) = ben_phone.add(group, &[ana_tablet.key_package()]);
    ana_phone.process(group, &commit).unwrap();
    ana_tablet.join(&welcome).unwrap();

    let mut members = ana_tablet.members(group);
    members.sort();
    assert_eq!(members, ["ana:phone", "ana:tablet", "ben:phone"]);

    let message = ben_phone
        .encrypt(group, b"to both of ana's devices")
        .unwrap();
    for device in [&ana_phone, &ana_tablet] {
        assert_eq!(
            device.process(group, &message).unwrap().plaintext,
            b"to both of ana's devices"
        );
    }
    // What one of the person's devices sends, the other opens as a member would.
    let message = ana_tablet.encrypt(group, b"from the tablet").unwrap();
    let opened = ana_phone.process(group, &message).unwrap();
    assert_eq!(opened.plaintext, b"from the tablet");
    assert_eq!(opened.sender, b"ana:tablet");
}

#[test]
fn a_closed_device_opens_again_from_its_file() {
    let group = b"reopen";
    let folder = Folder::new("reopen");
    let (path, key) = (folder.file("b.store"), store_key());
    let a = Device::create("reopen-0:phone");
    let b = Device::create_in("reopen-1:phone", &path, &key).unwrap();
    a.create_group(group);
    let (_, welcome) = a.add(group, &[b.key_package()]);
    b.join(&welcome).unwrap();
    let unused_key_package = b.key_package();
    b.close();

    let reopened = Device::open(&path, &key).unwrap();
    let message = a.encrypt(group, b"after the restart").unwrap();
    assert_eq!(
        reopened.process(group, &message).unwrap().plaintext,
        b"after the restart"
    );
    let reply = reopened
        .encrypt(group, b"signed with the stored key")
        .unwrap();
    assert_eq!(a.process(group, &reply).unwrap().sender, b"reopen-1:phone");

    // A key package made before the restart still has its private half.
    let other = b"reopen-other";
    a.create_group(other);
    let (_, welcome) = a.add(other, &[unused_key_package]);
    assert_eq!(reopened.join(&welcome).unwrap(), other);
}

#[test]
fn a_store_does_not_open_or_start_through_a_symbolic_link() {
    let folder = Folder::new("symlink");
    let elsewhere = Folder::new("symlink-target");
    let (path, key) = (elsewhere.file("device.store"), store_key());
    Device::create_in("symlink-owner:phone", &path, &key)
        .unwrap()
        .close();

    // SQLite would keep the journal beside the link's target, not in the
    // folder this path names.
    let link = folder.file("link.store");
    std::os::unix::fs::symlink(&path, &link).unwrap();
    assert_eq!(
        Device::open(&link, &key).err(),
        Some(Failure::InvalidState as u8)
    );
    assert_eq!(
        Device::create_in("symlink-other:phone", &link, &key).err(),
        Some(Failure::InvalidState as u8)
    );

    let empty = elsewhere.file("empty.store");
    let to_empty = folder.file("empty-link.store");
    std::os::unix::fs::symlink(&empty, &to_empty).unwrap();
    assert_eq!(
        Device::create_in("symlink-other:phone", &to_empty, &key).err(),
        Some(Failure::InvalidState as u8)
    );
    assert_eq!(
        Device::open(&to_empty, &key).err(),
        Some(Failure::InvalidState as u8)
    );
    assert!(!std::path::Path::new(&empty).exists());

    // The same while the store is open under its own name.
    let device = Device::open(&path, &key).unwrap();
    assert_eq!(
        Device::open(&link, &key).err(),
        Some(Failure::InvalidState as u8)
    );
    device.close();
    Device::open(&path, &key).unwrap().close();
}

#[test]
fn a_device_gives_the_same_public_key_after_it_is_reopened() {
    let folder = Folder::new("public-key");
    let (path, key) = (folder.file("device.store"), store_key());
    let device = Device::create_in("public-key-owner:phone", &path, &key).unwrap();
    let public_key = device.public_key().unwrap();
    // Ed25519, the ciphersuite's signature scheme.
    assert_eq!(public_key.len(), 32);
    assert_ne!(
        Device::create("public-key-other:phone")
            .public_key()
            .unwrap(),
        public_key
    );
    device.close();

    let reopened = Device::open(&path, &key).unwrap();
    assert_eq!(reopened.public_key().unwrap(), public_key);
    let handle = reopened.0;
    reopened.close();
    assert_eq!(
        request(op::DEVICE_PUBLIC_KEY, &[&handle]).err(),
        Some(Failure::UnknownDevice as u8)
    );
}

#[test]
fn a_store_in_another_layout_is_left_as_it_was_found() {
    let folder = Folder::new("layout");
    let (path, key) = (folder.file("device.store"), store_key());
    Device::create_in("layout-owner:phone", &path, &key)
        .unwrap()
        .close();
    let tables = || -> Vec<String> {
        let connection = connect(&path, &key);
        let mut statement = connection
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
            .unwrap();
        let names = statement.query_map([], |row| row.get(0)).unwrap();
        names.map(Result::unwrap).collect()
    };
    connect(&path, &key)
        .execute_batch("UPDATE two42_device SET layout = 2; DROP TABLE two42_staged_commits")
        .unwrap();
    let found = tables();

    assert_eq!(
        Device::create_in("layout-other:phone", &path, &key).err(),
        Some(Failure::InvalidState as u8)
    );
    assert_eq!(
        Device::open(&path, &key).err(),
        Some(Failure::InvalidState as u8)
    );
    assert_eq!(tables(), found);
}

#[test]
fn a_store_opens_only_with_its_key_and_holds_one_device() {
    let folder = Folder::new("key");
    let (path, key) = (folder.file("device.store"), store_key());
    assert_eq!(key.len(), 32);
    assert_ne!(key, store_key());

    let device = Device::create_in("key-owner:phone", &path, &key).unwrap();
    device.create_group(b"key-group-id");
    // One file, one open device: a second would keep its own copy of each
    // group in memory.
    assert_eq!(
        Device::open(&path, &key).err(),
        Some(Failure::StoreInUse as u8)
    );
    // Another spelling of the path, and a link to the file, are the same file.
    let respelled = folder.file("./device.store");
    let link = folder.file("link.store");
    std::fs::hard_link(&path, &link).unwrap();
    for alias in [&respelled, &link] {
        assert_eq!(
            Device::open(alias, &key).err(),
            Some(Failure::StoreInUse as u8)
        );
        assert_eq!(
            Device::create_in("key-other:phone", alias, &key).err(),
            Some(Failure::StoreInUse as u8)
        );
    }
    device.close();
    // A crash's journal is found by the name the store was opened under, so
    // a store with a second name opens under neither.
    for name in [&path, &link] {
        assert_eq!(
            Device::open(name, &key).err(),
            Some(Failure::InvalidState as u8)
        );
    }
    std::fs::remove_file(&link).unwrap();
    Device::open(&respelled, &key).unwrap().close();

    assert_eq!(
        Device::create_in("key-other:phone", &path, &key).err(),
        Some(Failure::StoreExists as u8)
    );
    assert_eq!(
        Device::open(&path, &store_key()).err(),
        Some(Failure::InvalidState as u8)
    );
    assert_eq!(
        Device::open(&folder.file("missing.store"), &key).err(),
        Some(Failure::InvalidState as u8)
    );
    assert_eq!(
        Device::open(&path, &key[..31]).err(),
        Some(Failure::BadRequest as u8)
    );

    // Nothing a person or the app named is readable in the file.
    let file = std::fs::read(&path).unwrap();
    for plain in [
        &b"key-owner:phone"[..],
        b"key-group-id",
        b"SQLite format 3",
        b"openmls_group_data",
    ] {
        assert!(!file.windows(plain.len()).any(|window| window == plain));
    }

    let mut damaged = file.clone();
    for byte in &mut damaged[1024..1040] {
        *byte ^= 0xff;
    }
    let damaged_path = folder.file("damaged.store");
    std::fs::write(&damaged_path, damaged).unwrap();
    assert_eq!(
        Device::open(&damaged_path, &key).err(),
        Some(Failure::InvalidState as u8)
    );

    // A file with the right key and no device in it is not a device's store.
    let empty_path = folder.file("empty.store");
    let empty = connect(&empty_path, &key);
    empty
        .execute_batch("CREATE TABLE unrelated (id INTEGER)")
        .unwrap();
    assert_eq!(
        Device::open(&empty_path, &key).err(),
        Some(Failure::InvalidState as u8)
    );
    // And the refused open wrote nothing to it.
    let tables: Vec<String> = empty
        .prepare("SELECT name FROM sqlite_master")
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(tables, ["unrelated"]);

    // A store that could not be read this time is not reported as damaged:
    // the same open works once it can be.
    let readable = std::fs::metadata(&path).unwrap().permissions();
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o000)).unwrap();
    // A runner that can read any file (root, or CAP_DAC_OVERRIDE) has
    // nothing to check here.
    let blocked = std::fs::File::open(&path).is_err();
    let refused = blocked.then(|| Device::open(&path, &key).err());
    std::fs::set_permissions(&path, readable).unwrap();
    if let Some(refused) = refused {
        assert_eq!(refused, Some(Failure::Storage as u8));
    }

    // The module never makes a write-ahead log, so one beside a store was
    // put there by something else, and is not read.
    let log = format!("{path}-wal");
    std::fs::write(&log, b"not ours").unwrap();
    assert_eq!(
        Device::open(&path, &key).err(),
        Some(Failure::InvalidState as u8)
    );
    std::fs::remove_file(&log).unwrap();

    let reopened = Device::open(&path, &key).unwrap();
    assert_eq!(reopened.members(b"key-group-id"), ["key-owner:phone"]);
}

#[test]
fn a_staged_commit_changes_nothing_until_it_is_merged() {
    let group = b"staged";
    let devices = group_of(group, 3, "staged");
    let (a, b, c) = (&devices[0], &devices[1], &devices[2]);
    let newcomer = Device::create("staged-new:phone");
    let epoch = b
        .process(group, &a.encrypt(group, b"before").unwrap())
        .unwrap()
        .epoch;

    let (commit, welcome) = a.stage_add(group, &[newcomer.key_package()]).unwrap();
    assert_eq!(a.members(group).len(), 3);
    // Nothing else can be staged or sent until this commit is settled.
    assert_eq!(
        a.stage_remove(group, &["staged-2:phone"]).err(),
        Some(Failure::PendingCommit as u8)
    );
    assert_eq!(
        a.stage_add(group, &[Device::create("staged-x:phone").key_package()])
            .err(),
        Some(Failure::PendingCommit as u8)
    );
    assert_eq!(
        a.encrypt(group, b"too early").err(),
        Some(Failure::PendingCommit as u8)
    );
    // The device still opens what the others send in the epoch it is in.
    let message = b.encrypt(group, b"while staged").unwrap();
    let opened = a.process(group, &message).unwrap();
    assert_eq!(opened.plaintext, b"while staged");
    assert_eq!(opened.epoch, epoch);

    // The server accepts the commit: the others apply it and the sender merges.
    assert_eq!(b.process(group, &commit).unwrap().epoch, epoch + 1);
    assert_eq!(c.process(group, &commit).unwrap().epoch, epoch + 1);
    newcomer.join(&welcome).unwrap();
    assert_eq!(a.merge(group, &commit), Ok(epoch + 1));
    assert_eq!(a.members(group).len(), 4);
    assert_eq!(
        a.merge(group, &commit).err(),
        Some(Failure::NoPendingCommit as u8)
    );

    let message = a.encrypt(group, b"after the merge").unwrap();
    for device in [b, c, &newcomer] {
        assert_eq!(
            device.process(group, &message).unwrap().plaintext,
            b"after the merge"
        );
    }

    let commit = a.stage_remove(group, &["staged-new:phone"]).unwrap();
    assert_eq!(a.members(group).len(), 4);
    assert_eq!(a.merge(group, &commit), Ok(epoch + 2));
    assert_eq!(a.members(group).len(), 3);
    assert_eq!(newcomer.process(group, &commit).unwrap().kind, REMOVED);
}

#[test]
fn a_cleared_commit_leaves_the_group_as_it_was() {
    let group = b"cleared";
    let folder = Folder::new("cleared");
    let (path, key) = (folder.file("a.store"), store_key());
    let a = Device::create_in("cleared-0:phone", &path, &key).unwrap();
    let b = Device::create("cleared-1:phone");
    let c = Device::create("cleared-2:phone");
    a.create_group(group);
    let (_, welcome) = a.add(group, &[b.key_package(), c.key_package()]);
    b.join(&welcome).unwrap();
    c.join(&welcome).unwrap();
    let message = b.encrypt(group, b"settled").unwrap();
    a.process(group, &message).unwrap();
    c.process(group, &message).unwrap();

    // Clearing when nothing is staged is a retry of a clear that already
    // happened, and changes nothing either.
    let before = rows(&path, &key);
    a.clear(group).unwrap();
    assert_same_rows(&rows(&path, &key), &before);

    // Each clear is checked against the rows just before its own commit was
    // staged, so an earlier commit's used-up key cannot stand in for it.
    let newcomer = Device::create("cleared-new:phone");
    a.stage_add(group, &[newcomer.key_package()]).unwrap();
    let staged = rows(&path, &key);
    assert_ne!(staged, before, "the staged commit was not saved");
    a.clear(group).unwrap();
    assert_only_message_keys_moved(&rows(&path, &key), &before, &staged);

    let before = rows(&path, &key);
    a.stage_remove(group, &["cleared-2:phone"]).unwrap();
    let staged = rows(&path, &key);
    assert_ne!(staged, before);
    a.clear(group).unwrap();
    assert_only_message_keys_moved(&rows(&path, &key), &before, &staged);
    assert_eq!(a.members(group).len(), 3);

    // Both stage in one epoch; the server takes b's and refuses a's.
    let late = Device::create("cleared-late:phone");
    let (winner, welcome) = b.stage_add(group, &[late.key_package()]).unwrap();
    let before = rows(&path, &key);
    let refused = a.stage_remove(group, &["cleared-2:phone"]).unwrap();
    let staged = rows(&path, &key);
    b.merge(group, &winner).unwrap();
    a.clear_commit(group, &refused).unwrap();
    assert_only_message_keys_moved(&rows(&path, &key), &before, &staged);
    assert_eq!(a.process(group, &winner).unwrap().kind, COMMIT);
    c.process(group, &winner).unwrap();
    late.join(&welcome).unwrap();
    assert_eq!(a.members(group).len(), 4);

    let message = b.encrypt(group, b"after the refusal").unwrap();
    assert_eq!(
        a.process(group, &message).unwrap().plaintext,
        b"after the refusal"
    );
    // The change that was refused is made again, on the commit that won.
    let commit = a.remove(group, &["cleared-2:phone"]).unwrap();
    assert_eq!(b.process(group, &commit).unwrap().kind, COMMIT);
    assert_eq!(c.process(group, &commit).unwrap().kind, REMOVED);
    let message = a.encrypt(group, b"and on").unwrap();
    assert_eq!(b.process(group, &message).unwrap().plaintext, b"and on");
    assert_eq!(late.process(group, &commit).unwrap().kind, COMMIT);
    assert_eq!(late.process(group, &message).unwrap().plaintext, b"and on");
}

#[test]
fn another_devices_commit_drops_the_staged_one() {
    let group = b"lost";
    let folder = Folder::new("lost");
    let (path, key) = (folder.file("a.store"), store_key());
    let a = Device::create_in("lost-0:phone", &path, &key).unwrap();
    let b = Device::create("lost-1:phone");
    a.create_group(group);
    let (_, welcome) = a.add(group, &[b.key_package()]);
    b.join(&welcome).unwrap();

    let late = Device::create("lost-late:phone");
    let (winner, _) = b.stage_add(group, &[late.key_package()]).unwrap();
    b.merge(group, &winner).unwrap();
    let (dropped, _) = a
        .stage_add(group, &[Device::create("lost-x:phone").key_package()])
        .unwrap();
    // The device hears of the winning commit before it is told its own was
    // refused. Applying the winner settles it.
    assert_eq!(a.process(group, &winner).unwrap().kind, COMMIT);
    assert_eq!(
        a.merge(group, &dropped).err(),
        Some(Failure::NoPendingCommit as u8)
    );
    a.clear_commit(group, &dropped).unwrap();
    assert_eq!(a.members(group).len(), 3);

    // The answer for the dropped commit comes after the next one is staged,
    // and settles nothing: it is not the commit that is staged now.
    let (next, _) = a
        .stage_add(group, &[Device::create("lost-z:phone").key_package()])
        .unwrap();
    assert_eq!(
        a.merge(group, &dropped).err(),
        Some(Failure::NoPendingCommit as u8)
    );
    a.clear_commit(group, &dropped).unwrap();
    assert_eq!(
        a.encrypt(group, b"still staged").err(),
        Some(Failure::PendingCommit as u8)
    );
    a.clear_commit(group, &next).unwrap();

    // Nothing of the dropped commit is left to find after a restart either.
    a.close();
    let a = Device::open(&path, &key).unwrap();
    assert_eq!(
        a.merge(group, &dropped).err(),
        Some(Failure::NoPendingCommit as u8)
    );
    let message = a.encrypt(group, b"caught up").unwrap();
    assert_eq!(b.process(group, &message).unwrap().plaintext, b"caught up");
    let (commit, _) = a.add(group, &[Device::create("lost-y:phone").key_package()]);
    assert_eq!(b.process(group, &commit).unwrap().kind, COMMIT);
}

#[test]
fn a_pending_commit_survives_a_restart() {
    let group = b"restart";
    let folder = Folder::new("restart");
    let (path, key) = (folder.file("a.store"), store_key());
    let a = Device::create_in("restart-0:phone", &path, &key).unwrap();
    let b = Device::create("restart-1:phone");
    a.create_group(group);
    let (_, welcome) = a.add(group, &[b.key_package()]);
    b.join(&welcome).unwrap();

    // The app stopped before it heard the server accept the commit.
    let first = Device::create("restart-2:phone");
    let (commit, welcome) = a.stage_add(group, &[first.key_package()]).unwrap();
    a.close();
    let a = Device::open(&path, &key).unwrap();
    assert_eq!(
        a.encrypt(group, b"still staged").err(),
        Some(Failure::PendingCommit as u8)
    );
    a.merge(group, &commit).unwrap();
    b.process(group, &commit).unwrap();
    first.join(&welcome).unwrap();
    assert_eq!(a.members(group).len(), 3);

    // Stopped again, and this time the server had refused it.
    let before = rows(&path, &key);
    a.stage_remove(group, &["restart-2:phone"]).unwrap();
    a.close();
    let staged = rows(&path, &key);
    let a = Device::open(&path, &key).unwrap();
    a.clear(group).unwrap();
    assert_only_message_keys_moved(&rows(&path, &key), &before, &staged);
    assert_eq!(a.members(group).len(), 3);

    // Stopped a third time; the commit comes back in the catch-up, which
    // merges it.
    let commit = a.stage_remove(group, &["restart-2:phone"]).unwrap();
    a.close();
    let a = Device::open(&path, &key).unwrap();
    let epoch = b.process(group, &commit).unwrap().epoch;
    // A changed copy of it is not the commit that was staged.
    let mut changed = commit.clone();
    *changed.last_mut().unwrap() ^= 0x01;
    let ignored = a.process(group, &changed).unwrap();
    assert_eq!((ignored.kind, ignored.epoch), (OWN, epoch - 1));
    let merged = a.process(group, &commit).unwrap();
    assert_eq!((merged.kind, merged.epoch), (OWN, epoch));
    assert_eq!(a.members(group).len(), 2);
    let message = a.encrypt(group, b"settled").unwrap();
    assert_eq!(b.process(group, &message).unwrap().plaintext, b"settled");
    assert!(first.process(group, &commit).is_ok());
    assert!(first.process(group, &message).is_err());
}

/// The group id column of each table that has one, as the store writes it.
const GROUP_TABLES: [&str; 4] = [
    "openmls_group_data",
    "openmls_own_leaf_nodes",
    "openmls_proposals",
    "openmls_epoch_keys_pairs",
];
const OTHER_TABLES: [&str; 6] = [
    "openmls_encryption_keys",
    "openmls_key_packages",
    "openmls_psks",
    "openmls_signature_keys",
    "two42_device",
    "two42_staged_commits",
];

#[test]
fn a_send_or_an_opened_message_writes_only_its_own_conversation() {
    let (one, two) = (&b"separate-one"[..], &b"separate-two"[..]);
    let folder = Folder::new("separate");
    let (path, key) = (folder.file("a.store"), store_key());
    let a = Device::create_in("separate-0:phone", &path, &key).unwrap();
    let b = Device::create("separate-1:phone");
    let watcher = connect(&path, &key);
    let group_ids = |watcher: &rusqlite::Connection| -> Vec<Vec<u8>> {
        watcher
            .prepare("SELECT DISTINCT group_id FROM openmls_group_data")
            .unwrap()
            .query_map([], |row| row.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect()
    };
    a.create_group(one);
    let stored_one = group_ids(&watcher).remove(0);
    a.create_group(two);
    for group in [one, two] {
        let (_, welcome) = a.add(group, &[b.key_package()]);
        b.join(&welcome).unwrap();
    }
    assert_eq!(group_ids(&watcher).len(), 2);

    // Every write to the store from here on is written down, with the group
    // it belongs to.
    let mut log = String::from("CREATE TABLE written (place TEXT, group_id BLOB);");
    for table in GROUP_TABLES {
        for (event, row) in [("INSERT", "NEW"), ("UPDATE", "NEW"), ("DELETE", "OLD")] {
            log += &format!(
                "CREATE TRIGGER \"log_{table}_{event}\" AFTER {event} ON \"{table}\" BEGIN
                   INSERT INTO written VALUES ('{table}', {row}.group_id);
                 END;"
            );
        }
    }
    for table in OTHER_TABLES {
        for event in ["INSERT", "UPDATE", "DELETE"] {
            log += &format!(
                "CREATE TRIGGER \"log_{table}_{event}\" AFTER {event} ON \"{table}\" BEGIN
                   INSERT INTO written VALUES ('{table}', NULL);
                 END;"
            );
        }
    }
    watcher.execute_batch(&log).unwrap();
    let written = |watcher: &rusqlite::Connection| -> Vec<(String, Option<Vec<u8>>)> {
        let found = watcher
            .prepare("SELECT place, group_id FROM written")
            .unwrap()
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        watcher.execute_batch("DELETE FROM written").unwrap();
        found
    };
    let other_group = |watcher: &rusqlite::Connection| -> Vec<String> {
        let mut statement = watcher
            .prepare("SELECT data_type, hex(group_data) FROM openmls_group_data WHERE group_id <> ? ORDER BY data_type")
            .unwrap();
        let found = statement
            .query_map([&stored_one], |row| {
                Ok(format!(
                    "{} {}",
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?
                ))
            })
            .unwrap()
            .map(Result::unwrap)
            .collect();
        found
    };
    let untouched = other_group(&watcher);
    assert!(!untouched.is_empty());

    let sent = a.encrypt(one, b"in the first conversation").unwrap();
    let after_send = written(&watcher);
    assert!(!after_send.is_empty(), "the send saved nothing");
    for (place, group_id) in &after_send {
        assert_eq!(group_id.as_ref(), Some(&stored_one), "a send wrote {place}");
    }
    assert_eq!(other_group(&watcher), untouched);

    b.process(one, &sent).unwrap();
    let reply = b.encrypt(one, b"a reply").unwrap();
    assert_eq!(a.process(one, &reply).unwrap().plaintext, b"a reply");
    let after_open = written(&watcher);
    assert!(!after_open.is_empty(), "the opened message saved nothing");
    for (place, group_id) in &after_open {
        assert_eq!(
            group_id.as_ref(),
            Some(&stored_one),
            "an open wrote {place}"
        );
    }
    assert_eq!(other_group(&watcher), untouched);

    // The second conversation carries on from what was saved for it.
    let message = b.encrypt(two, b"in the second").unwrap();
    assert_eq!(
        a.process(two, &message).unwrap().plaintext,
        b"in the second"
    );
}

/// A failed COMMIT is checked against this count to tell whether it was
/// saved after all, so every saved write has to move it and nothing else may.
#[test]
fn each_saved_write_is_counted_once() {
    let group = b"counted";
    let folder = Folder::new("counted");
    let (path, key) = (folder.file("a.store"), store_key());
    let a = Device::create_in("counted-0:phone", &path, &key).unwrap();
    let b = Device::create("counted-1:phone");
    let count = || -> i64 {
        connect(&path, &key)
            .query_row("SELECT count FROM two42_commits", [], |row| row.get(0))
            .unwrap()
    };
    let created = count();
    assert_eq!(created, 1);
    a.create_group(group);
    let (_, welcome) = a.add(group, &[b.key_package()]);
    b.join(&welcome).unwrap();
    let written = count();
    assert_eq!(written, created + 3);

    a.members(group);
    a.clear(group).unwrap();
    assert_eq!(count(), written, "a call that saved nothing was counted");
    let sent = a.encrypt(group, b"counted").unwrap();
    assert_eq!(count(), written + 1);
    b.process(group, &sent).unwrap();
    assert_eq!(count(), written + 1);
}

#[test]
fn a_failed_write_leaves_the_last_saved_state() {
    let group = b"failed-write";
    let folder = Folder::new("failed-write");
    let (path, key) = (folder.file("a.store"), store_key());
    let a = Device::create_in("failed-write-0:phone", &path, &key).unwrap();
    let b = Device::create("failed-write-1:phone");
    a.create_group(group);
    let (_, welcome) = a.add(group, &[b.key_package()]);
    b.join(&welcome).unwrap();
    let newcomer = Device::create("failed-write-2:phone");
    let (commit, _) = a.stage_add(group, &[newcomer.key_package()]).unwrap();

    // With a commit staged: a merge that cannot be written.
    let saved = rows(&path, &key);
    let breaker = connect(&path, &key);
    let refuse = "CREATE TRIGGER refuse BEFORE INSERT ON openmls_group_data
                  BEGIN SELECT RAISE(ABORT, 'no room'); END";
    breaker.execute_batch(refuse).unwrap();
    assert_eq!(a.merge(group, &commit).err(), Some(Failure::Storage as u8));
    breaker.execute_batch("DROP TRIGGER refuse").unwrap();
    assert_same_rows(&rows(&path, &key), &saved);
    assert_eq!(a.members(group).len(), 2);
    assert_eq!(a.merge(group, &commit).map(|_| ()), Ok(()));
    b.process(group, &commit).unwrap();
    assert_eq!(a.members(group).len(), 3);

    // A message that cannot be saved as opened, and a send that cannot be
    // saved as sent.
    let incoming = b.encrypt(group, b"opens on the second try").unwrap();
    let saved = rows(&path, &key);
    breaker.execute_batch(refuse).unwrap();
    assert_eq!(
        a.process(group, &incoming).err(),
        Some(Failure::Storage as u8)
    );
    assert_eq!(
        a.encrypt(group, b"not sent").err(),
        Some(Failure::Storage as u8)
    );
    breaker.execute_batch("DROP TRIGGER refuse").unwrap();
    assert_same_rows(&rows(&path, &key), &saved);

    assert_eq!(
        a.process(group, &incoming).unwrap().plaintext,
        b"opens on the second try"
    );
    let sent = a.encrypt(group, b"sent").unwrap();
    assert_eq!(b.process(group, &sent).unwrap().plaintext, b"sent");

    // The same after a restart: the file holds what the replies reported.
    a.close();
    let a = Device::open(&path, &key).unwrap();
    let sent = a.encrypt(group, b"sent again").unwrap();
    assert_eq!(b.process(group, &sent).unwrap().plaintext, b"sent again");
}

#[test]
fn an_interrupted_write_leaves_the_last_saved_state() {
    let group = b"interrupted";
    let folder = Folder::new("interrupted");
    let (path, key) = (folder.file("a.store"), store_key());
    let a = Device::create_in("interrupted-0:phone", &path, &key).unwrap();
    let b = Device::create("interrupted-1:phone");
    a.create_group(group);
    let (_, welcome) = a.add(group, &[b.key_package()]);
    b.join(&welcome).unwrap();
    a.close();
    let saved = rows(&path, &key);
    let saved_file = std::fs::read(&path).unwrap();

    // A write that got as far as changing pages of the file and never
    // committed: the file and its journal are copied as power loss would
    // leave them.
    let writer = connect(&path, &key);
    writer.pragma_update(None, "cache_size", 1).unwrap();
    writer
        .execute_batch(
            "BEGIN IMMEDIATE;
             UPDATE openmls_group_data SET group_data = randomblob(length(group_data) + 4096);
             DELETE FROM openmls_signature_keys;",
        )
        .unwrap();
    let journal = format!("{path}-journal");
    assert!(std::fs::metadata(&journal).unwrap().len() > 0);
    assert_ne!(
        std::fs::read(&path).unwrap(),
        saved_file,
        "no page of the file was changed"
    );
    let crashed = folder.file("crashed.store");
    std::fs::copy(&path, &crashed).unwrap();
    std::fs::copy(&journal, format!("{crashed}-journal")).unwrap();
    drop(writer);

    let a = Device::open(&crashed, &key).unwrap();
    let message = b.encrypt(group, b"after the crash").unwrap();
    assert_eq!(
        a.process(group, &message).unwrap().plaintext,
        b"after the crash"
    );
    a.close();

    // The copy rolled back to exactly what the original had saved.
    let untouched = folder.file("untouched.store");
    std::fs::write(&untouched, &saved_file).unwrap();
    assert_same_rows(&rows(&untouched, &key), &saved);
    let a = Device::open(&untouched, &key).unwrap();
    a.process(group, &message).unwrap();
    a.close();
    assert_same_rows(&rows(&crashed, &key), &rows(&untouched, &key));
}

#[test]
fn bad_requests_fail_with_a_code() {
    let device = Device::create("codes:phone");
    let missing = 0xffff_fff0u32.to_be_bytes();
    assert_eq!(
        request(op::GROUP_MEMBERS, &[&missing, b"codes"]).err(),
        Some(Failure::UnknownDevice as u8)
    );
    assert_eq!(
        device.encrypt(b"nowhere", b"text").err(),
        Some(Failure::UnknownGroup as u8)
    );
    device.create_group(b"codes");
    assert_eq!(
        request(op::CREATE_GROUP, &[&device.0, b"codes"]).err(),
        Some(Failure::GroupExists as u8)
    );
    assert_eq!(
        device.remove(b"codes", &["nobody:phone"]).err(),
        Some(Failure::UnknownMember as u8)
    );
    assert_eq!(
        request(
            op::ADD_MEMBERS,
            &[&device.0, b"codes", b"not a key package"]
        )
        .err(),
        Some(Failure::InvalidKeyPackage as u8)
    );
    assert_eq!(
        device.join(b"not a welcome").err(),
        Some(Failure::InvalidWelcome as u8)
    );
    assert_eq!(
        request(99, &[&device.0]).err(),
        Some(Failure::BadRequest as u8)
    );
    // The number of the removed export operation is not reused.
    assert_eq!(
        request(3, &[&device.0]).err(),
        Some(Failure::BadRequest as u8)
    );
    assert_eq!(
        device.merge(b"codes", b"not staged").err(),
        Some(Failure::NoPendingCommit as u8)
    );
    assert_eq!(
        device.clear(b"nowhere").err(),
        Some(Failure::UnknownGroup as u8)
    );
    // Only an absolute path names a store: SQLite would read the others as
    // a database in memory, or as a URI with options of its own.
    for path in [
        "",
        ":memory:",
        "file:device.store?mode=memory",
        "device.store",
    ] {
        assert_eq!(
            Device::create_in("codes-2:phone", path, &store_key()).err(),
            Some(Failure::BadRequest as u8)
        );
    }
    let folder = Folder::new("codes");
    assert_eq!(
        Device::create_in(
            "codes-2:phone",
            &folder.file("not-made/device.store"),
            &store_key()
        )
        .err(),
        Some(Failure::Storage as u8)
    );
    assert_eq!(
        two42_mls_core::call(op::CREATE_DEVICE, &[0, 0, 0, 9, 1]),
        [Failure::BadRequest as u8]
    );
    assert_eq!(
        request(op::CREATE_DEVICE, &[b""]).err(),
        Some(Failure::BadRequest as u8)
    );

    device.close();
}

#[test]
fn a_key_package_is_used_once() {
    let a = Device::create("once-a:phone");
    let b = Device::create("once-b:phone");
    let key_package = b.key_package();
    a.create_group(b"once-1");
    let (_, welcome) = a.add(b"once-1", &[key_package]);
    b.join(&welcome).unwrap();
    assert_eq!(b.join(&welcome).err(), Some(Failure::InvalidWelcome as u8));
}

#[test]
fn a_removed_device_joins_again_from_a_new_welcome() {
    let group = b"rejoin";
    let devices = group_of(group, 2, "rejoin");
    let (a, b) = (&devices[0], &devices[1]);
    let commit = a.remove(group, &["rejoin-1:phone"]).unwrap();
    assert_eq!(b.process(group, &commit).unwrap().kind, REMOVED);

    let (_, welcome) = a.add(group, &[b.key_package()]);
    assert_eq!(b.join(&welcome).unwrap(), group);
    let message = a.encrypt(group, b"welcome back").unwrap();
    assert_eq!(
        b.process(group, &message).unwrap().plaintext,
        b"welcome back"
    );
    let reply = b.encrypt(group, b"good to be back").unwrap();
    assert_eq!(
        a.process(group, &reply).unwrap().plaintext,
        b"good to be back"
    );
}

#[test]
fn removing_an_identity_removes_every_device_that_carries_it() {
    let group = b"twins";
    let owner = Device::create("twins-0:phone");
    let first = Device::create("twins-1:phone");
    let second = Device::create("twins-1:phone");
    owner.create_group(group);
    let (_, welcome) = owner.add(group, &[first.key_package(), second.key_package()]);
    first.join(&welcome).unwrap();
    second.join(&welcome).unwrap();

    // Naming the identity twice asks for nothing more than naming it once.
    let commit = owner
        .remove(group, &["twins-1:phone", "twins-1:phone"])
        .unwrap();
    assert_eq!(first.process(group, &commit).unwrap().kind, REMOVED);
    assert_eq!(second.process(group, &commit).unwrap().kind, REMOVED);
    assert_eq!(owner.members(group), ["twins-0:phone"]);

    let message = owner.encrypt(group, b"after the removal").unwrap();
    assert!(first.process(group, &message).is_err());
    assert!(second.process(group, &message).is_err());
}

#[test]
fn a_welcome_never_replaces_a_group_the_device_is_still_in() {
    let group = b"no-replace";
    let devices = group_of(group, 2, "no-replace");
    let (a, b) = (&devices[0], &devices[1]);

    let other = Device::create("no-replace-other:phone");
    other.create_group(group);
    let (_, welcome) = other.add(group, &[b.key_package()]);
    assert_eq!(b.join(&welcome).err(), Some(Failure::InvalidWelcome as u8));

    let message = a.encrypt(group, b"still the first group").unwrap();
    assert_eq!(
        b.process(group, &message).unwrap().plaintext,
        b"still the first group"
    );
}

#[test]
fn a_changed_welcome_leaves_the_key_package_for_the_real_one() {
    let group = b"changed-welcome";
    let a = Device::create("changed-welcome-a:phone");
    let b = Device::create("changed-welcome-b:phone");
    a.create_group(group);
    let (_, welcome) = a.add(group, &[b.key_package()]);

    let mut changed = welcome.clone();
    *changed.last_mut().unwrap() ^= 0x01;
    assert_eq!(b.join(&changed).err(), Some(Failure::InvalidWelcome as u8));
    assert_eq!(b.join(&welcome).unwrap(), group);
}

#[test]
fn a_device_gets_its_own_message_back_with_no_sender() {
    let group = b"own";
    let devices = group_of(group, 2, "own");
    let message = devices[0].encrypt(group, b"mine").unwrap();
    let opened = devices[0].process(group, &message).unwrap();
    assert_eq!(opened.kind, OWN);
    assert!(opened.sender.is_empty());
    assert!(opened.plaintext.is_empty());
}
