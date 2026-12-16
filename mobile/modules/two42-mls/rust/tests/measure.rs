//! Prints what a fifty-member group costs on this machine:
//! `cargo test --release --test measure -- --ignored --nocapture`.

mod common;

use std::time::Instant;

use common::{group_of, store_key, Device, Folder};

fn median(mut values: Vec<f64>) -> f64 {
    values.sort_by(f64::total_cmp);
    values[values.len() / 2]
}

#[test]
#[ignore = "a measurement, not a check"]
fn fifty_member_group_costs() {
    let group = b"measure";
    let started = Instant::now();
    let devices = group_of(group, 50, "measure");
    println!(
        "build a 50-member group: {:.1} ms",
        started.elapsed().as_secs_f64() * 1e3
    );

    let (mut add_ms, mut remove_ms, mut send_ms, mut open_ms, mut commit_ms) =
        (vec![], vec![], vec![], vec![], vec![]);
    let (mut add_size, mut welcome_size, mut remove_size, mut send_size) = (0, 0, 0, 0);
    for round in 0..9 {
        let identity = format!("measure-new-{round}:phone");
        let newcomer = Device::create(&identity);
        let key_package = newcomer.key_package();

        let started = Instant::now();
        let (commit, welcome) = devices[0].add(group, &[key_package]);
        add_ms.push(started.elapsed().as_secs_f64() * 1e3);
        (add_size, welcome_size) = (commit.len(), welcome.len());
        let started = Instant::now();
        devices[1].process(group, &commit).unwrap();
        commit_ms.push(started.elapsed().as_secs_f64() * 1e3);
        for device in &devices[2..] {
            device.process(group, &commit).unwrap();
        }

        let started = Instant::now();
        let commit = devices[0].remove(group, &[&identity]).unwrap();
        remove_ms.push(started.elapsed().as_secs_f64() * 1e3);
        remove_size = commit.len();
        for device in &devices[1..] {
            device.process(group, &commit).unwrap();
        }

        let text = [b'm'; 200];
        let started = Instant::now();
        let message = devices[0].encrypt(group, &text).unwrap();
        send_ms.push(started.elapsed().as_secs_f64() * 1e3);
        send_size = message.len();
        let started = Instant::now();
        devices[1].process(group, &message).unwrap();
        open_ms.push(started.elapsed().as_secs_f64() * 1e3);
    }
    println!(
        "add one member:    {:.2} ms, commit {add_size} B, welcome {welcome_size} B",
        median(add_ms)
    );
    println!("open that commit:  {:.2} ms", median(commit_ms));
    println!(
        "remove one member: {:.2} ms, commit {remove_size} B",
        median(remove_ms)
    );
    println!(
        "send 200 bytes:    {:.2} ms, message {send_size} B",
        median(send_ms)
    );
    println!("open that message: {:.2} ms", median(open_ms));
}

/// The same send and open for a member whose state is an encrypted file:
/// each one ends with that conversation's rows written and synced.
#[test]
#[ignore = "a measurement, not a check"]
fn fifty_member_group_costs_on_a_file() {
    let group = b"measure-file";
    let folder = Folder::new("measure");
    let (path, key) = (folder.file("member.store"), store_key());
    let member = Device::create_in("measure-file-member:phone", &path, &key).unwrap();
    let others: Vec<Device> = (0..49)
        .map(|i| Device::create(&format!("measure-file-{i}:phone")))
        .collect();
    others[0].create_group(group);
    let mut key_packages: Vec<Vec<u8>> = others[1..].iter().map(Device::key_package).collect();
    key_packages.push(member.key_package());
    let (_, welcome) = others[0].add(group, &key_packages);
    let started = Instant::now();
    member.join(&welcome).unwrap();
    println!(
        "join, on a file:           {:.2} ms",
        started.elapsed().as_secs_f64() * 1e3
    );
    others[1].join(&welcome).unwrap();

    let (mut send_ms, mut open_ms, mut stage_ms, mut clear_ms) = (vec![], vec![], vec![], vec![]);
    let text = [b'm'; 200];
    for round in 0..9 {
        let started = Instant::now();
        let message = member.encrypt(group, &text).unwrap();
        send_ms.push(started.elapsed().as_secs_f64() * 1e3);
        others[1].process(group, &message).unwrap();
        let message = others[1].encrypt(group, &text).unwrap();
        let started = Instant::now();
        member.process(group, &message).unwrap();
        open_ms.push(started.elapsed().as_secs_f64() * 1e3);

        let newcomer = Device::create(&format!("measure-file-new-{round}:phone"));
        let key_package = newcomer.key_package();
        let started = Instant::now();
        member.stage_add(group, &[key_package]).unwrap();
        stage_ms.push(started.elapsed().as_secs_f64() * 1e3);
        let started = Instant::now();
        member.clear(group).unwrap();
        clear_ms.push(started.elapsed().as_secs_f64() * 1e3);
    }
    println!("send 200 bytes, on a file: {:.2} ms", median(send_ms));
    println!("open that, on a file:      {:.2} ms", median(open_ms));
    println!("stage an add, on a file:   {:.2} ms", median(stage_ms));
    println!("clear it, on a file:       {:.2} ms", median(clear_ms));
    member.close();
    println!(
        "store file, one member of a 50-member group: {} B",
        std::fs::metadata(&path).unwrap().len()
    );
}
