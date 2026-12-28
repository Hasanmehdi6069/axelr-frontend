// axelr-worker.js — Axelr deterministic worker (module worker, same-origin).
// Replaces ai-worker.js, data-worker.js, embed-worker.js and the execution
// half of code-sandbox.js. No LLM here, no prompts here: Twin owns generation.
// Runtimes load lazily, pinned, and only ONE heavy runtime stays resident —
// loading DuckDB evicts embeddings/Pyodide and vice versa. That exclusion
// rule is what keeps this alive on low-end phones.
// Protocol: {id,type,payload} -> {id,type:'result'|'error'|'progress',...}

const PINNED = Object.freeze({
  transformers: 'https://esm.run/@huggingface/transformers@3.5.1',
  duckdb: 'https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@1.29.0/+esm',
  pyodide: 'https://cdn.jsdelivr.net/pyodide/v0.25.0/full/',
  orama: 'https://esm.run/@orama/orama@2.1.2',
  pdfjs: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.0.379/build/pdf.min.mjs',
  readability: 'https://esm.run/@mozilla/readability@0.5.0',
  linkedom: 'https://esm.run/linkedom@0.18.5',
  sql: 'https://esm.run/sql.js@1.12.0',
});
const EMBED_MODEL = 'Xenova/all-MiniLM-L6-v2'; // 384-dim, q8
const MAX_ROWS = 1000, MAX_TEXTS = 256, MAX_CHARS = 200_000;

let resident = null; // 'duckdb' | 'embed' | 'pyodide' | 'orama' | 'pdfjs' | 'readability' | 'sql' | null
let duck = null, embedder = null, pyodide = null, orama = null, pdfjs = null, readability = null, sqlDb = null;
const oramaVaults = new Map();

const post = (id, type, extra = {}) => self.postMessage({ id, type, ...extra });
const progress = (id, stage) => post(id, 'progress', { stage });

const HEAVY = new Set(['duckdb', 'embed', 'pyodide']);
async function evictExcept(keep) {
  if (keep !== '__none__' && (!HEAVY.has(keep) || resident === keep)) { if (HEAVY.has(keep)) resident = keep; return; }
  if (duck) { try { await duck.conn?.close(); await duck.db?.terminate(); } catch { } duck = null; }
  if (embedder) { try { await embedder.dispose?.(); } catch { } embedder = null; }
  pyodide = null;
  resident = keep;
  // sqlDb + oramaVaults deliberately survive: they hold user memory and
  // are small. Evicting them silently deleted custom instructions.
}

// ── Embeddings: real vectors, never zero-filled fakes ───────────────────────
async function getEmbedder(id) {
  if (embedder) return embedder;
  await evictExcept('embed');
  progress(id, 'loading-embedding-model');
  const tf = await import(PINNED.transformers);
  embedder = await tf.pipeline('feature-extraction', EMBED_MODEL, { dtype: 'q8' });
  return embedder;
}
async function embed(id, { texts }) {
  if (!Array.isArray(texts) || !texts.length) throw new Error('texts_required');
  if (texts.length > MAX_TEXTS) throw new Error(`too_many_texts:max_${MAX_TEXTS}`);
  const clean = texts.map((t) => String(t).slice(0, 4000));
  const pipe = await getEmbedder(id);
  const out = await pipe(clean, { pooling: 'mean', normalize: true });
  const dim = out.dims[out.dims.length - 1];
  const flat = Array.from(out.data);
  return { dim, vectors: clean.map((_, i) => flat.slice(i * dim, (i + 1) * dim)) };
}

// ── DuckDB: CSV in via registered file text, SELECT/WITH out, capped rows ──
async function getDuck(id) {
  if (duck) return duck;
  await evictExcept('duckdb');
  progress(id, 'loading-duckdb');
  const duckdb = await import(PINNED.duckdb);
  const bundle = await duckdb.selectBundle(duckdb.getJsDelivrBundles());
  const workerUrl = URL.createObjectURL(new Blob(
    [`importScripts("${bundle.mainWorker}");`], { type: 'text/javascript' }));
  const db = new duckdb.AsyncDuckDB(new duckdb.ConsoleLogger(), new Worker(workerUrl));
  try { await db.instantiate(bundle.mainModule, bundle.pthreadWorker); }
  catch { await db.instantiate(bundle.mainModule); } // no cross-origin isolation: single-thread
  URL.revokeObjectURL(workerUrl);
  duck = { db, conn: await db.connect() };
  return duck;
}
const ident = (name) => {
  const t = String(name || '').replace(/\W+/g, '_');
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(t)) throw new Error(`bad_table_name:${name}`);
  return t;
};
function validateSQL(sql) {
  const s = String(sql ?? '').trim().replace(/;+\s*$/, '');
  if (!/^(SELECT|WITH)\b/i.test(s)) throw new Error('sql_must_start_with_select_or_with');
  if (s.includes(';')) throw new Error('sql_single_statement_only');
  if (/\b(DROP|TRUNCATE|ALTER|DELETE|INSERT|UPDATE|ATTACH|PRAGMA|COPY|INSTALL|LOAD)\b/i.test(s)) {
    throw new Error('sql_contains_banned_statement');
  }
  return s;
}
async function loadCsv(id, { table, csvText }) {
  const t = ident(table), text = String(csvText ?? '');
  if (!text) throw new Error('csv_empty');
  if (text.length > 20 * 1024 * 1024) throw new Error('csv_too_large:max_20mb');
  const { db, conn } = await getDuck(id);
  const file = `${t}.csv`;
  await db.registerFileText(file, text); // data as file, never interpolated into SQL
  await conn.query(`CREATE OR REPLACE TABLE "${t}" AS SELECT * FROM read_csv_auto('${file}', header=true)`);
  const desc = await conn.query(`DESCRIBE "${t}"`);
  const count = await conn.query(`SELECT COUNT(*) AS n FROM "${t}"`);
  return {
    table: t,
    columns: desc.toArray().map((r) => String(r.toJSON().column_name)),
    rowCount: Number(count.toArray()[0].toJSON().n),
  };
}
async function query(id, { sql }) {
  const s = validateSQL(sql);
  const { conn } = await getDuck(id);
  const table = await conn.query(s);
  const rows = table.toArray().slice(0, MAX_ROWS).map((r) => {
    const obj = r.toJSON();
    for (const k of Object.keys(obj)) if (typeof obj[k] === 'bigint') obj[k] = obj[k].toString();
    return obj;
  });
  return { columns: table.schema.fields.map((f) => f.name), rows, rowCount: rows.length, truncated: table.numRows > MAX_ROWS };
}

// ── Code execution: isolated worker, console captured, main thread can kill ─
async function runJs(id, { code }) {
  const src = String(code ?? '');
  if (src.length > MAX_CHARS) throw new Error('code_too_large');
  const logs = [];
  const fakeConsole = Object.fromEntries(['log', 'info', 'warn', 'error'].map((m) => [m,
    (...a) => logs.push(a.map((x) => typeof x === 'string' ? x : JSON.stringify(x)).join(' '))]));
  const AsyncFunction = Object.getPrototypeOf(async () => { }).constructor;
  // Shadow network globals: generated code computes, it does not phone home.
  const blocked = () => { throw new Error('network_blocked_in_sandbox'); };
  const fn = new AsyncFunction('console', 'fetch', 'XMLHttpRequest', 'WebSocket', 'importScripts',
    `"use strict";\n${src}`);
  const result = await fn(fakeConsole, blocked, blocked, blocked, blocked);
  return { result: result === undefined ? null : JSON.parse(JSON.stringify(result)), logs };
}
async function getPyodide(id) {
  if (pyodide) return pyodide;
  await evictExcept('pyodide');
  progress(id, 'loading-pyodide');
  const mod = await import(`${PINNED.pyodide}pyodide.mjs`);
  pyodide = await mod.loadPyodide({ indexURL: PINNED.pyodide });
  return pyodide;
}
async function runPython(id, { code }) {
  const src = String(code ?? '');
  if (src.length > MAX_CHARS) throw new Error('code_too_large');
  const py = await getPyodide(id);
  const logs = [];
  py.setStdout({ batched: (s) => logs.push(s) });
  py.setStderr({ batched: (s) => logs.push(s) });
  const result = await py.runPythonAsync(src);
  let value = null;
  if (result !== undefined && result !== null) {
    try { value = result?.toJs ? result.toJs({ dict_converter: Object.fromEntries }) : result; }
    catch { value = String(result); }
    try { result?.destroy?.(); } catch { }
  }
  return { result: value, logs };
}

function chunkText(id, { text, maxChars = 1200 }) {
  const lines = String(text ?? '').split('\n');
  if (lines.join('').length > MAX_CHARS * 10) throw new Error('text_too_large');
  const sections = []; let buf = [], start = 1, heading = '';
  const flush = (end) => {
    const c = buf.join('\n').trim();
    if (c) sections.push({ heading: heading.slice(0, 80), content: c, lineStart: start, lineEnd: end });
  };
  lines.forEach((line, i) => {
    const isHeading = /^#{1,6}\s+\S/.test(line);
    if ((isHeading && buf.length) || buf.join('\n').length > maxChars) { flush(i); buf = []; start = i + 1; }
    if (isHeading) heading = line.replace(/^#+\s*/, '');
    buf.push(line);
  });
  flush(lines.length);
  return { sections };
}
function cosine(id, { a, b }) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || !a.length)
    throw new Error('vectors_must_match');
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return { similarity: na && nb ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0 };
}

async function getOrama(id) {
  if (orama) return orama;
  await evictExcept('orama');
  progress(id, 'loading-orama');
  orama = await import(PINNED.orama);
  return orama;
}

async function oramaCreate(id, { vaultId, schema }) {
  if (!vaultId || !schema) throw new Error('vault_id_and_schema_required');
  const o = await getOrama(id);
  const vault = await o.create({ schema });
  oramaVaults.set(String(vaultId), vault);
  return { vaultId, ok: true };
}

async function oramaInsert(id, { vaultId, documents }) {
  const vault = oramaVaults.get(String(vaultId));
  if (!vault) throw new Error(`vault_not_found:${vaultId}`);
  if (!Array.isArray(documents) || !documents.length) throw new Error('documents_required');
  if (documents.length > MAX_TEXTS) throw new Error(`too_many_docs:max_${MAX_TEXTS}`);
  const o = await getOrama(id);
  for (const doc of documents) await o.insert(vault, doc);
  return { vaultId, inserted: documents.length, ok: true };
}

async function oramaSearch(id, { vaultId, query, limit = 10 }) {
  const vault = oramaVaults.get(String(vaultId));
  if (!vault) throw new Error(`vault_not_found:${vaultId}`);
  const o = await getOrama(id);
  const results = await o.search(vault, { term: query, limit: Math.min(limit, MAX_TEXTS) });
  return { vaultId, count: results.count, hits: results.hits.map(h => h.document), ok: true };
}

async function oramaDelete(id, { vaultId }) {
  oramaVaults.delete(String(vaultId));
  return { vaultId, ok: true };
}

async function semanticIndexDocument(id, { vaultId, document, chunkSize = 1200 }) {
  const { sections } = chunkText(id, { text: String(document.content || ''), maxChars: chunkSize });
  const vectors = await embed(id, { texts: sections.map(s => s.content) });
  const docs = sections.map((section, i) => ({
    id: `${document.id || Date.now()}-${i}`,
    title: document.title || '',
    source: document.source || 'upload',
    content: section.content,
    heading: section.heading,
    lineStart: section.lineStart,
    lineEnd: section.lineEnd,
    vector: vectors.vectors[i],
    timestamp: Date.now()
  }));
  if (!oramaVaults.has(String(vaultId))) await oramaCreate(id, { vaultId, schema: { id: 'string', title: 'string', source: 'string', content: 'string', heading: 'string', vector: 'vector[384]' } });
  await oramaInsert(id, { vaultId, documents: docs });
  return { vaultId, indexedChunks: docs.length, ok: true };
}

async function getPdfJs(id) {
  if (pdfjs) return pdfjs;
  await evictExcept('pdfjs');
  progress(id, 'loading-pdfjs');
  pdfjs = await import(PINNED.pdfjs);
  pdfjs.GlobalWorkerOptions.workerSrc = PINNED.pdfjs.replace('.min.mjs', '.worker.min.mjs');
  return pdfjs;
}

async function parsePdf(id, { pdfData, maxPages = 50 }) {
  if (!pdfData) throw new Error('pdf_data_required');
  const pdf = await getPdfJs(id);
  const loadingTask = pdf.getDocument({ data: Uint8Array.from(atob(pdfData), c => c.charCodeAt(0)) });
  const doc = await loadingTask.promise;
  const pages = [];
  for (let i = 1; i <= Math.min(doc.numPages, maxPages); i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const text = content.items.map(item => item.str).join(' ');
    pages.push({ page: i, text: text.slice(0, 5000) });
  }
  await doc.destroy();
  return { pageCount: pages.length, pages, ok: true };
}

async function getReadability(id) {
  if (readability) return readability;
  await evictExcept('readability');
  progress(id, 'loading-readability');
  readability = await import(PINNED.readability);
  return readability;
}

async function extractArticle(id, { html, url }) {
  if (!html) throw new Error('html_required');
  const r = await getReadability(id);
  const { parseHTML } = await import(PINNED.linkedom); // DOMParser does not exist in workers
  const { document: doc } = parseHTML(html);
  const reader = new r.Readability(doc);
  const article = reader.parse();
  if (!article) throw new Error('article_extraction_failed');
  return {
    title: article.title,
    byline: article.byline,
    content: article.textContent.slice(0, MAX_CHARS),
    length: article.length,
    ok: true
  };
}

async function getSqlDb(id) {
  if (sqlDb) return sqlDb;
  await evictExcept('sql');
  progress(id, 'loading-sqlite');
  const initSqlJs = await import(PINNED.sql);
  const SQL = await initSqlJs.default({
    locateFile: (f) => `https://cdn.jsdelivr.net/npm/sql.js@1.12.0/dist/${f}` });
  const saved = await idbGet('axelr-db').catch(() => null);
  sqlDb = saved ? new SQL.Database(new Uint8Array(saved)) : new SQL.Database();
  sqlDb.run(`
    CREATE TABLE IF NOT EXISTS chats (id TEXT PRIMARY KEY, ts INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS custom_instructions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL,
      value TEXT NOT NULL,
      ts INTEGER NOT NULL,
      UNIQUE(category, value)
    );
    CREATE TABLE IF NOT EXISTS activity_memory (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_id TEXT NOT NULL,
      task_summary TEXT NOT NULL,
      factual_extract TEXT NOT NULL,
      ts INTEGER NOT NULL,
      ttl_ms INTEGER NOT NULL DEFAULT 2592000000,
      FOREIGN KEY(chat_id) REFERENCES chats(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS file_sections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      file_id TEXT NOT NULL,
      section_id TEXT NOT NULL,
      heading TEXT NOT NULL,
      content TEXT NOT NULL,
      line_start INTEGER NOT NULL,
      line_end INTEGER NOT NULL,
      ts INTEGER NOT NULL,
      UNIQUE(file_id, section_id)
    );
    CREATE TABLE IF NOT EXISTS semantic_cache (
      hash TEXT PRIMARY KEY,
      response TEXT NOT NULL,
      ts INTEGER NOT NULL,
      model_class TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_activity_chat ON activity_memory(chat_id);
    CREATE INDEX IF NOT EXISTS idx_activity_ts ON activity_memory(ts);
    CREATE INDEX IF NOT EXISTS idx_file_file ON file_sections(file_id);
    CREATE INDEX IF NOT EXISTS idx_cache_ts ON semantic_cache(ts);
  `);
  try { // FTS5 if this build has it; LIKE fallback in search either way
    sqlDb.run(`CREATE VIRTUAL TABLE IF NOT EXISTS activity_memory_fts USING fts5(task_summary, factual_extract, content='activity_memory', content_rowid='id')`);
    sqlDb.run(`CREATE VIRTUAL TABLE IF NOT EXISTS file_sections_fts USING fts5(heading, content, content='file_sections', content_rowid='id')`);
  } catch { /* no FTS5 in build */ }
  return sqlDb;
}
// IndexedDB persistence: user memory must survive worker restarts.
function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('axelr-worker', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbGet(key) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const r = db.transaction('kv').objectStore('kv').get(key);
    r.onsuccess = () => resolve(r.result || null); r.onerror = () => reject(r.error);
  });
}
let persistTimer = null;
async function persistDb() {
  if (!sqlDb) return;
  try {
    const db = await idb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(sqlDb.export().buffer, 'axelr-db');
      tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
    });
  } catch { /* persistence is best-effort, never break the op */ }
}
function schedulePersist() { clearTimeout(persistTimer); persistTimer = setTimeout(persistDb, 800); }

async function dbUpsertCustomInstruction(id, { category, value }) {
  const db = await getSqlDb(id);
  const ts = Date.now();
  db.run(`INSERT OR REPLACE INTO custom_instructions (category, value, ts) VALUES (?, ?, ?)`, [category, value, ts]);
  schedulePersist();
  return { ok: true, rowId: db.exec('SELECT last_insert_rowid() as id')[0].values[0][0] };
}

async function dbSearchActivityMemory(id, { query, chatId, limit = 3 }) {
  const db = await getSqlDb(id);
  const lim = Math.min(Math.max(1, limit | 0), 50);
  try {
    const results = db.exec(
      `SELECT a.id, a.task_summary, a.factual_extract, a.ts FROM activity_memory a
       JOIN activity_memory_fts f ON a.id = f.rowid
       WHERE activity_memory_fts MATCH ? AND (? IS NULL OR a.chat_id = ?)
       ORDER BY rank, a.ts DESC LIMIT ?`,
      [String(query || ''), chatId || null, chatId || null, lim]);
    if (results[0]?.values.length)
      return { matches: results[0].values.map(row => ({ id: row[0], summary: row[1], extract: row[2], ts: row[3] })) };
  } catch { /* fall through to LIKE */ }
  const like = `%${String(query || '').replace(/[%_]/g, '')}%`;
  const results = db.exec(
    `SELECT id, task_summary, factual_extract, ts FROM activity_memory
     WHERE (task_summary LIKE ? OR factual_extract LIKE ?) AND (? IS NULL OR chat_id = ?)
     ORDER BY ts DESC LIMIT ?`,
    [like, like, chatId || null, chatId || null, lim]);
  return { matches: results[0]?.values.map(row => ({ id: row[0], summary: row[1], extract: row[2], ts: row[3] })) || [] };
}

async function dbIngestFileSection(id, { fileId, sectionId, heading, content, lineStart, lineEnd }) {
  const db = await getSqlDb(id);
  const ts = Date.now();
  db.run(`
    INSERT OR REPLACE INTO file_sections (file_id, section_id, heading, content, line_start, line_end, ts)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `, [fileId, sectionId, heading, content, lineStart, lineEnd, ts]);
  return { ok: true };
}

async function dbGetFileTOC(id, { fileId }) {
  const db = await getSqlDb(id);
  const results = db.exec(`
    SELECT section_id, heading, line_start, line_end
    FROM file_sections WHERE file_id = ? ORDER BY line_start
  `, [fileId]);
  return { toc: results[0]?.values.map(row => ({ sectionId: row[0], heading: row[1], lineStart: row[2], lineEnd: row[3] })) || [] };
}

async function dbFetchSection(id, { fileId, sectionId }) {
  const db = await getSqlDb(id);
  const results = db.exec(`
    SELECT content FROM file_sections WHERE file_id = ? AND section_id = ? LIMIT 1
  `, [fileId, sectionId]);
  return { content: results[0]?.values[0]?.[0] || '' };
}

async function dbSemanticCacheGet(id, { hash, modelClass }) {
  const db = await getSqlDb(id);
  const results = db.exec(`SELECT response FROM semantic_cache WHERE hash = ? AND model_class = ? LIMIT 1`, [hash, modelClass]);
  return { hit: !!results[0]?.values.length, response: results[0]?.values[0]?.[0] || null };
}

async function dbSemanticCacheSet(id, { hash, response, modelClass }) {
  const db = await getSqlDb(id);
  const ts = Date.now();
  db.run(`INSERT OR REPLACE INTO semantic_cache (hash, response, ts, model_class) VALUES (?, ?, ?, ?)`, [hash, response, ts, modelClass]);
  db.run(`DELETE FROM semantic_cache WHERE ts < ?`, [ts - 86400000 * 7]);
  return { ok: true };
}

async function dbPruneTTL(id) {
  const db = await getSqlDb(id);
  const now = Date.now();
  db.run(`DELETE FROM activity_memory WHERE ts + ttl_ms < ?`, [now]);
  return { pruned: db.exec('SELECT changes() as n')[0].values[0][0] };
}

async function searchFirst(id, { query, vaultId, chatId, limit = 5 }) {
  const oramaResults = vaultId && oramaVaults.has(String(vaultId))
    ? await oramaSearch(id, { vaultId, query, limit }).catch(() => ({ hits: [] })) : { hits: [] };
  const ftsResults = await dbSearchActivityMemory(id, { query, chatId, limit });
  return {
    query,
    oramaHits: oramaResults.hits || [],
    memoryMatches: ftsResults.matches || [],
    totalFound: (oramaResults.hits?.length || 0) + (ftsResults.matches?.length || 0),
    ok: true
  };
}

async function ingestDocument(id, { vaultId, fileId, text, metadata = {} }) {
  const chunks = chunkText(id, { text, maxChars: 1200 });
  const vectors = await embed(id, { texts: chunks.sections.map(s => s.content) });
  const docs = chunks.sections.map((section, i) => ({
    fileId,
    sectionId: `${fileId}_${i}`,
    heading: section.heading,
    content: section.content,
    vector: vectors.vectors[i],
    lineStart: section.lineStart,
    lineEnd: section.lineEnd,
    ts: Date.now(),
    ...metadata
  }));
  if (vaultId) {
    if (!oramaVaults.has(String(vaultId))) await oramaCreate(id, { vaultId, schema: { fileId: 'string', sectionId: 'string', heading: 'string', content: 'string', vector: 'vector[384]' } });
    await oramaInsert(id, { vaultId, documents: docs });
  }
  for (const doc of docs) {
    await dbIngestFileSection(id, {
      fileId, sectionId: doc.sectionId, heading: doc.heading,
      content: doc.content, lineStart: doc.lineStart, lineEnd: doc.lineEnd
    });
  }
  return { fileId, sectionsIngested: docs.length, ok: true };
}

async function dbGetCustomInstructions(id) {
  const db = await getSqlDb(id);
  const r = db.exec('SELECT category, value, ts FROM custom_instructions ORDER BY ts DESC');
  return { instructions: r[0]?.values.map(row => ({ category: row[0], value: row[1], ts: row[2] })) || [] };
}
async function dbDeleteCustomInstruction(id, { category }) {
  const db = await getSqlDb(id);
  db.run('DELETE FROM custom_instructions WHERE category = ?', [category]);
  schedulePersist(); return { ok: true };
}
async function dbAddActivityMemory(id, { chatId, taskSummary, factualExtract }) {
  const db = await getSqlDb(id), ts = Date.now();
  if (chatId) db.run('INSERT OR IGNORE INTO chats (id, ts) VALUES (?, ?)', [String(chatId), ts]);
  db.run('INSERT INTO activity_memory (chat_id, task_summary, factual_extract, ts) VALUES (?, ?, ?, ?)',
    [chatId || null, String(taskSummary || ''), String(factualExtract || ''), ts]);
  schedulePersist(); return { ok: true };
}
async function dbDeleteChat(id, { chatId }) {
  const db = await getSqlDb(id);
  db.run('DELETE FROM activity_memory WHERE chat_id = ?', [String(chatId)]);
  db.run('DELETE FROM chats WHERE id = ?', [String(chatId)]);
  schedulePersist(); return { ok: true };
}
async function dbSearchFileSections(id, { fileId, query, limit = 3 }) {
  const db = await getSqlDb(id);
  const lim = Math.min(Math.max(1, limit | 0), 50);
  const like = `%${String(query || '').replace(/[%_]/g, '')}%`;
  const r = db.exec(
    `SELECT section_id, heading, content FROM file_sections
     WHERE file_id = ? AND (heading LIKE ? OR content LIKE ?) LIMIT ?`,
    [fileId, like, like, lim]);
  return { sections: r[0]?.values.map(row => ({ sectionId: row[0], heading: row[1], content: row[2] })) || [] };
}

const OPS = {
  ping: async () => ({ ok: true, resident }),
  embed,
  'sql.loadCsv': loadCsv,
  'sql.query': query,
  'code.js': runJs,
  'code.python': runPython,
  'text.chunk': chunkText,
  'vector.cosine': cosine,
  'orama.create': oramaCreate,
  'orama.insert': oramaInsert,
  'orama.search': oramaSearch,
  'orama.delete': oramaDelete,
  'semantic.index': semanticIndexDocument,
  'pdf.parse': parsePdf,
  'article.extract': extractArticle,
  'db.upsertCustomInstruction': dbUpsertCustomInstruction,
  'db.searchActivityMemory': dbSearchActivityMemory,
  'db.ingestFileSection': dbIngestFileSection,
  'db.getFileTOC': dbGetFileTOC,
  'db.fetchSection': dbFetchSection,
  'db.semanticCacheGet': dbSemanticCacheGet,
  'db.semanticCacheSet': dbSemanticCacheSet,
  'db.getCustomInstructions': dbGetCustomInstructions,
  'db.deleteCustomInstruction': dbDeleteCustomInstruction,
  'db.addActivityMemory': dbAddActivityMemory,
  'db.deleteChat': dbDeleteChat,
  'db.searchFileSections': dbSearchFileSections,
  'db.pruneTTL': dbPruneTTL,
  'search.first': searchFirst,
  'document.ingest': ingestDocument,
  unload: async () => { await evictExcept('__none__'); resident = null; await persistDb(); return { ok: true }; },
};

self.onmessage = async ({ data }) => {
  const { id, type, payload = {} } = data || {};
  if (!id || !OPS[type]) { if (id) post(id, 'error', { error: `unknown_op:${type}` }); return; }
  try { post(id, 'result', { result: await OPS[type](id, payload) }); }
  catch (e) { post(id, 'error', { error: String(e?.message || e) }); }
};
