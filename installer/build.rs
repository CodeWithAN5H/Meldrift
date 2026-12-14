use std::env;
use std::fs;
use std::path::{Path, PathBuf};

/// Resolves the real payload binaries and writes a small Rust file that
/// `meldrift-setup` includes with `include_bytes!`.
///
/// The payload is the release app (`meldrift.exe`), the bundled signaling
/// sidecar and the uninstaller. When a file is absent (for example while
/// running `cargo check` before the first full build) an empty static is
/// emitted, and the setup UI refuses to install with a clear message.
fn main() {
    tauri_build::build();

    let manifest = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("manifest dir"));
    let root = manifest.parent().expect("repo root").to_path_buf();

    let version = fs::read_to_string(root.join("package.json"))
        .ok()
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
        .and_then(|json| json.get("version").and_then(|v| v.as_str()).map(str::to_string))
        .unwrap_or_else(|| env::var("CARGO_PKG_VERSION").unwrap_or_default());
    println!("cargo:rustc-env=MELDRIFT_APP_VERSION={version}");
    println!("cargo:rerun-if-changed=../package.json");

    let payload_dir = env::var("MELDRIFT_PAYLOAD_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| root.join("src-tauri").join("target").join("release"));
    let uninstaller = env::var("MELDRIFT_UNINSTALLER_EXE")
        .map(PathBuf::from)
        .unwrap_or_else(|_| manifest.join("target").join("release").join("meldrift-uninstall.exe"));

    let app_exe = payload_dir.join("meldrift.exe");
    let server_exe = root
        .join("src-tauri")
        .join("binaries")
        .join("meldrift-server-x86_64-pc-windows-msvc.exe");

    let mut code = String::new();
    emit(&mut code, "APP_EXE", &app_exe);
    emit(&mut code, "SERVER_EXE", &server_exe);
    emit(&mut code, "UNINSTALLER_EXE", &uninstaller);

    let out = PathBuf::from(env::var("OUT_DIR").expect("out dir")).join("payload_files.rs");
    fs::write(out, code).expect("write payload_files.rs");
}

fn emit(code: &mut String, name: &str, path: &Path) {
    if path.is_file() {
        let resolved = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
        let text = resolved.to_string_lossy().replace('\\', "/");
        code.push_str(&format!(
            "pub static {name}: &[u8] = include_bytes!(r#\"{text}\"#);\n"
        ));
        println!("cargo:rerun-if-changed={}", resolved.display());
    } else {
        code.push_str(&format!("pub static {name}: &[u8] = &[];\n"));
    }
}
