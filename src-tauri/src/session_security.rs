use std::fs;
use std::io;
use std::path::Path;

/// Prepare the directory used for persisted authentication cookies.
///
/// On Unix-like systems the directory is private to the current user (0700)
/// and an existing cookie file is restricted to owner read/write (0600).
/// Windows ACLs are left to the per-user application data directory; a future
/// migration can move the login secret into the platform credential store.
pub fn prepare_cookie_path(path: &Path) -> io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(parent, fs::Permissions::from_mode(0o700))?;
        }
    }

    #[cfg(unix)]
    if path.exists() {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
    }

    Ok(())
}
