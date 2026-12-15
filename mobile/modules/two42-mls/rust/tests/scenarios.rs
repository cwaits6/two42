mod common;

use common::{group_of, request, Device, APPLICATION, COMMIT, OWN, REMOVED};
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
fn an_exported_state_opens_again_with_its_keys_and_groups() {
    let group = b"export";
    let devices = group_of(group, 2, "export");
    let (a, b) = (&devices[0], &devices[1]);
    let unused_key_package = b.key_package();

    let state = b.export();
    assert_eq!(state, b.export(), "the same state exports the same bytes");
    let restored = Device::open(&state).unwrap();

    let message = a.encrypt(group, b"after the restore").unwrap();
    assert_eq!(
        restored.process(group, &message).unwrap().plaintext,
        b"after the restore"
    );
    let reply = restored
        .encrypt(group, b"signed with the stored key")
        .unwrap();
    assert_eq!(a.process(group, &reply).unwrap().sender, b"export-1:phone");

    // A key package made before the export still has its private half.
    let other = b"export-other";
    a.create_group(other);
    let (_, welcome) = a.add(other, &[unused_key_package]);
    assert_eq!(Device::open(&state).unwrap().join(&welcome).unwrap(), other);

    for bad in [&b""[..], b"not a state", &state[..state.len() / 2]] {
        assert_eq!(Device::open(bad).err(), Some(Failure::InvalidState as u8));
    }
}

#[test]
fn bad_requests_fail_with_a_code() {
    let device = Device::create("codes:phone");
    let missing = 0xffff_fff0u32.to_be_bytes();
    assert_eq!(
        request(op::EXPORT_STATE, &[&missing]).err(),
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
