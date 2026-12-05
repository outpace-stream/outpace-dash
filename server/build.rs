// rust-embed only tracks files that existed at compile time in release builds, so a binary
// built before `web/dist` existed would keep serving 503 after the frontend is built.
fn main() {
    println!("cargo:rerun-if-changed=../web/dist");
    println!("cargo:rerun-if-changed=../web/dist/assets");
    println!("cargo:rerun-if-changed=../web/dist/index.html");
}
