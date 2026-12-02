//! Debounced notifications for source data only. The window chooses when to refresh.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, mpsc};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use anyhow::Result;
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};

use crate::engine::is_data_file;

// Deleted paths cannot be canonicalized. Compare lexical paths consistently,
// including when Windows notifications omit a canonical path's verbatim prefix.
fn comparable_path(path: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        let text = path.to_string_lossy().replace('\\', "/").to_lowercase();
        if let Some(unc) = text.strip_prefix("//?/unc/") {
            return PathBuf::from(format!("//{unc}"));
        }
        PathBuf::from(text.strip_prefix("//?/").unwrap_or(&text))
    }
    #[cfg(not(windows))]
    {
        path.to_path_buf()
    }
}

pub struct FolderWatch {
    watcher: Option<RecommendedWatcher>,
    stopped: Arc<AtomicBool>,
    worker: Option<JoinHandle<()>>,
}

impl FolderWatch {
    pub fn start(folder: &Path, app_data: &Path, emit: impl Fn(String) + Send + 'static) -> Result<Self> {
        let folder = folder.canonicalize()?;
        let ignored = comparable_path(&app_data.canonicalize()?);
        let (tx, rx) = mpsc::channel();
        let mut watcher = notify::recommended_watcher(move |event| { let _ = tx.send(event); })?;
        watcher.watch(&folder, RecursiveMode::Recursive)?;
        let folder = comparable_path(&folder);
        let stopped = Arc::new(AtomicBool::new(false));
        let stop = stopped.clone();
        let worker = std::thread::spawn(move || {
            let mut changed = HashSet::<PathBuf>::new();
            let mut last_change = Instant::now();
            while !stop.load(Ordering::Acquire) {
                match rx.recv_timeout(Duration::from_millis(100)) {
                    Ok(Ok(event)) if matches!(event.kind, EventKind::Create(_) | EventKind::Modify(_) | EventKind::Remove(_)) => {
                        for path in event.paths {
                            let path = comparable_path(&path);
                            if path.starts_with(&folder) && !path.starts_with(&ignored) && is_data_file(&path) {
                                changed.insert(path);
                                last_change = Instant::now();
                            }
                        }
                    }
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                    _ => {}
                }
                if !changed.is_empty() && last_change.elapsed() >= Duration::from_secs(1) && !stop.load(Ordering::Acquire) {
                    let count = changed.len();
                    emit(format!("{count} {} changed", if count == 1 { "file" } else { "files" }));
                    changed.clear();
                }
            }
        });
        Ok(Self { watcher: Some(watcher), stopped, worker: Some(worker) })
    }
}

impl Drop for FolderWatch {
    fn drop(&mut self) {
        self.stopped.store(true, Ordering::Release);
        self.watcher.take();
        if let Some(worker) = self.worker.take() { let _ = worker.join(); }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn watches_data_with_one_second_debounce_and_ignores_app_cache() {
        let root = tempfile::tempdir().unwrap();
        let app_data = root.path().join("app");
        std::fs::create_dir(&app_data).unwrap();
        let (tx, rx) = mpsc::channel();
        let watcher = FolderWatch::start(root.path(), &app_data, move |message| {
            tx.send(message).unwrap();
        }).unwrap();
        std::fs::write(app_data.join("manifest.json"), "{}").unwrap();
        std::fs::write(root.path().join("readme.txt"), "ignored").unwrap();
        assert!(matches!(rx.recv_timeout(Duration::from_millis(1200)), Err(mpsc::RecvTimeoutError::Timeout)));
        let data = root.path().join("sales.CSV");
        std::fs::write(&data, "amount\n1\n").unwrap();
        assert!(matches!(rx.recv_timeout(Duration::from_millis(400)), Err(mpsc::RecvTimeoutError::Timeout)));
        std::fs::write(&data, "amount\n2\n").unwrap();
        assert!(matches!(rx.recv_timeout(Duration::from_millis(700)), Err(mpsc::RecvTimeoutError::Timeout)));
        assert_eq!(rx.recv_timeout(Duration::from_secs(5)).unwrap(), "1 file changed");
        std::fs::remove_file(&data).unwrap();
        assert_eq!(rx.recv_timeout(Duration::from_secs(5)).unwrap(), "1 file changed");
        let started = Instant::now();
        drop(watcher);
        assert!(started.elapsed() < Duration::from_secs(2));
        std::fs::write(data, "amount\n3\n").unwrap();
        assert!(rx.recv_timeout(Duration::from_millis(1200)).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn canonical_and_notification_paths_compare_equally() {
        assert_eq!(comparable_path(Path::new(r"\\?\C:\Data\APP\cache.json")),
            comparable_path(Path::new(r"c:\data\app\cache.json")));
        assert_eq!(comparable_path(Path::new(r"\\?\UNC\SERVER\Share\sales.csv")),
            comparable_path(Path::new(r"\\server\share\sales.csv")));
    }
}
