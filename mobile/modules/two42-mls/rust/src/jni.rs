//! The function Kotlin calls: `app.two42.mls.Two42MlsNative.call`.

use jni::objects::{JByteArray, JClass};
use jni::sys::{jbyteArray, jint};
use jni::JNIEnv;

#[no_mangle]
pub extern "system" fn Java_app_two42_mls_Two42MlsNative_call<'local>(
    env: JNIEnv<'local>,
    _class: JClass<'local>,
    op: jint,
    input: JByteArray<'local>,
) -> jbyteArray {
    let reply = match env.convert_byte_array(&input) {
        Ok(input) => crate::call(op as u32, &input),
        Err(_) => vec![crate::Failure::BadRequest as u8],
    };
    match env.byte_array_from_slice(&reply) {
        Ok(array) => array.into_raw(),
        // Kotlin reads null as an internal failure.
        Err(_) => std::ptr::null_mut(),
    }
}
