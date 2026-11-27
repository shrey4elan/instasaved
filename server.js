/**
 * InstaSaved Platform Server
 * Modern, automated Instagram saved-content archive with Google Drive integration
 */

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('node:path');
const { initDatabase } = require('./server/db');
const routes = require('./server/routes');
const { startBackgroundSyncWorker } = require('./server/syncService');

const app = express();
const PORT = process.env.PORT || 3000;

// Initialize SQLite database
initDatabase();

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Mount REST API
app.use('/api', routes);

// Serve Sand Editorial Frontend (no cache for local hot-reloads)
app.use(express.static(path.join(__dirname, 'public'), { maxAge: 0, etag: false }));

// SPA Fallback: Send index.html for non-API GET routes
app.use((req, res, next) => {
  if (req.method === 'GET' && !req.path.startsWith('/api')) {
    return res.sendFile(path.join(__dirname, 'public', 'index.html'));
  }
  next();
});

// Start Background Synchronization Worker if Google OAuth is configured
const clientId = process.env.GOOGLE_CLIENT_ID;
const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
const syncInterval = parseInt(process.env.SYNC_INTERVAL_MINUTES) || 60;

if (clientId && clientSecret) {
  startBackgroundSyncWorker(clientId, clientSecret, syncInterval);
} else {
  console.log('[Notice] Google OAuth credentials not yet configured in .env. Manual import & library features active.');
}

const server = app.listen(PORT, () => {
  console.log(`\n======================================================`);
  console.log(`  InstaSaved Platform — Sand Editorial Archive`);
  console.log(`  Live local server: http://localhost:${PORT}`);
  console.log(`======================================================\n`);
});

module.exports = { app, server };
