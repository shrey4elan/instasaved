const { db } = require('../server/db');

try {
  db.exec(`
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
  console.log('FTS5 triggers created successfully!');
} catch (e) {
  console.error('Trigger error:', e.message);
}
