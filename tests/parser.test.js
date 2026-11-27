/**
 * Automated Unit Test Suite for Instagram Export Parser & Deduplication
 */

const assert = require('node:assert');
const AdmZip = require('adm-zip');
const { parseInstagramExport, normalizeInstagramUrl, parseJsonData, parseHtmlFallback } = require('../server/parser');
const { db, initDatabase } = require('../server/db');
const { ingestPostsToDatabase } = require('../server/syncService');

// Initialize database
initDatabase();

console.log('--- Running Instagram Export Parser Test Suite ---');

// Test 1: URL Normalization
console.log('Test 1: URL Normalization & Shortcode Extraction');
{
  const r1 = normalizeInstagramUrl('https://www.instagram.com/reel/C3_sample1/?igsh=MWQ1&utm_source=ig_web');
  assert.strictEqual(r1.shortcode, 'C3_sample1');
  assert.strictEqual(r1.content_type, 'reel');
  assert.strictEqual(r1.original_url, 'https://www.instagram.com/reel/C3_sample1/');

  const r2 = normalizeInstagramUrl('https://www.instagram.com/p/DF99xyz123/');
  assert.strictEqual(r2.shortcode, 'DF99xyz123');
  assert.strictEqual(r2.content_type, 'photo');

  const r3 = normalizeInstagramUrl('https://www.instagram.com/tv/CGoldVideo/');
  assert.strictEqual(r3.shortcode, 'CGoldVideo');
  assert.strictEqual(r3.content_type, 'reel');

  console.log('  ✓ URL normalization passed');
}

// Test 2: Schema 1 (Standard Modern Meta saved_saved_media JSON)
console.log('Test 2: Schema 1 (saved_saved_media format)');
{
  const schema1Data = {
    saved_saved_media: [
      {
        title: 'tiangolo',
        string_list_data: [
          {
            href: 'https://www.instagram.com/reel/C9_fastapi/',
            timestamp: 1698765432
          }
        ]
      },
      {
        title: '@shadcn Check out this UI library',
        string_list_data: [
          {
            href: 'https://www.instagram.com/p/C8_shadcn/',
            timestamp: 1712345678
          }
        ]
      }
    ]
  };

  const parsed = parseJsonData(schema1Data, 'saved_posts.json');
  assert.strictEqual(parsed.length, 2);
  assert.strictEqual(parsed[0].shortcode, 'C9_fastapi');
  assert.strictEqual(parsed[0].content_type, 'reel');
  assert.strictEqual(parsed[0].author_username, 'tiangolo');
  assert.strictEqual(parsed[1].shortcode, 'C8_shadcn');
  assert.strictEqual(parsed[1].content_type, 'photo');
  assert.strictEqual(parsed[1].author_username, 'shadcn');
  console.log('  ✓ Schema 1 (saved_saved_media) passed');
}

// Test 3: Schema 2 (Saved Collections with named categories)
console.log('Test 3: Schema 2 (saved_collections format)');
{
  const schema2Data = {
    saved_collections: [
      {
        title: 'Developer Tools',
        media: [
          {
            title: 'jesseduffield',
            string_list_data: [
              {
                href: 'https://www.instagram.com/reel/C1_lazygit/',
                timestamp: 1672531199
              }
            ]
          }
        ]
      },
      {
        title: 'Architecture & Design',
        media: [
          {
            title: 'minimal_spaces',
            string_list_data: [
              {
                href: 'https://www.instagram.com/p/C2_arch/',
                timestamp: 1682531199
              }
            ]
          }
        ]
      }
    ]
  };

  const parsed = parseJsonData(schema2Data, 'saved_collections.json');
  assert.strictEqual(parsed.length, 2);
  assert.strictEqual(parsed[0].collection_name, 'Developer Tools');
  assert.strictEqual(parsed[1].collection_name, 'Architecture & Design');
  console.log('  ✓ Schema 2 (saved_collections) passed');
}

// Test 4: ZIP Archive Extraction with nested directories
console.log('Test 4: Nested ZIP Archive Extraction');
{
  const zip = new AdmZip();
  const sampleJson = JSON.stringify({
    saved_saved_media: [
      {
        title: 'ollama_ai',
        string_list_data: [{ href: 'https://www.instagram.com/reel/C_ollama_zip/', timestamp: 1700000000 }]
      }
    ]
  });

  zip.addFile('your_instagram_activity/saved/saved_posts.json', Buffer.from(sampleJson, 'utf8'));
  const zipBuffer = zip.toBuffer();

  const parsedFromZip = parseInstagramExport(zipBuffer, 'instagram-export.zip');
  assert.strictEqual(parsedFromZip.length, 1);
  assert.strictEqual(parsedFromZip[0].shortcode, 'C_ollama_zip');
  assert.strictEqual(parsedFromZip[0].author_username, 'ollama_ai');
  console.log('  ✓ Nested ZIP extraction passed');
}

// Test 5: Incremental Merge & Duplicate Prevention
console.log('Test 5: Transactional Ingestion & Deduplication');
{
  const testUserId = 'test-dedupe-user';
  // Ensure user exists
  db.prepare(`INSERT OR IGNORE INTO users (id, username, email, created_at) VALUES (?, ?, ?, ?)`).run(testUserId, 'testuser', 'test@test.com', Date.now());

  const initialBatch = [
    {
      shortcode: 'POST_ABC',
      original_url: 'https://www.instagram.com/p/POST_ABC/',
      content_type: 'photo',
      author_username: 'artist_one',
      caption: 'Initial caption',
      saved_timestamp: 1680000000000,
      saved_date: '2023-03-28',
      year: 2023,
      collection_name: 'Saved',
      tags: ['art']
    }
  ];

  const stat1 = ingestPostsToDatabase(testUserId, initialBatch, 'batch1.json');
  assert.strictEqual(stat1.added, 1);
  assert.strictEqual(stat1.duplicate, 0);

  // Add custom note and favourite
  db.prepare(`UPDATE saved_posts SET user_notes = 'My important note', is_favourite = 1 WHERE user_id = ? AND shortcode = 'POST_ABC'`).run(testUserId);

  // Re-importing identical or updated batch should NOT overwrite custom notes or favourites
  const stat2 = ingestPostsToDatabase(testUserId, initialBatch, 'batch2.json');
  assert.strictEqual(stat2.added, 0);
  assert.strictEqual(stat2.duplicate, 1);

  const post = db.prepare(`SELECT user_notes, is_favourite FROM saved_posts WHERE user_id = ? AND shortcode = 'POST_ABC'`).get(testUserId);
  assert.strictEqual(post.user_notes, 'My important note');
  assert.strictEqual(post.is_favourite, 1);
  console.log('  ✓ Incremental merge and note preservation passed');

  // Clean up test user
  db.prepare(`DELETE FROM users WHERE id = ?`).run(testUserId);
}

console.log('\nAll Unit Tests Passed Successfully! ✓\n');
