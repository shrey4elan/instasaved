/**
 * Express REST API Routes
 * Endpoints for:
 * - Google OAuth & Drive Sync Status
 * - Saved Posts querying, filtering, sorting, pagination
 * - Notes, tags, favourites, collections
 * - Backup manual upload (ZIP/JSON)
 * - Statistics & JSON export
 */

const express = require('express');
const router = express.Router();
const multer = require('multer');
const { db } = require('./db');
const { getGoogleAuthUrl, exchangeCodeForTokens, disconnectGoogleDrive } = require('./googleDrive');
const { performDriveSync, processManualUpload } = require('./syncService');
const { processUserMessage, getOrCreateConversation, getConversationMessages, getGeminiApiKey, getGeminiModel } = require('./aiAgent');
const { hybridSearch } = require('./searchEngine');
const { getSmartCollectionSuggestions, applySmartCollections, renameCollection, mergeCollections } = require('./smartCollections');

// In-memory RAM-only URL cache for shortcode -> CDN redirect (never written to disk)
const cdnUrlCache = new Map();

// Multer in-memory storage for file uploads (max 200MB)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 200 * 1024 * 1024 }
});

// Helper to get active user ID (defaults to 'default-user' for single-tenant local vault)
function getUserId(req) {
  return req.headers['x-user-id'] || 'default-user';
}

// -------------------------------------------------------------
// 1. Google OAuth & Drive Synchronization Routes
// -------------------------------------------------------------

// Get Google OAuth Authorization URL
router.get('/auth/google/url', (req, res) => {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const redirectUri = process.env.GOOGLE_REDIRECT_URI || `${req.protocol}://${req.get('host')}/api/auth/google/callback`;

  if (!clientId || !process.env.GOOGLE_CLIENT_SECRET) {
    return res.status(400).json({
      error: 'Google OAuth not configured',
      needs_config: true
    });
  }

  try {
    const url = getGoogleAuthUrl(clientId, redirectUri, getUserId(req));
    res.json({ url });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Save Google OAuth Credentials directly from UI
router.post('/settings/google-credentials', (req, res) => {
  const { clientId, clientSecret } = req.body;
  if (!clientId || !clientSecret) {
    return res.status(400).json({ error: 'Client ID and Client Secret are required.' });
  }

  const cleanId = clientId.trim();
  const cleanSecret = clientSecret.trim();

  process.env.GOOGLE_CLIENT_ID = cleanId;
  process.env.GOOGLE_CLIENT_SECRET = cleanSecret;

  const fs = require('node:fs');
  const path = require('node:path');
  const envPath = path.join(__dirname, '..', '.env');
  const envContent = `PORT=${process.env.PORT || 3000}\nGOOGLE_CLIENT_ID=${cleanId}\nGOOGLE_CLIENT_SECRET=${cleanSecret}\nGOOGLE_REDIRECT_URI=${process.env.GOOGLE_REDIRECT_URI || 'http://localhost:3000/api/auth/google/callback'}\nSYNC_INTERVAL_MINUTES=60\n`;
  
  try {
    fs.writeFileSync(envPath, envContent, 'utf8');
  } catch (e) {
    console.warn('Could not write to .env:', e.message);
  }

  res.json({ success: true, message: 'Google Cloud credentials saved successfully.' });
});

// OAuth Callback
router.get('/auth/google/callback', async (req, res) => {
  const { code, state, error } = req.query;
  const userId = state || 'default-user';

  if (error) {
    return res.redirect(`/?sync=error&message=${encodeURIComponent(error)}`);
  }

  if (!code) {
    return res.redirect('/?sync=error&message=Missing+authorization+code');
  }

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const redirectUri = process.env.GOOGLE_REDIRECT_URI || `${req.protocol}://${req.get('host')}/api/auth/google/callback`;

  try {
    const tokens = await exchangeCodeForTokens(code, clientId, clientSecret, redirectUri);
    const now = Date.now();

    // Store in database
    const existing = db.prepare(`SELECT user_id FROM google_auth WHERE user_id = ?`).get(userId);
    if (existing) {
      db.prepare(`
        UPDATE google_auth 
        SET access_token = ?, refresh_token = COALESCE(?, refresh_token),
            token_expiry = ?, account_email = ?, sync_status = 'idle',
            error_message = NULL, updated_at = ?
        WHERE user_id = ?
      `).run(tokens.access_token, tokens.refresh_token, tokens.token_expiry, tokens.email, now, userId);
    } else {
      db.prepare(`
        INSERT INTO google_auth (
          user_id, access_token, refresh_token, token_expiry, scope,
          account_email, sync_status, schedule_duration_years,
          schedule_started_at, created_at, updated_at
        ) VALUES (
          ?, ?, ?, ?, ?,
          ?, 'idle', 3,
          ?, ?, ?
        )
      `).run(userId, tokens.access_token, tokens.refresh_token, tokens.token_expiry, tokens.scope, tokens.email, now, now, now);
    }

    // Trigger initial sync in background
    setTimeout(() => {
      performDriveSync(userId, clientId, clientSecret, 'google_drive_auto').catch(console.error);
    }, 1000);

    res.redirect('/?sync=connected');
  } catch (err) {
    console.error('OAuth Callback error:', err);
    res.redirect(`/?sync=error&message=${encodeURIComponent(err.message)}`);
  }
});

// Get Sync & Google Drive Connection Status
router.get('/sync/status', (req, res) => {
  const userId = getUserId(req);
  const authRow = db.prepare(`SELECT * FROM google_auth WHERE user_id = ?`).get(userId);
  const totalCount = db.prepare(`SELECT COUNT(*) as count FROM saved_posts WHERE user_id = ?`).get(userId).count;

  // Recent sync history
  const history = db.prepare(`
    SELECT id, trigger_type, source_file_name, items_found, items_added, items_duplicate,
           years_spanned, status, message, started_at, completed_at
    FROM sync_history 
    WHERE user_id = ? 
    ORDER BY started_at DESC LIMIT 5
  `).all(userId);

  if (!authRow || !authRow.refresh_token) {
    return res.json({
      connected: false,
      total_items: totalCount,
      history
    });
  }

  res.json({
    connected: true,
    account_email: authRow.account_email,
    target_folder_name: authRow.target_folder_name || 'All Accessible Drive',
    sync_status: authRow.sync_status,
    last_sync_timestamp: authRow.last_sync_timestamp,
    error_message: authRow.error_message,
    schedule_duration_years: authRow.schedule_duration_years || 3,
    schedule_started_at: authRow.schedule_started_at,
    total_items: totalCount,
    history
  });
});

// Trigger Manual Sync Now
router.post('/sync/trigger', async (req, res) => {
  const userId = getUserId(req);
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    return res.status(400).json({ error: 'Google credentials not configured in server environment.' });
  }

  try {
    const result = await performDriveSync(userId, clientId, clientSecret, 'manual_sync');
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Disconnect Google Drive
router.post('/sync/disconnect', async (req, res) => {
  const userId = getUserId(req);
  try {
    await disconnectGoogleDrive(userId);
    res.json({ success: true, message: 'Google Drive integration disconnected.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// -------------------------------------------------------------
// 2. Saved Posts Library Routes (Query, Filter, Paginate, Sort)
// -------------------------------------------------------------

router.get('/posts', (req, res) => {
  const userId = getUserId(req);
  let page = parseInt(req.query.page) || 1;
  const limitParam = req.query.limit || '48';
  const isAllLimit = limitParam === 'all';
  const limit = isAllLimit ? 100000 : (parseInt(limitParam) || 48);
  const offset = (page - 1) * limit;

  const sort = req.query.sort || 'newest';
  const year = req.query.year;
  const contentType = req.query.content_type;
  const collection = req.query.collection;
  const favourite = req.query.favourite;
  const search = req.query.search ? req.query.search.trim().toLowerCase() : '';

  let queryConditions = ['user_id = ?'];
  let params = [userId];

  // Year filter
  if (year && year !== 'all') {
    queryConditions.push('year = ?');
    params.push(parseInt(year));
  }

  // Content type filter (reel, photo, video, carousel)
  if (contentType && contentType !== 'all') {
    queryConditions.push('content_type = ?');
    params.push(contentType);
  }

  // Collection filter
  if (collection && collection !== 'all') {
    queryConditions.push('collection_name = ?');
    params.push(collection);
  }

  // Favourite filter
  if (favourite === '1') {
    queryConditions.push('is_favourite = 1');
  }

  // Search filter across title, caption, author, tags, commands, and notes
  if (search) {
    queryConditions.push(`(
      LOWER(caption) LIKE ? OR 
      LOWER(author_username) LIKE ? OR 
      LOWER(collection_name) LIKE ? OR 
      LOWER(tags) LIKE ? OR 
      LOWER(user_notes) LIKE ? OR
      LOWER(github_url) LIKE ? OR
      CAST(year AS TEXT) LIKE ?
    )`);
    const searchPattern = `%${search}%`;
    params.push(searchPattern, searchPattern, searchPattern, searchPattern, searchPattern, searchPattern, searchPattern);
  }

  const whereClause = queryConditions.length > 0 ? `WHERE ${queryConditions.join(' AND ')}` : '';

  // Sorting
  let orderBy = 'ORDER BY saved_timestamp DESC';
  if (sort === 'oldest') {
    orderBy = 'ORDER BY saved_timestamp ASC';
  } else if (sort === 'title_asc') {
    orderBy = 'ORDER BY caption ASC';
  } else if (sort === 'title_desc') {
    orderBy = 'ORDER BY caption DESC';
  }

  // Count total matching
  const countRow = db.prepare(`SELECT COUNT(*) as total FROM saved_posts ${whereClause}`).get(...params);
  const total = countRow ? countRow.total : 0;
  const totalPages = Math.max(1, Math.ceil(total / limit));

  // Query records
  const selectQuery = `
    SELECT id, post_id, shortcode, original_url, content_type, author_username,
           caption, saved_timestamp, saved_date, year, collection_name, is_favourite,
           user_notes, tags, github_url, commands, is_unavailable
    FROM saved_posts
    ${whereClause}
    ${orderBy}
    LIMIT ? OFFSET ?
  `;

  const rows = db.prepare(selectQuery).all(...params, limit, offset);

  // Parse tags JSON string to array
  const items = rows.map(r => ({
    ...r,
    tags: r.tags ? JSON.parse(r.tags) : []
  }));

  res.json({
    items,
    total,
    page,
    totalPages,
    limit: isAllLimit ? 'all' : limit
  });
});

// Update post (favourite, notes, collection, tags)
router.put('/posts/:id', (req, res) => {
  const userId = getUserId(req);
  const { id } = req.params;
  const { is_favourite, user_notes, collection_name, tags, is_unavailable, github_url, commands } = req.body;

  const existing = db.prepare(`SELECT id FROM saved_posts WHERE id = ? AND user_id = ?`).get(id, userId);
  if (!existing) {
    return res.status(404).json({ error: 'Post not found.' });
  }

  const updates = [];
  const params = [];

  if (is_favourite !== undefined) {
    updates.push('is_favourite = ?');
    params.push(is_favourite ? 1 : 0);
  }
  if (user_notes !== undefined) {
    updates.push('user_notes = ?');
    params.push(user_notes);
  }
  if (collection_name !== undefined) {
    updates.push('collection_name = ?');
    params.push(collection_name);
  }
  if (tags !== undefined) {
    updates.push('tags = ?');
    params.push(JSON.stringify(Array.isArray(tags) ? tags : []));
  }
  if (is_unavailable !== undefined) {
    updates.push('is_unavailable = ?');
    params.push(is_unavailable ? 1 : 0);
  }
  if (github_url !== undefined) {
    updates.push('github_url = ?');
    params.push(github_url);
  }
  if (commands !== undefined) {
    updates.push('commands = ?');
    params.push(commands);
  }

  updates.push('updated_at = ?');
  params.push(Date.now());

  params.push(id, userId);

  db.prepare(`
    UPDATE saved_posts 
    SET ${updates.join(', ')}
    WHERE id = ? AND user_id = ?
  `).run(...params);

  res.json({ success: true, message: 'Post updated successfully.' });
});

// Delete a post
router.delete('/posts/:id', (req, res) => {
  const userId = getUserId(req);
  const { id } = req.params;

  db.prepare(`DELETE FROM saved_posts WHERE id = ? AND user_id = ?`).run(id, userId);
  res.json({ success: true, message: 'Post deleted from library.' });
});

// -------------------------------------------------------------
// 3. Collections & Statistics Routes
// -------------------------------------------------------------

router.get('/stats', (req, res) => {
  const userId = getUserId(req);

  const total = db.prepare(`SELECT COUNT(*) as count FROM saved_posts WHERE user_id = ?`).get(userId).count;
  const reels = db.prepare(`SELECT COUNT(*) as count FROM saved_posts WHERE user_id = ? AND content_type = 'reel'`).get(userId).count;
  const photos = db.prepare(`SELECT COUNT(*) as count FROM saved_posts WHERE user_id = ? AND content_type IN ('photo', 'post')`).get(userId).count;
  const favourites = db.prepare(`SELECT COUNT(*) as count FROM saved_posts WHERE user_id = ? AND is_favourite = 1`).get(userId).count;

  // Years breakdown
  const yearRows = db.prepare(`
    SELECT year, COUNT(*) as count 
    FROM saved_posts 
    WHERE user_id = ? 
    GROUP BY year 
    ORDER BY year DESC
  `).all(userId);

  // Collections breakdown
  const collectionRows = db.prepare(`
    SELECT collection_name as name, COUNT(*) as count 
    FROM saved_posts 
    WHERE user_id = ? 
    GROUP BY collection_name 
    ORDER BY count DESC
  `).all(userId);

  res.json({
    total,
    reels,
    photos,
    favourites,
    years: yearRows,
    collections: collectionRows
  });
});

// -------------------------------------------------------------
// 4. Fallback Manual Upload (ZIP or JSON)
// -------------------------------------------------------------

router.post('/import/upload', upload.single('archive'), async (req, res) => {
  const userId = getUserId(req);
  if (!req.file) {
    return res.status(400).json({ error: 'Please select a ZIP or JSON archive file.' });
  }

  try {
    const result = await processManualUpload(userId, req.file.buffer, req.file.originalname);
    res.json(result);
  } catch (err) {
    console.error('Manual upload error:', err);
    res.status(500).json({ error: err.message });
  }
});

// -------------------------------------------------------------
// 5. Export Library JSON
// -------------------------------------------------------------

router.get('/export/json', (req, res) => {
  const userId = getUserId(req);
  const rows = db.prepare(`SELECT * FROM saved_posts WHERE user_id = ? ORDER BY saved_timestamp DESC`).all(userId);
  const data = rows.map(r => ({
    ...r,
    tags: r.tags ? JSON.parse(r.tags) : []
  }));

  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename=instasaved_archive_${new Date().toISOString().slice(0,10)}.json`);
  res.send(JSON.stringify(data, null, 2));
});

// -------------------------------------------------------------
// 6. Zero-Disk In-Memory Streaming Thumbnail Proxy
// -------------------------------------------------------------
// Streams Instagram CDN media directly to the browser through memory.
// Strictly NO files or images are EVER written or saved to disk.
// The browser caches the image locally in its own browser cache.

const { Readable } = require('node:stream');

router.get('/thumbnail/:shortcode', async (req, res) => {
  const { shortcode } = req.params;
  if (!shortcode || !/^[\w-]+$/.test(shortcode)) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(400).send('Invalid shortcode');
  }

  try {
    const urlsToTry = [
      `https://www.instagram.com/p/${encodeURIComponent(shortcode)}/media/?size=m`,
      `https://www.instagram.com/reel/${encodeURIComponent(shortcode)}/media/?size=m`
    ];

    let response = null;
    for (const url of urlsToTry) {
      try {
        const resp = await fetch(url, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
            'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8'
          },
          redirect: 'follow',
          signal: AbortSignal.timeout(8000)
        });
        if (resp.ok) {
          response = resp;
          break;
        }
      } catch (e) {}
    }

    if (!response || !response.ok) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(404).send('Thumbnail unavailable');
    }

    // Set image headers for browser-only caching (zero disk storage on server)
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400'); // Cache in browser for 24 hours

    // Pipe in-memory stream directly to Express response
    Readable.fromWeb(response.body).pipe(res);
  } catch (err) {
    if (!res.headersSent) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(404).send('Thumbnail unavailable');
    }
  }
});

// -------------------------------------------------------------
// 7. Conversational AI Agent & Hybrid Search Routes
// -------------------------------------------------------------

// Instant Natural Language Hybrid Search
router.get('/ai/search', (req, res) => {
  const userId = getUserId(req);
  const q = req.query.q;
  if (!q || !q.trim()) {
    return res.status(400).json({ error: 'Query parameter q is required.' });
  }

  const limit = parseInt(req.query.limit) || 12;
  const contentType = req.query.content_type || null;

  try {
    const results = hybridSearch(q.trim(), { userId, limit, contentType });
    res.json(results);
  } catch (err) {
    console.error('Hybrid search error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Conversational Chat (RAG)
router.post('/ai/chat', async (req, res) => {
  const userId = getUserId(req);
  const { message, conversationId } = req.body;

  if (!message || !message.trim()) {
    return res.status(400).json({ error: 'Message text is required.' });
  }

  try {
    const result = await processUserMessage(message.trim(), conversationId, userId);
    res.json(result);
  } catch (err) {
    console.error('AI chat error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Get Conversations List
router.get('/ai/conversations', (req, res) => {
  const userId = getUserId(req);
  const convs = db.prepare(`
    SELECT id, title, created_at, updated_at 
    FROM ai_conversations 
    WHERE user_id = ? 
    ORDER BY updated_at DESC
  `).all(userId);
  res.json({ conversations: convs });
});

// Get Messages for a specific conversation
router.get('/ai/conversations/:id', (req, res) => {
  const userId = getUserId(req);
  const { id } = req.params;

  const conv = db.prepare(`SELECT * FROM ai_conversations WHERE id = ? AND user_id = ?`).get(id, userId);
  if (!conv) {
    return res.status(404).json({ error: 'Conversation not found.' });
  }

  const messages = getConversationMessages(id);
  res.json({ conversation: conv, messages });
});

// Clear / Delete Conversation
router.delete('/ai/conversations/:id', (req, res) => {
  const userId = getUserId(req);
  const { id } = req.params;
  db.prepare(`DELETE FROM ai_conversations WHERE id = ? AND user_id = ?`).run(id, userId);
  res.json({ success: true, message: 'Conversation deleted.' });
});

// Get AI Settings Status (safe check, never exposes raw API key)
router.get('/ai/settings', (req, res) => {
  const key = getGeminiApiKey();
  const model = getGeminiModel();
  res.json({
    hasApiKey: !!key,
    keyPreview: key ? `••••••••••••${key.slice(-4)}` : null,
    model: model || 'gemini-2.5-flash',
    availableModels: ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-1.5-flash']
  });
});

// Save AI Settings (API key & Model) securely on backend
router.post('/ai/settings', (req, res) => {
  const { geminiApiKey, geminiModel } = req.body;
  const now = Date.now();

  db.exec('BEGIN TRANSACTION;');
  try {
    if (geminiApiKey !== undefined) {
      db.prepare(`
        INSERT OR REPLACE INTO ai_settings (key, value, updated_at)
        VALUES ('gemini_api_key', ?, ?)
      `).run(geminiApiKey.trim(), now);
    }

    if (geminiModel) {
      db.prepare(`
        INSERT OR REPLACE INTO ai_settings (key, value, updated_at)
        VALUES ('gemini_model', ?, ?)
      `).run(geminiModel.trim(), now);
    }

    db.exec('COMMIT;');
    res.json({ success: true, message: 'AI configuration saved safely on backend.' });
  } catch (err) {
    db.exec('ROLLBACK;');
    res.status(500).json({ error: err.message });
  }
});

// -------------------------------------------------------------
// 8. AI Smart Collections & Collection Management Routes
// -------------------------------------------------------------

// Get Auto-Suggested Collections
router.get('/ai/collections/suggestions', (req, res) => {
  const userId = getUserId(req);
  try {
    const data = getSmartCollectionSuggestions(userId);
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Apply Smart Collections in Bulk
router.post('/ai/collections/apply', (req, res) => {
  const userId = getUserId(req);
  const { categories } = req.body; // optional array of category names
  try {
    const result = applySmartCollections(userId, categories);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Rename Collection
router.post('/collections/rename', (req, res) => {
  const userId = getUserId(req);
  const { oldName, newName } = req.body;
  try {
    const result = renameCollection(userId, oldName, newName);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Merge Collections
router.post('/collections/merge', (req, res) => {
  const userId = getUserId(req);
  const { sourceCollections, targetCollection } = req.body;
  try {
    const result = mergeCollections(userId, sourceCollections, targetCollection);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

module.exports = router;
