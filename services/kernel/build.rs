fn main() {
    // ONNX Runtime CoreML uses compiler-rt; thin LTO can discard Rust std's weak definition.
    if std::env::var("CARGO_CFG_TARGET_VENDOR").as_deref() == Ok("apple") {
        println!("cargo:rustc-link-arg=-fapple-link-rtlib");
    }
}
