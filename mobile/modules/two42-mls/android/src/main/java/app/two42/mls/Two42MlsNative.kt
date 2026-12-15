package app.two42.mls

// The Rust library in jniLibs/. Its one function takes a framed request and
// returns a framed reply, or null when it could not allocate one.
internal object Two42MlsNative {
  init {
    System.loadLibrary("two42_mls_core")
  }

  @JvmStatic
  external fun call(op: Int, input: ByteArray): ByteArray?
}
