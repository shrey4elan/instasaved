/**
 * Database Module (node:sqlite)
 * Provides persistent SQLite storage, migrations, and indexing for:
 * - Users & Google OAuth credentials
 * - Saved posts (reels, photos, videos, carousels)
 * - Collections & Tags
 * - Sync jobs & history
 */

const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');

// Ensure data directory exists
const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'instasaved.db');
const db = new DatabaseSync(DB_PATH);

// Enable WAL mode and foreign keys for high performance and integrity
db.exec(`PRAGMA journal_mode = WAL;`);
db.exec(`PRAGMA foreign_keys = ON;`);
db.exec(`PRAGMA synchronous = NORMAL;`);
db.exec(`PRAGMA cache_size = -64000;`); // 64MB RAM cache for instant query lookups
db.exec(`PRAGMA mmap_size = 268435456;`); // 256MB memory map for zero disk I/O latency
db.exec(`PRAGMA temp_store = MEMORY;`);

// Initialize Database Tables
function initDatabase() {
  db.exec(`
    -- 1. Users Table
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      email TEXT,
      created_at INTEGER NOT NULL
    );

    -- 2. Google OAuth Credentials & Sync Settings
    CREATE TABLE IF NOT EXISTS google_auth (
      user_id TEXT PRIMARY KEY,
      access_token TEXT,
      refresh_token TEXT,
      token_expiry INTEGER,
      scope TEXT,
      account_email TEXT,
      target_folder_id TEXT,
      target_folder_name TEXT,
      last_sync_timestamp INTEGER,
      last_file_id TEXT,
      sync_status TEXT DEFAULT 'idle', -- 'idle', 'syncing', 'success', 'error', 'expired'
      error_message TEXT,
      schedule_duration_years INTEGER DEFAULT 3,
      schedule_started_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    -- 3. Saved Content (Reels, Photos, Videos, Carousels)
    CREATE TABLE IF NOT EXISTS saved_posts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      post_id TEXT,
      shortcode TEXT NOT NULL,
      original_url TEXT NOT NULL,
      content_type TEXT NOT NULL, -- 'reel', 'photo', 'video', 'carousel', 'unknown'
      author_username TEXT,
      caption TEXT,
      saved_timestamp INTEGER NOT NULL,
      saved_date TEXT NOT NULL, -- 'YYYY-MM-DD'
      year INTEGER NOT NULL,
      collection_name TEXT DEFAULT 'Saved',
      is_favourite INTEGER DEFAULT 0,
      user_notes TEXT,
      tags TEXT, -- JSON array string
      github_url TEXT,
      commands TEXT,
      is_unavailable INTEGER DEFAULT 0,
      raw_metadata TEXT,
      source_file TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    -- 4. Collections
    CREATE TABLE IF NOT EXISTS collections (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      is_system INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      UNIQUE(user_id, name)
    );

    -- 5. Synchronization History Log
    CREATE TABLE IF NOT EXISTS sync_history (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      trigger_type TEXT NOT NULL, -- 'google_drive_auto', 'manual_sync', 'manual_upload'
      source_file_name TEXT,
      source_file_id TEXT,
      items_found INTEGER DEFAULT 0,
      items_added INTEGER DEFAULT 0,
      items_duplicate INTEGER DEFAULT 0,
      years_spanned TEXT,
      status TEXT NOT NULL, -- 'success', 'failed', 'running'
      message TEXT,
      started_at INTEGER NOT NULL,
      completed_at INTEGER,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    -- Performance Indexes for 50,000+ items scale
    CREATE INDEX IF NOT EXISTS idx_posts_user_time ON saved_posts(user_id, saved_timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_posts_user_year ON saved_posts(user_id, year);
    CREATE INDEX IF NOT EXISTS idx_posts_user_type ON saved_posts(user_id, content_type);
    CREATE INDEX IF NOT EXISTS idx_posts_user_collection ON saved_posts(user_id, collection_name);
    CREATE INDEX IF NOT EXISTS idx_posts_user_favourite ON saved_posts(user_id, is_favourite);
    CREATE INDEX IF NOT EXISTS idx_posts_shortcode ON saved_posts(user_id, shortcode);
    CREATE INDEX IF NOT EXISTS idx_sync_user_time ON sync_history(user_id, started_at DESC);

    -- 6. Full-Text Search (FTS5) Table for instant BM25 matching
    CREATE VIRTUAL TABLE IF NOT EXISTS saved_posts_fts USING fts5(
      id UNINDEXED,
      caption,
      author_username,
      tags,
      collection_name,
      user_notes,
      tokenize='unicode61 remove_diacritics 2'
    );

    -- 7. Post Embeddings Table (Vector Semantic Search Cache)
    CREATE TABLE IF NOT EXISTS post_embeddings (
      post_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      vector_data TEXT NOT NULL, -- JSON array of floats
      dim INTEGER NOT NULL,
      model TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (post_id) REFERENCES saved_posts(id) ON DELETE CASCADE
    );

    -- 8. Conversational AI Agent Sessions
    CREATE TABLE IF NOT EXISTS ai_conversations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    -- 9. Conversational AI Messages (RAG Audit & Context Log)
    CREATE TABLE IF NOT EXISTS ai_messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      role TEXT NOT NULL, -- 'user', 'assistant'
      content TEXT NOT NULL,
      matched_post_ids TEXT, -- JSON array of string post IDs
      match_reasons TEXT, -- JSON map: { [postId]: "Reason for match..." }
      created_at INTEGER NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES ai_conversations(id) ON DELETE CASCADE
    );

    -- 10. AI Settings (Gemini API Key, Active Model, Search Weights)
    CREATE TABLE IF NOT EXISTS ai_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    -- 11. Triggers to keep FTS5 in sync with saved_posts
    CREATE TRIGGER IF NOT EXISTS trg_saved_posts_ai AFTER INSERT ON saved_posts BEGIN
      INSERT INTO saved_posts_fts(id, caption, author_username, tags, collection_name, user_notes)
      VALUES (new.id, COALESCE(new.caption, ''), COALESCE(new.author_username, ''), COALESCE(new.tags, ''), COALESCE(new.collection_name, ''), COALESCE(new.user_notes, ''));
    END;

    CREATE TRIGGER IF NOT EXISTS trg_saved_posts_ad AFTER DELETE ON saved_posts BEGIN
      DELETE FROM saved_posts_fts WHERE id = old.id;
    END;

    CREATE TRIGGER IF NOT EXISTS trg_saved_posts_au AFTER UPDATE ON saved_posts BEGIN
      DELETE FROM saved_posts_fts WHERE id = old.id;
      INSERT INTO saved_posts_fts(id, caption, author_username, tags, collection_name, user_notes)
      VALUES (new.id, COALESCE(new.caption, ''), COALESCE(new.author_username, ''), COALESCE(new.tags, ''), COALESCE(new.collection_name, ''), COALESCE(new.user_notes, ''));
    END;
  `);

  // Synchronize FTS5 Index if empty
  try {
    const ftsCount = db.prepare('SELECT count(*) as count FROM saved_posts_fts').get().count;
    const postCount = db.prepare('SELECT count(*) as count FROM saved_posts').get().count;
    if (ftsCount < postCount) {
      db.exec(`
        DELETE FROM saved_posts_fts;
        INSERT INTO saved_posts_fts (id, caption, author_username, tags, collection_name, user_notes)
        SELECT id, COALESCE(caption, ''), COALESCE(author_username, ''), COALESCE(tags, ''), COALESCE(collection_name, ''), COALESCE(user_notes, '')
        FROM saved_posts;
      `);
    }
  } catch (e) {
    console.warn('[DB] FTS5 sync check error:', e.message);
  }

  // Ensure default demo user exists
  const existingUser = db.prepare(`SELECT id FROM users WHERE id = 'default-user'`).get();
  if (!existingUser) {
    db.prepare(`
      INSERT INTO users (id, username, email, created_at)
      VALUES ('default-user', 'local_user', 'user@local.archive', ?)
    `).run(Date.now());
  }

  // Ensure default "Saved" collection exists
  const defaultCollection = db.prepare(`SELECT id FROM collections WHERE user_id = 'default-user' AND name = 'Saved'`).get();
  if (!defaultCollection) {
    db.prepare(`
      INSERT INTO collections (id, user_id, name, is_system, created_at)
      VALUES ('col-default', 'default-user', 'Saved', 1, ?)
    `).run(Date.now());
  }
}

// Export database operations
module.exports = {
  db,
  initDatabase,
  DB_PATH
};
