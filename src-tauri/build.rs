fn main() {
    // tauri-build embeds icons/icon.ico in the Windows .exe but doesn't watch it,
    // so a new logo would otherwise keep the old icon until a clean build.
    println!("cargo:rerun-if-changed=icons/icon.ico");
    tauri_build::build()
}
