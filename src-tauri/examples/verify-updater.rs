//! Verify a downloaded installer against the updater public key embedded in
//! tauri.conf.json. This uses the same minisign verification dependency family
//! as the official Tauri updater and makes a release check possible without
//! running an installed app.
//!
//! Usage:
//!   cargo run --example verify-updater -- artifacts/Meldrift-Setup.exe artifacts/Meldrift-Setup.exe.sig

use base64::prelude::{Engine as _, BASE64_STANDARD};
use minisign_verify::{PublicKey, Signature};
use std::fs;
use std::path::PathBuf;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args().skip(1);
    let installer = PathBuf::from(args.next().unwrap_or_else(|| {
        "../artifacts/Meldrift-Setup.exe".to_string()
    }));
    let signature_path = PathBuf::from(args.next().unwrap_or_else(|| {
        "../artifacts/Meldrift-Setup.exe.sig".to_string()
    }));

    let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json"))?;
    let public_key = config["plugins"]["updater"]["pubkey"]
        .as_str()
        .ok_or("plugins.updater.pubkey is missing")?;
    // tauri.conf.json stores the base64 of the whole .key.pub file, as the
    // updater plugin expects. The signature asset is also stored base64-encoded
    // so it can sit directly in latest.json.
    let public_text = String::from_utf8(BASE64_STANDARD.decode(public_key.trim())?)?;
    let encoded_key = public_text
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with("untrusted comment:"))
        .last()
        .ok_or("updater public key has no base64 line")?;
    let public_key = PublicKey::from_base64(encoded_key)?;
    let signature_text = String::from_utf8(BASE64_STANDARD.decode(
        fs::read_to_string(&signature_path)?.trim(),
    )?)?;
    let signature = Signature::decode(&signature_text)?;
    let bytes = fs::read(&installer)?;
    public_key.verify(&bytes, &signature, false)?;

    println!("Updater signature is valid for {}", installer.display());
    Ok(())
}
