//! Downloads the opencode that Recipe Box runs, once AI is turned on in Settings. The app is
//! tested with one version of opencode, so it keeps its own copy of that version in its data
//! folder and never uses one installed on the computer. When an update of the app moves to
//! another version, the new one is downloaded and the old one deleted.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde::Serialize;
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

/// To move to another version, take the size and SHA-256 of its files from
/// https://api.github.com/repos/anomalyco/opencode/releases/tags/v<version>.
pub const VERSION: &str = "2.6.7";

struct Archive {
    file: &'static str,
    size: u64,
    sha256: &'static str,
}

/// The file for this computer, or none if opencode isn't made for it.
const ARCHIVE: Option<Archive> = if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
    Some(Archive {
        file: "opencode-darwin-arm64.zip",
        size: 113_797_936,
        sha256: "d9e33dc8611784f98bfdf290a43fa3cd08c6c3da81e241bea583fe09c728ce51",
    })
} else if cfg!(all(target_os = "macos", target_arch = "x86_64")) {
    Some(Archive {
        file: "opencode-darwin-x64.zip",
        size: 114_055_924,
        sha256: "b13e35a091aa5660a878ec47f572665c954259de610bdcbbe8377f2a6ee9350c",
    })
} else if cfg!(all(target_os = "linux", target_arch = "aarch64")) {
    Some(Archive {
        file: "opencode-linux-arm64.tar.gz",
        size: 127_608_651,
        sha256: "0dfa90d9c80b232d017b6d14432306e47ed491eb9e99efdf2a8c2b4e261ee184",
    })
} else if cfg!(all(target_os = "linux", target_arch = "x86_64")) {
    Some(Archive {
        file: "opencode-linux-x64.tar.gz",
        size: 129_773_307,
        sha256: "528ca8f31e1260ac12e3a1898227637fec5254fd0286f0b56dbe740b8ba87217",
    })
} else if cfg!(all(target_os = "windows", target_arch = "x86_64")) {
    // The other x64 one needs AVX2, which inexpensive PCs went without until around 2021.
    Some(Archive {
        file: "opencode-windows-x64-baseline.zip",
        size: 131_273_531,
        sha256: "3c983d26dba540fd984ba5c49af219ac5dc59067ee45ed3b293e500b6dbd3ea6",
    })
} else {
    None
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    installed: bool,
    /// The size of the download in bytes, or none if there isn't one for this computer.
    download_size: Option<u64>,
}

pub fn status(data_dir: &Path) -> Status {
    Status { installed: binary(data_dir).is_file(), download_size: ARCHIVE.map(|a| a.size) }
}

fn versions_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("opencode/versions")
}

fn binary(data_dir: &Path) -> PathBuf {
    versions_dir(data_dir).join(VERSION).join(format!("opencode{}", std::env::consts::EXE_SUFFIX))
}

/// A command that runs out of sight. On Windows it would otherwise open a console window.
pub fn hidden(program: impl AsRef<std::ffi::OsStr>) -> Command {
    #[allow(unused_mut)]
    let mut command = Command::new(program);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    command
}

/// One download at a time: a job that starts during the download waits for it.
static INSTALLING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// The path of the app's opencode, downloading it first if it isn't there. `progress` gets
/// the number of bytes downloaded so far.
pub async fn ensure(data_dir: &Path, progress: impl Fn(u64)) -> Result<PathBuf, String> {
    let binary = binary(data_dir);
    if binary.is_file() {
        return Ok(binary);
    }
    let _turn = INSTALLING.lock().await;
    if binary.is_file() {
        return Ok(binary);
    }
    let archive = ARCHIVE.ok_or("AI isn’t available on this kind of computer")?;
    let versions = versions_dir(data_dir);
    // Older versions, and what's left of a download the app quit during.
    let _ = std::fs::remove_dir_all(&versions);
    let partial = versions.join("partial");
    std::fs::create_dir_all(&partial).map_err(|e| e.to_string())?;
    let _cleanup = RemoveDir(partial.clone());
    let download = partial.join(archive.file);
    let url = format!("https://github.com/anomalyco/opencode/releases/download/v{VERSION}/{}", archive.file);
    fetch(&url, &archive, &download, progress).await?;
    unpack(&download, &partial).await?;
    std::fs::remove_file(&download).map_err(|e| e.to_string())?;
    // Moved into place whole, so a file at `binary` is always a finished one.
    std::fs::rename(&partial, versions.join(VERSION)).map_err(|e| e.to_string())?;
    if !binary.is_file() {
        return Err("The download didn’t contain opencode".into());
    }
    Ok(binary)
}

/// Removes the unfinished download when it fails or is canceled. A finished one has been moved.
struct RemoveDir(PathBuf);

impl Drop for RemoveDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

async fn fetch(url: &str, archive: &Archive, dest: &Path, progress: impl Fn(u64)) -> Result<(), String> {
    let failed = |e: reqwest::Error| format!("The download didn’t finish ({})", e.without_url());
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(30))
        .read_timeout(Duration::from_secs(60))
        .build()
        .map_err(failed)?;
    let mut response = client.get(url).send().await.and_then(|r| r.error_for_status()).map_err(failed)?;
    let mut file = tokio::fs::File::create(dest).await.map_err(|e| e.to_string())?;
    let mut hash = Sha256::new();
    let (mut done, mut reported) = (0, 0);
    while let Some(chunk) = response.chunk().await.map_err(failed)? {
        file.write_all(&chunk).await.map_err(|e| format!("The download couldn’t be saved ({e})"))?;
        hash.update(&chunk);
        done += chunk.len() as u64;
        if done - reported > archive.size / 200 {
            reported = done;
            progress(done);
        }
    }
    file.flush().await.map_err(|e| format!("The download couldn’t be saved ({e})"))?;
    if format!("{:x}", hash.finalize()) != archive.sha256 {
        return Err("The download was damaged. Try again.".into());
    }
    Ok(())
}

/// Unpacks with the system's tar, which reads the .tar.gz on Linux and the .zip on macOS and Windows.
async fn unpack(archive: &Path, dir: &Path) -> Result<(), String> {
    let output = hidden("tar")
        .arg("-xf")
        .arg(archive)
        .arg("-C")
        .arg(dir)
        .stdin(Stdio::null())
        .kill_on_drop(true)
        .output()
        .await
        .map_err(|e| format!("The download couldn’t be unpacked ({e})"))?;
    if !output.status.success() {
        return Err(format!("The download couldn’t be unpacked ({})", String::from_utf8_lossy(&output.stderr).trim()));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Downloads the real file: `cargo test -- --ignored download`.
    #[tokio::test]
    #[ignore = "downloads 130 MB"]
    async fn download_and_unpack() {
        let dir = std::env::temp_dir().join(format!("recipebox-install-{}", uuid::Uuid::new_v4()));
        let old = versions_dir(&dir).join("1.0.0");
        std::fs::create_dir_all(&old).unwrap();
        let seen = std::sync::Mutex::new(Vec::new());
        let path = ensure(&dir, |done| seen.lock().unwrap().push(done)).await.unwrap();
        assert!(path.metadata().unwrap().len() > ARCHIVE.unwrap().size);
        assert!(seen.lock().unwrap().is_sorted() && seen.lock().unwrap().len() > 100);
        assert!(!old.exists() && !versions_dir(&dir).join("partial").exists());
        assert!(status(&dir).installed);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
