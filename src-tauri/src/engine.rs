//! The data engine. It finds the data files in a folder, loads them into a
//! DuckDB cache for that folder, describes them for the AI, and runs the AI's
//! queries on a locked-down connection.
//!
//! Two connections, never open at the same time:
//! - a loading connection, which may read the folder's files, and
//! - a query connection: read-only, with no file or network access and its
//!   settings locked, so SQL written by a model can only read loaded tables.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use anyhow::{anyhow, bail, Context, Result};
use duckdb::types::{TimeUnit, Value, ValueRef};
use duckdb::{AccessMode, Config, Connection};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::excel;
use crate::util::{self, clip, quote_ident, quote_literal, sanitize_ident};

const MANIFEST_VERSION: u32 = 1;
const MAX_FILES: usize = 300;
const MAX_DEPTH: usize = 4;
const MAX_CATALOG_COLUMNS: usize = 120;
const MAX_EXCEL_BYTES: u64 = 300 * 1024 * 1024;
const LOAD_MEMORY: &str = "2GB";
const QUERY_MEMORY: &str = "1GB";
pub const MAX_RESULT_ROWS: usize = 5_000;

/// What the AI (and the sidebar) knows about one column.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ColumnInfo {
    pub name: String,
    pub dtype: String,
    pub min: Option<String>,
    pub max: Option<String>,
    pub approx_unique: Option<u64>,
    pub null_pct: Option<f64>,
    /// Most common values with counts, for low-cardinality text columns.
    pub top_values: Vec<(String, u64)>,
    /// A few example values, for other text columns.
    pub examples: Vec<String>,
}

/// One loaded table: a CSV/Parquet/JSON file, or one sheet of a workbook.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TableInfo {
    pub name: String,
    pub source: String,
    pub sheet: Option<String>,
    pub rows: u64,
    pub columns: Vec<ColumnInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct FileEntry {
    rel_path: String,
    size: u64,
    mtime_ms: u64,
    tables: Vec<String>,
    error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct Manifest {
    version: u32,
    folder: String,
    files: Vec<FileEntry>,
    tables: Vec<TableInfo>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SkippedFile {
    pub path: String,
    pub reason: String,
}

/// What the frontend shows about the open folder.
#[derive(Debug, Clone, Serialize)]
pub struct FolderInfo {
    pub path: String,
    pub key: String,
    pub tables: Vec<TableInfo>,
    pub skipped: Vec<SkippedFile>,
    pub load_ms: u64,
    pub reloaded_files: usize,
}

/// Rows from one query, in a compact shape for charts.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QueryResult {
    pub columns: Vec<String>,
    /// "number", "text", "date", "time", "bool" or "other", per column.
    pub types: Vec<String>,
    pub rows: Vec<Vec<serde_json::Value>>,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TablePreview {
    pub table: String,
    pub rows: u64,
    pub columns: Vec<ColumnInfo>,
    pub result: QueryResult,
}

pub(crate) fn is_data_file(path: &Path) -> bool {
    kind_of(path).is_some()
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    Csv,
    Excel,
    Parquet,
    Json,
}

fn kind_of(path: &Path) -> Option<Kind> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    match ext.as_str() {
        "csv" | "tsv" | "tab" | "psv" => Some(Kind::Csv),
        "xlsx" | "xlsm" | "xlsb" | "xls" | "ods" => Some(Kind::Excel),
        "parquet" => Some(Kind::Parquet),
        "json" | "jsonl" | "ndjson" => Some(Kind::Json),
        _ => None,
    }
}

struct Found {
    abs: PathBuf,
    rel: String,
    size: u64,
    mtime_ms: u64,
    kind: Kind,
}

/// A stable id for a folder: the first 16 hex digits of its path's SHA-256.
pub fn folder_key(folder: &Path) -> String {
    let normalized = folder.to_string_lossy().replace('\\', "/").to_lowercase();
    let digest = Sha256::digest(normalized.trim_end_matches('/').as_bytes());
    hex::encode(digest)[..16].to_string()
}

fn threads() -> i64 {
    std::thread::available_parallelism().map(|n| n.get().min(4) as i64).unwrap_or(2)
}

pub struct Engine {
    folder: PathBuf,
    key: String,
    manifest: Manifest,
    conn: Connection,
    skipped: Vec<SkippedFile>,
    load_ms: u64,
    reloaded_files: usize,
}

impl Engine {
    /// Opens a folder: loads new and changed files into its cache, drops
    /// tables whose files are gone, and opens the query connection.
    pub fn open(folder: &Path, cache_root: &Path, progress: &dyn Fn(String)) -> Result<Engine> {
        let started = Instant::now();
        if !folder.is_dir() {
            bail!("{} is not a folder", folder.display());
        }
        let key = folder_key(folder);
        let cache_dir = cache_root.join(&key);
        std::fs::create_dir_all(&cache_dir)?;
        let db_path = cache_dir.join("data.duckdb");
        let manifest_path = cache_dir.join("manifest.json");
        let tmp_dir = cache_dir.join("tmp");
        std::fs::create_dir_all(&tmp_dir)?;

        progress("Looking for data files…".into());
        let (found, mut skipped) = discover(folder)?;

        let mut manifest: Manifest = std::fs::read(&manifest_path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Manifest>(util::strip_bom(&bytes)).ok())
            .filter(|m| m.version == MANIFEST_VERSION && db_path.exists())
            .unwrap_or_default();
        manifest.version = MANIFEST_VERSION;
        manifest.folder = folder.display().to_string();

        let old_files: HashMap<String, FileEntry> =
            manifest.files.drain(..).map(|f| (f.rel_path.clone(), f)).collect();
        let found_paths: HashSet<&str> = found.iter().map(|f| f.rel.as_str()).collect();

        let mut keep: Vec<FileEntry> = Vec::new();
        let mut changed: Vec<&Found> = Vec::new();
        for file in &found {
            match old_files.get(&file.rel) {
                Some(old) if old.size == file.size && old.mtime_ms == file.mtime_ms => keep.push(old.clone()),
                _ => changed.push(file),
            }
        }
        let gone: Vec<&FileEntry> =
            old_files.values().filter(|f| !found_paths.contains(f.rel_path.as_str())).collect();

        if changed.is_empty() && gone.is_empty() && db_path.exists() {
            // Nothing to load.
        } else {
            let conn = Connection::open_with_flags(
                &db_path,
                Config::default()
                    .enable_autoload_extension(false)?
                    .max_memory(LOAD_MEMORY)?
                    .threads(threads())?
                    .with("temp_directory", tmp_dir.to_string_lossy())?,
            )
            .context("couldn't open the folder's cache")?;

            // Tables of changed or deleted files go; their names are reused when the file comes back.
            let mut old_names: HashMap<String, Vec<(Option<String>, String)>> = HashMap::new();
            for table in &manifest.tables {
                old_names
                    .entry(table.source.clone())
                    .or_default()
                    .push((table.sheet.clone(), table.name.clone()));
            }
            let stale: HashSet<String> = changed
                .iter()
                .map(|f| f.rel.clone())
                .chain(gone.iter().map(|f| f.rel_path.clone()))
                .collect();
            for source in &stale {
                if let Some(entry) = old_files.get(source) {
                    for table in &entry.tables {
                        conn.execute_batch(&format!("DROP TABLE IF EXISTS {}", quote_ident(table)))?;
                    }
                }
            }
            manifest.tables.retain(|t| !stale.contains(&t.source));

            let mut taken: HashSet<String> = manifest.tables.iter().map(|t| t.name.clone()).collect();
            let total = changed.len();
            for (i, file) in changed.iter().enumerate() {
                progress(format!("Reading {} ({} of {total})…", file.rel, i + 1));
                let hints = old_names.get(&file.rel).cloned().unwrap_or_default();
                let mut entry = FileEntry {
                    rel_path: file.rel.clone(),
                    size: file.size,
                    mtime_ms: file.mtime_ms,
                    tables: Vec::new(),
                    error: None,
                };
                match load_file(&conn, file, &cache_dir, &hints, &mut taken) {
                    Ok(tables) => {
                        for (name, sheet) in tables {
                            match describe_table(&conn, &name, &file.rel, sheet.clone()) {
                                Ok(info) => {
                                    entry.tables.push(name);
                                    manifest.tables.push(info);
                                }
                                Err(e) => {
                                    let _ = conn.execute_batch(&format!("DROP TABLE IF EXISTS {}", quote_ident(&name)));
                                    entry.error = Some(short_error(&e));
                                }
                            }
                        }
                    }
                    Err(e) => entry.error = Some(short_error(&e)),
                }
                keep.push(entry);
            }
            conn.execute_batch("CHECKPOINT")?;
            drop(conn);
        }

        for entry in &keep {
            if let Some(reason) = &entry.error {
                if entry.tables.is_empty() {
                    skipped.push(SkippedFile { path: entry.rel_path.clone(), reason: reason.clone() });
                }
            }
        }
        keep.sort_by(|a, b| a.rel_path.cmp(&b.rel_path));
        manifest.files = keep;
        manifest
            .tables
            .sort_by(|a, b| a.source.cmp(&b.source).then_with(|| a.name.cmp(&b.name)));
        util::write_atomic(&manifest_path, &serde_json::to_vec_pretty(&manifest)?)?;

        let conn = open_query_connection(&db_path, &tmp_dir)?;
        Ok(Engine {
            folder: folder.to_path_buf(),
            key,
            manifest,
            conn,
            skipped,
            load_ms: started.elapsed().as_millis() as u64,
            reloaded_files: changed.len(),
        })
    }

    pub fn folder(&self) -> &Path {
        &self.folder
    }

    pub fn key(&self) -> &str {
        &self.key
    }

    pub fn tables(&self) -> &[TableInfo] {
        &self.manifest.tables
    }

    pub fn info(&self) -> FolderInfo {
        FolderInfo {
            path: self.folder.display().to_string(),
            key: self.key.clone(),
            tables: self.manifest.tables.clone(),
            skipped: self.skipped.clone(),
            load_ms: self.load_ms,
            reloaded_files: self.reloaded_files,
        }
    }

    pub fn preview_table(&self, table: &str, limit: usize) -> Result<TablePreview> {
        let table = self.tables().iter().find(|t| t.name == table)
            .ok_or_else(|| anyhow!("That table isn't in the open folder's catalog."))?;
        let result = self.query(
            &format!("SELECT * FROM {} LIMIT {}", quote_ident(&table.name), limit.min(500) + 1),
            limit.min(500),
            Duration::from_secs(30),
        )?;
        Ok(TablePreview { table: table.name.clone(), rows: table.rows, columns: table.columns.clone(), result })
    }

    /// Runs one read-only query, stopping it after `timeout`.
    pub fn query(&self, sql: &str, max_rows: usize, timeout: Duration) -> Result<QueryResult> {
        let sql = clean_sql(sql)?;
        let handle = self.conn.interrupt_handle();
        let finished = Arc::new(AtomicBool::new(false));
        let timed_out = Arc::new(AtomicBool::new(false));
        let watchdog = {
            let finished = finished.clone();
            let timed_out = timed_out.clone();
            std::thread::spawn(move || {
                let deadline = Instant::now() + timeout;
                while Instant::now() < deadline {
                    if finished.load(Ordering::Relaxed) {
                        return;
                    }
                    std::thread::sleep(Duration::from_millis(25));
                }
                if !finished.load(Ordering::Relaxed) {
                    timed_out.store(true, Ordering::Relaxed);
                    handle.interrupt();
                }
            })
        };
        let result = run_query(&self.conn, &sql, max_rows);
        finished.store(true, Ordering::Relaxed);
        let _ = watchdog.join();
        if timed_out.load(Ordering::Relaxed) {
            bail!("the query took longer than {} seconds and was stopped", timeout.as_secs());
        }
        result
    }
}

fn open_query_connection(db_path: &Path, tmp_dir: &Path) -> Result<Connection> {
    // Order matters: DuckDB refuses to change the temp directory once external
    // access is off, and refuses every change once the configuration is locked.
    let config = Config::default()
        .access_mode(AccessMode::ReadOnly)?
        .with("temp_directory", tmp_dir.to_string_lossy())?
        .max_memory(QUERY_MEMORY)?
        .threads(threads())?
        .enable_autoload_extension(false)?
        .with("autoinstall_known_extensions", "false")?
        .enable_external_access(false)?
        .with("lock_configuration", "true")?;
    Connection::open_with_flags(db_path, config).context("couldn't open the folder's data for queries")
}

fn short_error(e: &anyhow::Error) -> String {
    let text = format!("{e:#}");
    clip(text.lines().next().unwrap_or("unknown error"), 240)
}

fn discover(folder: &Path) -> Result<(Vec<Found>, Vec<SkippedFile>)> {
    let mut found = Vec::new();
    let mut skipped = Vec::new();
    let mut stack = vec![(folder.to_path_buf(), 0usize)];
    while let Some((dir, depth)) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        let mut entries: Vec<_> = entries.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for entry in entries {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            let Ok(meta) = entry.metadata() else { continue };
            if meta.is_dir() {
                let ignored = name.starts_with('.')
                    || matches!(name.as_str(), "node_modules" | "__pycache__" | "$RECYCLE.BIN" | "System Volume Information");
                if depth < MAX_DEPTH && !ignored {
                    stack.push((path, depth + 1));
                }
                continue;
            }
            if name.starts_with("~$") || name.starts_with('.') {
                continue;
            }
            let Some(kind) = kind_of(&path) else { continue };
            let rel = path
                .strip_prefix(folder)
                .unwrap_or(&path)
                .to_string_lossy()
                .replace('\\', "/");
            if meta.len() == 0 {
                skipped.push(SkippedFile { path: rel, reason: "the file is empty".into() });
                continue;
            }
            if kind == Kind::Excel && meta.len() > MAX_EXCEL_BYTES {
                skipped.push(SkippedFile {
                    path: rel,
                    reason: "workbooks over 300 MB aren't supported yet; save it as CSV".into(),
                });
                continue;
            }
            if found.len() >= MAX_FILES {
                skipped.push(SkippedFile { path: rel, reason: format!("only the first {MAX_FILES} files are read") });
                continue;
            }
            let mtime_ms = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            found.push(Found { abs: path, rel, size: meta.len(), mtime_ms, kind });
        }
    }
    found.sort_by(|a, b| a.rel.cmp(&b.rel));
    Ok((found, skipped))
}

fn unique_name(base: &str, taken: &mut HashSet<String>) -> String {
    let mut name = base.to_string();
    let mut n = 2;
    while taken.contains(&name) {
        name = format!("{base}_{n}");
        n += 1;
    }
    taken.insert(name.clone());
    name
}

/// The old table name for this file (and sheet), if it's free again.
fn reuse(hints: &[(Option<String>, String)], sheet: Option<&str>, taken: &mut HashSet<String>) -> Option<String> {
    let (_, name) = hints.iter().find(|(s, _)| s.as_deref() == sheet)?;
    if taken.contains(name) {
        return None;
    }
    taken.insert(name.clone());
    Some(name.clone())
}

fn file_stem(rel: &str) -> String {
    Path::new(rel).file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| rel.to_string())
}

/// Loads one file. Returns the tables it made, with their sheet names.
fn load_file(
    conn: &Connection,
    file: &Found,
    cache_dir: &Path,
    hints: &[(Option<String>, String)],
    taken: &mut HashSet<String>,
) -> Result<Vec<(String, Option<String>)>> {
    let stem = file_stem(&file.rel);
    let path = file.abs.to_string_lossy().to_string();
    match file.kind {
        Kind::Csv => {
            let name = reuse(hints, None, taken).unwrap_or_else(|| unique_name(&sanitize_ident(&stem), taken));
            if let Err(e) = load_csv(conn, &name, &path, false) {
                taken.remove(&name);
                return Err(e);
            }
            Ok(vec![(name, None)])
        }
        Kind::Parquet | Kind::Json => {
            let name = reuse(hints, None, taken).unwrap_or_else(|| unique_name(&sanitize_ident(&stem), taken));
            let reader = if file.kind == Kind::Parquet { "read_parquet" } else { "read_json_auto" };
            let sql = format!(
                "CREATE OR REPLACE TABLE {} AS SELECT * FROM {reader}({})",
                quote_ident(&name),
                quote_literal(&path)
            );
            if let Err(e) = conn.execute_batch(&sql) {
                taken.remove(&name);
                return Err(anyhow!(e));
            }
            Ok(vec![(name, None)])
        }
        Kind::Excel => {
            let sheets_dir = cache_dir.join("sheets");
            let sheets = excel::sheets_to_csv(&file.abs, &sheets_dir, &sanitize_ident(&stem))?;
            if sheets.is_empty() {
                bail!("no sheet with a header row and data was found");
            }
            let single = sheets.len() == 1;
            let mut tables = Vec::new();
            let mut last_error = None;
            for sheet in sheets {
                let base = if single { sanitize_ident(&stem) } else { sanitize_ident(&format!("{stem} {}", sheet.sheet)) };
                let name = reuse(hints, Some(&sheet.sheet), taken).unwrap_or_else(|| unique_name(&base, taken));
                let csv_path = sheet.csv_path.to_string_lossy().to_string();
                match load_csv(conn, &name, &csv_path, true) {
                    Ok(()) => tables.push((name, Some(sheet.sheet.clone()))),
                    Err(e) => {
                        taken.remove(&name);
                        last_error = Some(e);
                    }
                }
                let _ = std::fs::remove_file(&sheet.csv_path);
            }
            if tables.is_empty() {
                return Err(last_error.unwrap_or_else(|| anyhow!("no sheet could be read")));
            }
            Ok(tables)
        }
    }
}

/// Loads a CSV, trying stricter type detection first and looser options after.
fn load_csv(conn: &Connection, name: &str, path: &str, has_header: bool) -> Result<()> {
    let header = if has_header { ", header=true" } else { "" };
    let attempts = [
        format!("auto_detect=true{header}"),
        format!("auto_detect=true, sample_size=-1{header}"),
        format!("auto_detect=true, sample_size=-1, ignore_errors=true{header}"),
        format!("auto_detect=true, sample_size=-1, encoding='latin-1'{header}"),
        format!("all_varchar=true, ignore_errors=true{header}"),
    ];
    let mut last = None;
    for options in &attempts {
        let sql = format!(
            "CREATE OR REPLACE TABLE {} AS SELECT * FROM read_csv({}, {options})",
            quote_ident(name),
            quote_literal(path)
        );
        match conn.execute_batch(&sql) {
            Ok(()) => return Ok(()),
            Err(e) => last = Some(e),
        }
    }
    Err(anyhow!(last.expect("at least one attempt")))
}

fn is_text_type(dtype: &str) -> bool {
    let t = dtype.to_ascii_uppercase();
    t == "VARCHAR" || t.starts_with("ENUM") || t == "BOOLEAN"
}

/// Row count, column types and a light profile of each column.
fn describe_table(conn: &Connection, name: &str, source: &str, sheet: Option<String>) -> Result<TableInfo> {
    let table = quote_ident(name);
    let rows: i64 = conn.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))?;

    let mut columns = Vec::new();
    let summarize = format!(
        "SELECT column_name, column_type, CAST(min AS VARCHAR), CAST(max AS VARCHAR), \
         CAST(approx_unique AS BIGINT), CAST(null_percentage AS DOUBLE) FROM (SUMMARIZE {table})"
    );
    let summarized = (|| -> Result<Vec<ColumnInfo>> {
        let mut stmt = conn.prepare(&summarize)?;
        let mut out = Vec::new();
        let mut result = stmt.query([])?;
        while let Some(r) = result.next()? {
            let dtype: String = r.get(1)?;
            let text = is_text_type(&dtype);
            out.push(ColumnInfo {
                name: r.get(0)?,
                min: if text { None } else { r.get::<_, Option<String>>(2)?.map(|s| clip(&s, 40)) },
                max: if text { None } else { r.get::<_, Option<String>>(3)?.map(|s| clip(&s, 40)) },
                approx_unique: r.get::<_, Option<i64>>(4)?.map(|n| n.max(0) as u64),
                null_pct: r.get::<_, Option<f64>>(5)?,
                dtype,
                top_values: Vec::new(),
                examples: Vec::new(),
            });
        }
        Ok(out)
    })();
    match summarized {
        Ok(list) => columns = list,
        Err(_) => {
            let mut stmt = conn.prepare(&format!("SELECT column_name, column_type FROM (DESCRIBE {table})"))?;
            let mut result = stmt.query([])?;
            while let Some(r) = result.next()? {
                columns.push(ColumnInfo {
                    name: r.get(0)?,
                    dtype: r.get(1)?,
                    min: None,
                    max: None,
                    approx_unique: None,
                    null_pct: None,
                    top_values: Vec::new(),
                    examples: Vec::new(),
                });
            }
        }
    }
    columns.truncate(MAX_CATALOG_COLUMNS);

    if rows > 0 {
        for column in columns.iter_mut().filter(|c| is_text_type(&c.dtype)) {
            let col = quote_ident(&column.name);
            if column.approx_unique.is_some_and(|n| n <= 30) {
                let sql = format!(
                    "SELECT CAST({col} AS VARCHAR), count(*) FROM {table} WHERE {col} IS NOT NULL \
                     GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 8"
                );
                if let Ok(mut stmt) = conn.prepare(&sql) {
                    if let Ok(mut result) = stmt.query([]) {
                        while let Ok(Some(r)) = result.next() {
                            if let (Ok(v), Ok(n)) = (r.get::<_, String>(0), r.get::<_, i64>(1)) {
                                column.top_values.push((clip(&v, 60), n.max(0) as u64));
                            }
                        }
                    }
                }
            } else {
                let sql = format!(
                    "SELECT DISTINCT CAST({col} AS VARCHAR) FROM {table} WHERE {col} IS NOT NULL LIMIT 3"
                );
                if let Ok(mut stmt) = conn.prepare(&sql) {
                    if let Ok(mut result) = stmt.query([]) {
                        while let Ok(Some(r)) = result.next() {
                            if let Ok(v) = r.get::<_, String>(0) {
                                column.examples.push(clip(&v, 60));
                            }
                        }
                    }
                }
            }
        }
    }

    Ok(TableInfo { name: name.to_string(), source: source.to_string(), sheet, rows: rows.max(0) as u64, columns })
}

/// Accepts exactly one read-only statement: SELECT, WITH, FROM, VALUES,
/// PIVOT, UNPIVOT, TABLE, SUMMARIZE or DESCRIBE. A trailing `;` is dropped.
pub fn clean_sql(sql: &str) -> Result<String> {
    let mut s = sql.trim().to_string();
    while s.ends_with(';') {
        s.pop();
        s = s.trim_end().to_string();
    }
    if s.is_empty() {
        bail!("the query is empty");
    }
    let (code, has_semicolon) = strip_comments_and_strings(&s);
    if has_semicolon {
        bail!("only one statement is allowed per query");
    }
    let first = code
        .trim_start_matches(|c: char| c.is_whitespace() || c == '(')
        .split(|c: char| !c.is_ascii_alphabetic())
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    match first.as_str() {
        "select" | "with" | "from" | "values" | "pivot" | "unpivot" | "table" | "summarize" | "describe" => Ok(s),
        "" => bail!("the query is empty"),
        other => bail!("only SELECT queries are allowed (this one starts with {})", other.to_uppercase()),
    }
}

/// The query with comments and quoted text blanked out, and whether a `;`
/// appears outside them.
fn strip_comments_and_strings(sql: &str) -> (String, bool) {
    let chars: Vec<char> = sql.chars().collect();
    let mut out = String::with_capacity(sql.len());
    let mut semicolon = false;
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        let next = chars.get(i + 1).copied();
        if c == '-' && next == Some('-') {
            while i < chars.len() && chars[i] != '\n' {
                i += 1;
            }
            out.push(' ');
        } else if c == '/' && next == Some('*') {
            i += 2;
            while i < chars.len() && !(chars[i] == '*' && chars.get(i + 1) == Some(&'/')) {
                i += 1;
            }
            i += 2;
            out.push(' ');
        } else if c == '\'' || c == '"' {
            let quote = c;
            i += 1;
            while i < chars.len() {
                if chars[i] == quote {
                    if chars.get(i + 1) == Some(&quote) {
                        i += 2;
                        continue;
                    }
                    break;
                }
                i += 1;
            }
            i += 1;
            out.push_str(" x ");
        } else {
            if c == ';' {
                semicolon = true;
            }
            out.push(c);
            i += 1;
        }
    }
    (out, semicolon)
}

fn simple_type(debug: &str) -> &'static str {
    if debug.starts_with("Int") || debug.starts_with("UInt") || debug.starts_with("Float") || debug.starts_with("Decimal") {
        "number"
    } else if debug.starts_with("Date") || debug.starts_with("Timestamp") {
        "date"
    } else if debug.starts_with("Time") {
        "time"
    } else if debug.starts_with("Boolean") {
        "bool"
    } else if debug.contains("Utf8") {
        "text"
    } else {
        "other"
    }
}

fn run_query(conn: &Connection, sql: &str, max_rows: usize) -> Result<QueryResult> {
    let mut stmt = conn.prepare(sql)?;
    let mut rows_out = Vec::new();
    let mut truncated = false;
    let (columns, count) = {
        let mut rows = stmt.query([])?;
        let (columns, count) = match rows.as_ref() {
            Some(s) => (s.column_names(), s.column_count()),
            None => (Vec::new(), 0),
        };
        while let Some(row) = rows.next()? {
            if rows_out.len() >= max_rows {
                truncated = true;
                break;
            }
            let mut values = Vec::with_capacity(count);
            for i in 0..count {
                values.push(to_json(row.get_ref(i)?));
            }
            rows_out.push(values);
        }
        (columns, count)
    };
    let types = (0..count).map(|i| simple_type(&format!("{:?}", stmt.column_type(i))).to_string()).collect();
    Ok(QueryResult { columns, types, rows: rows_out, truncated })
}

fn to_micros(unit: TimeUnit, value: i64) -> i64 {
    match unit {
        TimeUnit::Second => value.saturating_mul(1_000_000),
        TimeUnit::Millisecond => value.saturating_mul(1_000),
        TimeUnit::Microsecond => value,
        TimeUnit::Nanosecond => value / 1_000,
    }
}

fn number(f: f64) -> serde_json::Value {
    serde_json::Number::from_f64(f).map(serde_json::Value::Number).unwrap_or(serde_json::Value::Null)
}

fn to_json(value: ValueRef<'_>) -> serde_json::Value {
    use serde_json::Value as J;
    match value {
        ValueRef::Null => J::Null,
        ValueRef::Boolean(b) => J::Bool(b),
        ValueRef::TinyInt(i) => J::from(i),
        ValueRef::SmallInt(i) => J::from(i),
        ValueRef::Int(i) => J::from(i),
        ValueRef::BigInt(i) => J::from(i),
        ValueRef::HugeInt(i) => i64::try_from(i).map(J::from).unwrap_or_else(|_| number(i as f64)),
        ValueRef::UHugeInt(u) => u64::try_from(u).map(J::from).unwrap_or_else(|_| number(u as f64)),
        ValueRef::UTinyInt(u) => J::from(u),
        ValueRef::USmallInt(u) => J::from(u),
        ValueRef::UInt(u) => J::from(u),
        ValueRef::UBigInt(u) => J::from(u),
        ValueRef::Float(f) => number(f as f64),
        ValueRef::Double(f) => number(f),
        ValueRef::Decimal(d) => d.to_string().parse::<f64>().map(number).unwrap_or(J::Null),
        ValueRef::Timestamp(unit, v) => J::String(util::format_timestamp_micros(to_micros(unit, v))),
        ValueRef::Date32(days) => J::String(util::format_date(days as i64)),
        ValueRef::Time64(unit, v) => J::String(util::format_time_micros(to_micros(unit, v))),
        ValueRef::Text(bytes) => J::String(String::from_utf8_lossy(bytes).into_owned()),
        ValueRef::Blob(_) | ValueRef::Geometry(_) => J::String("(binary)".into()),
        ValueRef::Interval { months, days, nanos } => {
            J::String(format!("{months} months {days} days {}s", nanos / 1_000_000_000))
        }
        other => match other.to_owned() {
            Value::Enum(s) | Value::Text(s) => J::String(s),
            owned => J::String(clip(&format!("{owned:?}"), 200)),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn sample_folder() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let mut csv = std::fs::File::create(dir.path().join("Sales 2024.csv")).unwrap();
        writeln!(csv, "order_date,region,amount,units").unwrap();
        for i in 0..120 {
            let region = ["West", "East", "North", "South"][i % 4];
            writeln!(csv, "2024-{:02}-{:02},{region},{}.5,{}", i % 12 + 1, i % 28 + 1, 100 + i, i % 7).unwrap();
        }
        drop(csv);

        let mut workbook = rust_xlsxwriter::Workbook::new();
        let sheet = workbook.add_worksheet();
        sheet.set_name("Targets").unwrap();
        sheet.write_string(0, 0, "Team targets for 2024").unwrap();
        sheet.write_string(2, 0, "Region").unwrap();
        sheet.write_string(2, 1, "Target").unwrap();
        for (i, region) in ["West", "East", "North", "South"].iter().enumerate() {
            sheet.write_string(3 + i as u32, 0, *region).unwrap();
            sheet.write_number(3 + i as u32, 1, 5000.0 + i as f64 * 250.0).unwrap();
        }
        let people = workbook.add_worksheet();
        people.set_name("People").unwrap();
        people.write_string(0, 0, "Name").unwrap();
        people.write_string(0, 1, "Region").unwrap();
        people.write_string(1, 0, "Ana").unwrap();
        people.write_string(1, 1, "West").unwrap();
        workbook.save(dir.path().join("plan.xlsx")).unwrap();

        std::fs::write(dir.path().join("empty.csv"), "").unwrap();
        std::fs::write(dir.path().join("notes.txt"), "not data").unwrap();
        dir
    }

    #[test]
    fn loads_profiles_and_queries_a_folder() {
        let folder = sample_folder();
        let cache = tempfile::tempdir().unwrap();
        let engine = Engine::open(folder.path(), cache.path(), &|_| {}).unwrap();
        let names: Vec<&str> = engine.tables().iter().map(|t| t.name.as_str()).collect();
        assert_eq!(names, vec!["sales_2024", "plan_people", "plan_targets"]);

        let sales = &engine.tables()[0];
        assert_eq!(sales.rows, 120);
        let region = sales.columns.iter().find(|c| c.name == "region").unwrap();
        assert_eq!(region.top_values.len(), 4);
        let date = sales.columns.iter().find(|c| c.name == "order_date").unwrap();
        assert_eq!(date.dtype, "DATE");

        let targets = engine.tables().iter().find(|t| t.name == "plan_targets").unwrap();
        assert_eq!(targets.rows, 4);
        assert_eq!(targets.sheet.as_deref(), Some("Targets"));

        let info = engine.info();
        assert!(info.skipped.iter().any(|s| s.path == "empty.csv"));

        let result = engine
            .query(
                "SELECT region, sum(amount) AS total FROM sales_2024 GROUP BY 1 ORDER BY total DESC;",
                100,
                Duration::from_secs(10),
            )
            .unwrap();
        assert_eq!(result.columns, vec!["region", "total"]);
        assert_eq!(result.types, vec!["text", "number"]);
        assert_eq!(result.rows.len(), 4);

        let dates = engine
            .query("SELECT date_trunc('month', order_date) AS m, count(*) AS n FROM sales_2024 GROUP BY 1 ORDER BY 1", 100, Duration::from_secs(10))
            .unwrap();
        assert_eq!(dates.rows[0][0], serde_json::json!("2024-01-01"));
        assert_eq!(dates.types[0], "date");
    }

    #[test]
    fn query_connection_is_locked_down() {
        let folder = sample_folder();
        let cache = tempfile::tempdir().unwrap();
        let engine = Engine::open(folder.path(), cache.path(), &|_| {}).unwrap();
        let file = folder.path().join("Sales 2024.csv").to_string_lossy().to_string();
        let t = Duration::from_secs(10);

        assert!(engine.query(&format!("SELECT * FROM read_csv({})", quote_literal(&file)), 10, t).is_err());
        assert!(engine.query("DROP TABLE sales_2024", 10, t).is_err());
        assert!(engine.query("SELECT 1; DROP TABLE sales_2024", 10, t).is_err());
        assert!(engine.query("WITH x AS (SELECT 1 AS a) SELECT * FROM x", 10, t).is_ok());
        // Settings are locked, and nothing can be written.
        assert!(engine.conn.execute_batch("SET enable_external_access = true").is_err());
        assert!(engine.conn.execute_batch("SET memory_limit = '50GB'").is_err());
        assert!(engine.conn.execute_batch("CREATE TABLE x AS SELECT 1").is_err());
    }

    #[test]
    fn preview_table_validates_catalog_names_and_caps_rows() {
        let folder = tempfile::tempdir().unwrap();
        let cache = tempfile::tempdir().unwrap();
        let mut csv = String::from("id,value\n");
        for i in 0..650 { csv.push_str(&format!("{i},{}\n", i * 2)); }
        std::fs::write(folder.path().join("sales.csv"), csv).unwrap();
        let engine = Engine::open(folder.path(), cache.path(), &|_| {}).unwrap();
        for name in ["", "missing", "SALES", "sales; DROP TABLE sales", "sales\"; SELECT 1", "read_csv('x.csv')", "information_schema.tables"] {
            assert!(engine.preview_table(name, 100).is_err(), "accepted {name:?}");
        }
        let preview = engine.preview_table("sales", 100).unwrap();
        assert_eq!(preview.table, "sales");
        assert_eq!(preview.rows, 650);
        assert_eq!(preview.columns.len(), 2);
        assert_eq!(preview.result.rows.len(), 100);
        assert_eq!(preview.result.rows[0][0], serde_json::json!(0));
        assert_eq!(preview.result.rows[99][0], serde_json::json!(99));
        assert!(preview.result.truncated);
        assert_eq!(engine.preview_table("sales", 10000).unwrap().result.rows.len(), 500);
        assert!(engine.preview_table("sales", 0).unwrap().result.rows.is_empty());
        assert_eq!(engine.tables()[0].rows, 650);
    }

    #[test]
    fn reopening_reuses_the_cache_and_picks_up_changes() {
        let folder = sample_folder();
        let cache = tempfile::tempdir().unwrap();
        let first = Engine::open(folder.path(), cache.path(), &|_| {}).unwrap();
        assert_eq!(first.reloaded_files, 2);
        drop(first);

        let second = Engine::open(folder.path(), cache.path(), &|_| {}).unwrap();
        assert_eq!(second.reloaded_files, 0);
        assert_eq!(second.tables().len(), 3);
        drop(second);

        std::fs::remove_file(folder.path().join("plan.xlsx")).unwrap();
        std::fs::write(folder.path().join("extra.csv"), "a,b\n1,2\n3,4\n").unwrap();
        let third = Engine::open(folder.path(), cache.path(), &|_| {}).unwrap();
        assert_eq!(third.reloaded_files, 1);
        let mut names: Vec<&str> = third.tables().iter().map(|t| t.name.as_str()).collect();
        names.sort();
        assert_eq!(names, vec!["extra", "sales_2024"]);
    }

    #[test]
    fn sql_guard() {
        assert!(clean_sql("select 1;").is_ok());
        assert!(clean_sql("  (SELECT 1)").is_ok());
        assert!(clean_sql("SELECT ';' AS semi").is_ok());
        assert!(clean_sql("SELECT 1 -- ; not a statement").is_ok());
        assert!(clean_sql("INSERT INTO t VALUES (1)").is_err());
        assert!(clean_sql("COPY t TO 'x.csv'").is_err());
        assert!(clean_sql("SELECT 1; SELECT 2").is_err());
        assert!(clean_sql("ATTACH 'x.db'").is_err());
        assert!(clean_sql("").is_err());
    }
}
