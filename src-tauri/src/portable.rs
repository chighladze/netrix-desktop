//! Windows Portable is selected by the marker shipped beside the executable.
use std::fs;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io;
use std::path::{Path, PathBuf};

pub const PREFIX: &str = "com.netrix.portable.";
pub struct Profile {
    pub data: PathBuf,
    pub identifier: String,
}

fn check_storage(
    data: &Path,
    hard_link: impl FnOnce(&Path, &Path) -> io::Result<()>,
) -> io::Result<()> {
    // Only initial setup publishes identity files with a hard link. Let the
    // backend diagnose any incomplete existing identity without modifying it.
    let fresh = !data.join("database.db").try_exists()?
        && !data.join(".database-key").try_exists()?
        && !data.join(".secret_key").try_exists()?
        && !data.join(".vault_salt").try_exists()?;
    let probe = data.join(format!(".write-test-{}", uuid::Uuid::new_v4()));
    drop(fs::File::create_new(&probe)?);
    let result = if fresh {
        let link = probe.with_extension("link");
        match hard_link(&probe, &link) {
            Ok(()) => fs::remove_file(link),
            Err(error) => Err(io::Error::new(
                error.kind(),
                format!("A new Portable workspace requires hard links. Use a writable NTFS folder.\n\n{error}"),
            )),
        }
    } else {
        Ok(())
    };
    let cleanup = fs::remove_file(probe);
    result.and(cleanup)
}

impl Profile {
    /// Tauri resolves its own per-user directories before the setup callback.
    /// Keep those paths beside the portable workspace even on restricted accounts.
    pub fn configure(&self, config: &mut tauri::utils::config::Config) -> io::Result<PathBuf> {
        let webview = self.data.join("WebView2");
        fs::create_dir_all(&webview)?;
        config.identifier.clone_from(&self.identifier);
        config.app.app_directories_override = Some(
            tauri::utils::config::AppDirectoriesOverride::Root(self.data.clone()),
        );
        Ok(webview)
    }

    pub fn beside(exe: &Path) -> io::Result<Option<Self>> {
        let root = exe
            .parent()
            .ok_or_else(|| io::Error::other("Missing executable directory"))?;
        match fs::metadata(root.join("Netrix.portable")) {
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Ok(marker) if marker.is_file() => {}
            Ok(_) => return Err(io::Error::other("Netrix.portable must be a file")),
            Err(error) => return Err(error),
        }
        let data = root.join("Data");
        fs::create_dir_all(&data)?;
        // Detect read-only media before starting either process. Never fall back
        // to the installed workspace when a portable workspace is unwritable.
        check_storage(&data, |source, link| fs::hard_link(source, link))?;
        let mut hash = DefaultHasher::new();
        data.canonicalize()?
            .to_string_lossy()
            .to_lowercase()
            .hash(&mut hash);
        Ok(Some(Self {
            data,
            identifier: format!("{PREFIX}{:016x}", hash.finish()),
        }))
    }
}

#[cfg(windows)]
pub fn startup_error(message: &str) -> ! {
    use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};
    let body: Vec<u16> = message.encode_utf16().chain([0]).collect();
    let title: Vec<u16> = "Netrix Portable".encode_utf16().chain([0]).collect();
    // Both strings are null-terminated and valid through this synchronous call.
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            body.as_ptr(),
            title.as_ptr(),
            MB_OK | MB_ICONERROR,
        )
    };
    std::process::exit(1);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn portable_routes_shell_and_webview_storage_under_data() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&root).unwrap();
        fs::write(root.join("Netrix.portable"), "").unwrap();
        let profile = Profile::beside(&root.join("Netrix.exe")).unwrap().unwrap();
        let mut config = tauri::utils::config::Config::default();
        let webview = profile.configure(&mut config).unwrap();
        assert!(webview.is_dir());
        assert_eq!(webview, root.join("Data/WebView2"));
        assert_eq!(config.identifier, profile.identifier);
        assert_eq!(
            config.app.app_directories_override,
            Some(tauri::utils::config::AppDirectoriesOverride::Root(
                root.join("Data")
            ))
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn fresh_storage_requires_hard_links_and_cleans_both_probe_paths() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&root).unwrap();
        fs::write(root.join("unrelated.txt"), "keep").unwrap();
        let error = check_storage(&root, |probe, _| {
            assert!(probe.is_file());
            Err(io::Error::from(io::ErrorKind::Unsupported))
        })
        .unwrap_err();
        assert!(error.to_string().contains("hard links"));
        assert!(error.to_string().contains("NTFS"));
        assert_eq!(root.read_dir().unwrap().count(), 1);
        check_storage(&root, |source, link| fs::hard_link(source, link)).unwrap();
        assert_eq!(root.read_dir().unwrap().count(), 1);
        assert_eq!(
            fs::read_to_string(root.join("unrelated.txt")).unwrap(),
            "keep"
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn existing_or_partial_portable_profiles_only_need_the_write_probe() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&root).unwrap();
        for name in [".secret_key", ".vault_salt", ".database-key", "database.db"] {
            let path = root.join(name);
            fs::write(&path, "fixture").unwrap();
            check_storage(&root, |_, _| panic!("unexpected hard link")).unwrap();
            assert_eq!(fs::read_to_string(&path).unwrap(), "fixture");
            assert_eq!(root.read_dir().unwrap().count(), 1);
            fs::remove_file(path).unwrap();
        }
        fs::remove_dir(root).unwrap();
    }

    #[test]
    fn only_an_explicit_marker_enables_portable_and_invalid_data_fails_closed() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&root).unwrap();
        let exe = root.join("Netrix.exe");
        assert!(Profile::beside(&exe).unwrap().is_none());
        assert!(!root.join("Data").exists());
        fs::create_dir(root.join("Data")).unwrap();
        assert!(Profile::beside(&exe).unwrap().is_none());
        fs::write(root.join("Netrix.portable"), "").unwrap();
        let profile = Profile::beside(&exe).unwrap().unwrap();
        assert_eq!(profile.data, root.join("Data"));
        assert_eq!(
            profile.identifier,
            Profile::beside(&exe).unwrap().unwrap().identifier
        );
        assert!(profile.identifier.starts_with(PREFIX));
        assert_eq!(profile.data.read_dir().unwrap().count(), 0);
        fs::remove_dir(&profile.data).unwrap();
        fs::write(&profile.data, "occupied").unwrap();
        assert!(Profile::beside(&exe).is_err());
        fs::remove_dir_all(root).unwrap();
    }
}
