/**
 * Synchronization Service
 * Manages:
 * - Google Drive automatic and manual synchronization pipelines
 * - Direct manual file upload ingestion
 * - Transactional database insertion with incremental duplicate prevention
 * - Preservation of user notes, tags, and collections
 * - Scheduled background polling worker
 */

const { db } = require('./db');
const { parseInstagramExport } = require('./parser');
const { getValidAccessToken, searchInstagramExports, downloadDriveFile } = require('./googleDrive');

/**
 * Ingests a parsed array of posts into the database using a fast transaction
 * @param {string} userId - Target user ID
 * @param {Array<Object>} items - Parsed post items
 * @param {string} sourceFileName - Originating file name
 * @returns {Object} { found, added, duplicate, years }
 */
function ingestPostsToDatabase(userId, items, sourceFileName = '') {
  if (!items || items.length === 0) {
    return { found: 0, added: 0, duplicate: 0, years: '-' };
  }

  let addedCount = 0;
  let dupeCount = 0;
  const yearsSet = new Set();

  const insertPostStmt = db.prepare(`
    INSERT INTO saved_posts (
      id, user_id, post_id, shortcode, original_url, content_type,
      author_username, caption, saved_timestamp, saved_date, year,
      collection_name, is_favourite, user_notes, tags, is_unavailable,
      source_file, created_at, updated_at
    ) VALUES (
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, 0, '', ?, 0,
      ?, ?, ?
    )
  `);

  const updatePostMetaStmt = db.prepare(`
    UPDATE saved_posts 
    SET author_username = COALESCE(NULLIF(author_username, ''), ?),
        caption = COALESCE(NULLIF(caption, ''), ?),
        collection_name = CASE WHEN collection_name = 'Saved' THEN ? ELSE collection_name END,
        updated_at = ?
    WHERE user_id = ? AND shortcode = ?
  `);

  const checkExistingStmt = db.prepare(`
    SELECT id, collection_name, is_favourite, user_notes FROM saved_posts 
    WHERE user_id = ? AND shortcode = ?
  `);

  const ensureCollectionStmt = db.prepare(`
    INSERT OR IGNORE INTO collections (id, user_id, name, is_system, created_at)
    VALUES (?, ?, ?, 0, ?)
  `);

  const now = Date.now();

  // Execute inside SQLite transaction
  db.exec('BEGIN TRANSACTION;');
  try {
    for (const item of items) {
      if (!item.shortcode) continue;

      yearsSet.add(item.year);
      const existing = checkExistingStmt.get(userId, item.shortcode);

      // Ensure collection exists
      const colName = item.collection_name || 'Saved';
      const colId = 'col-' + Math.abs(hashCode(userId + ':' + colName));
      ensureCollectionStmt.run(colId, userId, colName, now);

      if (existing) {
        dupeCount++;
        // Merge without overwriting user custom notes or collections
        updatePostMetaStmt.run(
          item.author_username || '',
          item.caption || '',
          colName,
          now,
          userId,
          item.shortcode
        );
      } else {
        addedCount++;
        const id = 'post-' + item.shortcode + '-' + Math.abs(hashCode(userId));
        const tagsJson = JSON.stringify(item.tags || []);

        insertPostStmt.run(
          id,
          userId,
          item.shortcode,
          item.shortcode,
          item.original_url,
          item.content_type || 'post',
          item.author_username || '',
          item.caption || '',
          item.saved_timestamp || now,
          item.saved_date || new Date().toISOString().split('T')[0],
          item.year || new Date().getFullYear(),
          colName,
          tagsJson,
          sourceFileName || 'export',
          now,
          now
        );
      }
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const sortedYears = Array.from(yearsSet).sort((a, b) => a - b);
  const yearsSpanned = sortedYears.length > 0 
    ? `${sortedYears[0]} - ${sortedYears[sortedYears.length - 1]}` 
    : '-';

  return {
    found: items.length,
    added: addedCount,
    duplicate: dupeCount,
    years: yearsSpanned
  };
}

/**
 * Performs a full synchronization with Google Drive
 */
async function performDriveSync(userId, clientId, clientSecret, triggerType = 'manual_sync') {
  const syncId = 'sync-' + Date.now();
  const startTime = Date.now();

  // Record initial sync entry
  db.prepare(`
    INSERT INTO sync_history (id, user_id, trigger_type, status, message, started_at)
    VALUES (?, ?, ?, 'running', 'Searching Google Drive for Instagram exports...', ?)
  `).run(syncId, userId, triggerType, startTime);

  db.prepare(`
    UPDATE google_auth 
    SET sync_status = 'syncing', error_message = NULL, updated_at = ?
    WHERE user_id = ?
  `).run(startTime, userId);

  try {
    const accessToken = await getValidAccessToken(userId, clientId, clientSecret);
    const authRow = db.prepare(`SELECT target_folder_id FROM google_auth WHERE user_id = ?`).get(userId);
    const folderId = authRow ? authRow.target_folder_id : null;

    const files = await searchInstagramExports(accessToken, folderId);

    if (files.length === 0) {
      const msg = 'No new Instagram export archives found in Google Drive.';
      db.prepare(`
        UPDATE sync_history 
        SET status = 'success', message = ?, completed_at = ?
        WHERE id = ?
      `).run(msg, Date.now(), syncId);

      db.prepare(`
        UPDATE google_auth 
        SET sync_status = 'success', last_sync_timestamp = ?, updated_at = ?
        WHERE user_id = ?
      `).run(Date.now(), Date.now(), userId);

      return { success: true, message: msg, filesProcessed: 0, itemsAdded: 0 };
    }

    // Process files in order of creation
    let totalAdded = 0;
    let totalFound = 0;
    let totalDupes = 0;
    let processedFileNames = [];
    let lastFileId = null;

    for (const file of files) {
      // Safety check: Skip any Google Docs/Sheets/Folders
      if (file.mimeType && file.mimeType.includes('application/vnd.google-apps')) {
        continue;
      }

      try {
        // Download file stream/buffer
        const fileBuffer = await downloadDriveFile(accessToken, file.id);
        
        // Parse file
        const parsedItems = parseInstagramExport(fileBuffer, file.name);
        
        // Ingest to database
        const stats = ingestPostsToDatabase(userId, parsedItems, file.name);
        totalFound += stats.found;
        totalAdded += stats.added;
        totalDupes += stats.duplicate;
        processedFileNames.push(file.name);
        lastFileId = file.id;
      } catch (fileErr) {
        console.warn(`[Sync] Skipped unreadable or non-binary file ${file.name} (${file.id}):`, fileErr.message);
      }
    }

    const successMsg = processedFileNames.length > 0
      ? `Successfully synced ${processedFileNames.length} file(s). Added ${totalAdded} new item(s), ${totalDupes} duplicate(s) verified.`
      : 'Google Drive connected. Waiting for Instagram export delivery (no new ZIP/JSON exports found).';

    db.prepare(`
      UPDATE sync_history 
      SET status = 'success', 
          source_file_name = ?,
          source_file_id = ?,
          items_found = ?,
          items_added = ?,
          items_duplicate = ?,
          message = ?,
          completed_at = ?
      WHERE id = ?
    `).run(
      processedFileNames.join(', ') || 'none',
      lastFileId || '',
      totalFound,
      totalAdded,
      totalDupes,
      successMsg,
      Date.now(),
      syncId
    );

    db.prepare(`
      UPDATE google_auth 
      SET sync_status = 'success', 
          last_sync_timestamp = ?,
          last_file_id = ?,
          error_message = NULL,
          updated_at = ?
      WHERE user_id = ?
    `).run(Date.now(), lastFileId, Date.now(), userId);

    return {
      success: true,
      message: successMsg,
      filesProcessed: files.length,
      itemsFound: totalFound,
      itemsAdded: totalAdded,
      itemsDuplicate: totalDupes
    };

  } catch (err) {
    const errorMsg = 'Sync error: ' + err.message;
    console.error(`[SyncService Error] User ${userId}:`, err);

    db.prepare(`
      UPDATE sync_history 
      SET status = 'failed', message = ?, completed_at = ?
      WHERE id = ?
    `).run(errorMsg, Date.now(), syncId);

    db.prepare(`
      UPDATE google_auth 
      SET sync_status = 'error', error_message = ?, updated_at = ?
      WHERE user_id = ?
    `).run(errorMsg, Date.now(), userId);

    throw err;
  }
}

/**
 * Ingests a manual file upload (ZIP or JSON) directly
 */
async function processManualUpload(userId, fileBuffer, fileName) {
  const syncId = 'upload-' + Date.now();
  const startTime = Date.now();

  db.prepare(`
    INSERT INTO sync_history (id, user_id, trigger_type, source_file_name, status, message, started_at)
    VALUES (?, ?, 'manual_upload', ?, 'running', 'Parsing manual archive upload...', ?)
  `).run(syncId, userId, fileName, startTime);

  try {
    const parsedItems = parseInstagramExport(fileBuffer, fileName);
    const stats = ingestPostsToDatabase(userId, parsedItems, fileName);

    const msg = `Import complete: ${stats.added} new saved items added, ${stats.duplicate} existing items verified. Spanning ${stats.years}.`;

    db.prepare(`
      UPDATE sync_history 
      SET status = 'success',
          items_found = ?,
          items_added = ?,
          items_duplicate = ?,
          years_spanned = ?,
          message = ?,
          completed_at = ?
      WHERE id = ?
    `).run(stats.found, stats.added, stats.duplicate, stats.years, msg, Date.now(), syncId);

    return {
      success: true,
      message: msg,
      ...stats
    };
  } catch (err) {
    db.prepare(`
      UPDATE sync_history 
      SET status = 'failed', message = ?, completed_at = ?
      WHERE id = ?
    `).run(err.message, Date.now(), syncId);
    throw err;
  }
}

/**
 * Background sync worker scheduler
 */
let backgroundWorkerTimer = null;

function startBackgroundSyncWorker(clientId, clientSecret, intervalMinutes = 60) {
  if (backgroundWorkerTimer) clearInterval(backgroundWorkerTimer);

  console.log(`[SyncService] Background sync worker scheduled every ${intervalMinutes} minutes.`);

  backgroundWorkerTimer = setInterval(async () => {
    try {
      const activeConnections = db.prepare(`
        SELECT user_id FROM google_auth 
        WHERE refresh_token IS NOT NULL AND sync_status != 'expired'
      `).all();

      for (const row of activeConnections) {
        try {
          await performDriveSync(row.user_id, clientId, clientSecret, 'google_drive_auto');
        } catch (err) {
          console.warn(`[SyncService] Auto-sync failed for user ${row.user_id}:`, err.message);
        }
      }
    } catch (err) {
      console.error('[SyncService] Worker iteration error:', err);
    }
  }, intervalMinutes * 60 * 1000);
}

function hashCode(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash) + str.charCodeAt(i);
    hash |= 0;
  }
  return hash;
}

module.exports = {
  ingestPostsToDatabase,
  performDriveSync,
  processManualUpload,
  startBackgroundSyncWorker
};
