use ignore::gitignore::{Gitignore, GitignoreBuilder};
use napi::{bindgen_prelude::AsyncTask, Env, Task};
use napi_derive::napi;
use std::{
    collections::{HashMap, HashSet, VecDeque},
    ffi::OsStr,
    fs, io,
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
    time::UNIX_EPOCH,
};

fn ignored(matcher: &Gitignore, relative: &str) -> bool {
    let path = Path::new(relative);
    let mut parents: Vec<_> = path
        .ancestors()
        .skip(1)
        .filter(|p| !p.as_os_str().is_empty())
        .collect();
    parents.reverse();
    parents
        .into_iter()
        .any(|parent| matcher.matched(parent, true).is_ignore())
        || matcher.matched(path, false).is_ignore()
}

fn collect(
    directory: &Path,
    root: &Path,
    matcher: Option<&Gitignore>,
    paths: &mut Vec<String>,
) -> napi::Result<()> {
    let entries = fs::read_dir(directory).map_err(fs_error)?;

    for entry in entries {
        let entry = entry.map_err(fs_error)?;
        let file_type = entry.file_type().map_err(fs_error)?;
        if file_type.is_symlink() {
            continue;
        }
        let name = entry.file_name();
        if name.to_string_lossy().starts_with('.') {
            continue;
        }

        let path = entry.path();
        let relative = path
            .strip_prefix(root)
            .map_err(|error| napi::Error::from_reason(error.to_string()))?;
        let value = relative.to_string_lossy();
        let value = if cfg!(windows) {
            value.replace('\\', "/")
        } else {
            value.into_owned()
        };
        if matcher.is_some_and(|matcher| ignored(matcher, &value)) {
            continue;
        }
        if file_type.is_dir() {
            collect(&path, root, matcher, paths)?;
        } else if path.extension().and_then(OsStr::to_str).is_some_and(|ext| {
            matches!(
                ext.to_lowercase().as_str(),
                "md" | "flow" | "canvas" | "json"
            )
        }) && fs::symlink_metadata(&path).map_err(fs_error)?.is_file()
            && fs::canonicalize(&path).map_err(fs_error)?.starts_with(root)
        {
            paths.push(value);
        }
    }
    Ok(())
}

fn load_ignore_rules(root: &Path) -> Option<Gitignore> {
    fs::read(root.join(".taglineignore"))
        .ok()
        .and_then(|contents| {
            let contents = String::from_utf8_lossy(&contents);
            let mut builder = GitignoreBuilder::new("");
            builder.case_insensitive(true).ok()?;
            for line in contents.split('\n') {
                let _ = builder.add_line(None, line.trim_end_matches('\r'));
            }
            builder.build().ok()
        })
}

#[napi]
pub fn list_note_paths(root: String) -> napi::Result<Vec<String>> {
    let root = fs::canonicalize(root).map_err(fs_error)?;
    let matcher = load_ignore_rules(&root);
    let mut paths = Vec::new();
    collect(&root, &root, matcher.as_ref(), &mut paths)?;
    paths.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
    Ok(paths)
}

#[napi(object)]
pub struct VaultEntry {
    pub parent: i32,
    pub name: String,
    pub path: String,
    pub is_folder: bool,
    pub mtime: Option<f64>,
    pub text: Option<String>,
}

struct CachedText {
    mtime: f64,
    size: u64,
    text: String,
}

static CONTENTS: OnceLock<Mutex<HashMap<String, HashMap<String, CachedText>>>> = OnceLock::new();

fn fs_error(error: io::Error) -> napi::Error {
    let code = match (cfg!(windows), error.raw_os_error(), error.kind()) {
        (true, Some(1921), _) => "ELOOP",
        (true, Some(5), _) => "EACCES",
        (true, Some(1920), _) => "EACCES",
        (true, Some(32 | 33), _) => "EBUSY",
        (_, _, io::ErrorKind::NotFound) => "ENOENT",
        (_, _, io::ErrorKind::PermissionDenied) => "EACCES",
        (_, _, io::ErrorKind::NotADirectory) => "ENOTDIR",
        (_, _, io::ErrorKind::IsADirectory) => "EISDIR",
        _ => "UNKNOWN",
    };
    napi::Error::from_reason(format!(
        "TAGLINE_VAULT_ERROR:{code}:{}: {error}",
        error.raw_os_error().unwrap_or(0)
    ))
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn windows_access_denied_is_eacces() {
        let error = fs_error(io::Error::from_raw_os_error(5));
        assert!(error.reason.starts_with("TAGLINE_VAULT_ERROR:EACCES:5:"));
    }
}

fn mtime_ms(time: std::time::SystemTime) -> f64 {
    match time.duration_since(UNIX_EPOCH) {
        Ok(duration) => duration.as_secs() as f64 * 1000.0 + duration.subsec_nanos() as f64 / 1e6,
        Err(error) => {
            let duration = error.duration();
            -(duration.as_secs() as f64 * 1000.0 + duration.subsec_nanos() as f64 / 1e6)
        }
    }
}

fn load_vault_entries(
    root: String,
    base: String,
    include_contents: bool,
) -> napi::Result<Vec<VaultEntry>> {
    let root_path = Path::new(&root);
    let real_root = fs::canonicalize(root_path).map_err(fs_error)?;
    let matcher = load_ignore_rules(root_path);
    let mut entries: Vec<VaultEntry> = Vec::new();
    let mut directories = VecDeque::from([(root_path.to_path_buf(), base, -1)]);
    let mut files: Vec<(PathBuf, usize)> = Vec::new();
    while let Some((directory, prefix, parent)) = directories.pop_front() {
        for entry in fs::read_dir(&directory).map_err(fs_error)? {
            let entry = entry.map_err(fs_error)?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') {
                continue;
            }
            let relative = if prefix.is_empty() {
                name.clone()
            } else {
                format!("{prefix}/{name}")
            };
            if matcher
                .as_ref()
                .is_some_and(|matcher| ignored(matcher, &relative))
            {
                continue;
            }
            let file_type = entry.file_type().map_err(fs_error)?;
            if file_type.is_symlink() {
                continue;
            }
            let folder = file_type.is_dir();
            if !folder
                && !Path::new(&name)
                    .extension()
                    .and_then(OsStr::to_str)
                    .is_some_and(|ext| {
                        matches!(
                            ext.to_lowercase().as_str(),
                            "md" | "flow" | "canvas" | "json"
                        )
                    })
            {
                continue;
            }
            // Node reconstructs paths from decoded directory entry names.
            let full = directory.join(&name);
            let index = entries.len();
            entries.push(VaultEntry {
                parent,
                name,
                path: relative.clone(),
                is_folder: folder,
                mtime: None,
                text: None,
            });
            if folder {
                directories.push_back((full, relative, index as i32));
            } else {
                files.push((full, index));
            }
        }
    }
    let cache = CONTENTS.get_or_init(|| Mutex::new(HashMap::new()));
    let mut seen = HashSet::new();
    let mut skipped = HashSet::new();
    for (full, index) in files {
        let metadata = fs::symlink_metadata(&full).map_err(fs_error)?;
        if !metadata.is_file()
            || !fs::canonicalize(&full)
                .map_err(fs_error)?
                .starts_with(&real_root)
        {
            skipped.insert(index);
            continue;
        }
        let mtime = mtime_ms(metadata.modified().map_err(fs_error)?);
        let entry = &mut entries[index];
        entry.mtime = Some(mtime);
        if include_contents {
            seen.insert(entry.path.clone());
            let cached_text = cache
                .lock()
                .map_err(|error| napi::Error::from_reason(error.to_string()))?
                .get(&root)
                .and_then(|cached| cached.get(&entry.path))
                .filter(|value| value.mtime == mtime && value.size == metadata.len())
                .map(|value| value.text.clone());
            let text = match cached_text {
                Some(text) => text,
                None => String::from_utf8_lossy(&fs::read(&full).map_err(fs_error)?).into_owned(),
            };
            cache
                .lock()
                .map_err(|error| napi::Error::from_reason(error.to_string()))?
                .entry(root.clone())
                .or_default()
                .insert(
                    entry.path.clone(),
                    CachedText {
                        mtime,
                        size: metadata.len(),
                        text: text.clone(),
                    },
                );
            entry.text = Some(text);
        }
    }
    if include_contents {
        if let Some(cached) = cache
            .lock()
            .map_err(|error| napi::Error::from_reason(error.to_string()))?
            .get_mut(&root)
        {
            cached.retain(|path, _| seen.contains(path));
        }
    }
    let mut indices = HashMap::new();
    let mut retained = Vec::new();
    for (old_index, mut entry) in entries.into_iter().enumerate() {
        if skipped.contains(&old_index) {
            continue;
        }
        if entry.parent != -1 {
            entry.parent = indices[&(entry.parent as usize)];
        }
        indices.insert(old_index, retained.len() as i32);
        retained.push(entry);
    }
    Ok(retained)
}

pub struct LoadVaultTask {
    root: String,
    base: String,
    include_contents: bool,
}

impl Task for LoadVaultTask {
    type Output = Vec<VaultEntry>;
    type JsValue = Vec<VaultEntry>;

    fn compute(&mut self) -> napi::Result<Self::Output> {
        load_vault_entries(self.root.clone(), self.base.clone(), self.include_contents)
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> napi::Result<Self::JsValue> {
        Ok(output)
    }
}

#[napi]
pub fn load_vault(root: String, base: String, include_contents: bool) -> AsyncTask<LoadVaultTask> {
    AsyncTask::new(LoadVaultTask {
        root,
        base,
        include_contents,
    })
}
