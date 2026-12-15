//! A test's view of the crate: the same framed calls the phone app makes.
#![allow(dead_code)]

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

pub struct Device(pub [u8; 4]);

impl Device {
    pub fn create(identity: &str) -> Self {
        let reply = request(op::CREATE_DEVICE, &[identity.as_bytes()]).unwrap();
        Self(reply[0].as_slice().try_into().unwrap())
    }

    pub fn open(state: &[u8]) -> Result<Self, u8> {
        let reply = request(op::OPEN_DEVICE, &[state])?;
        Ok(Self(reply[0].as_slice().try_into().unwrap()))
    }

    pub fn export(&self) -> Vec<u8> {
        request(op::EXPORT_STATE, &[&self.0]).unwrap().remove(0)
    }

    pub fn close(self) {
        request(op::CLOSE_DEVICE, &[&self.0]).unwrap();
    }

    pub fn key_package(&self) -> Vec<u8> {
        request(op::CREATE_KEY_PACKAGES, &[&self.0, &1u32.to_be_bytes()])
            .unwrap()
            .remove(0)
    }

    pub fn create_group(&self, group: &[u8]) {
        request(op::CREATE_GROUP, &[&self.0, group]).unwrap();
    }

    /// The commit and the welcome.
    pub fn add(&self, group: &[u8], key_packages: &[Vec<u8>]) -> (Vec<u8>, Vec<u8>) {
        let mut fields: Vec<&[u8]> = vec![&self.0, group];
        fields.extend(key_packages.iter().map(Vec::as_slice));
        let mut reply = request(op::ADD_MEMBERS, &fields).unwrap();
        let welcome = reply.remove(1);
        (reply.remove(0), welcome)
    }

    pub fn remove(&self, group: &[u8], identities: &[&str]) -> Result<Vec<u8>, u8> {
        let mut fields: Vec<&[u8]> = vec![&self.0, group];
        fields.extend(identities.iter().map(|i| i.as_bytes()));
        Ok(request(op::REMOVE_MEMBERS, &fields)?.remove(0))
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
