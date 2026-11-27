/**
 * Scale & Performance Benchmarking Generator
 * Creates realistic multi-year saved Instagram post archives (1,000, 10,000, 50,000 posts)
 * and benchmarks SQLite ingestion, indexing, and query latencies.
 */

const { db, initDatabase } = require('../server/db');
const { ingestPostsToDatabase } = require('../server/syncService');

initDatabase();

const CREATORS = [
  'tiangolo', 'shadcn', 'leerob', 'fireship_dev', 'alex_xu', 
  'design_digest', 'kinfolk_studio', 'arch_daily', 'minimal_spaces',
  'python_hub', 'rust_lang', 'docker_tips', 'tailwind_labs',
  'monocle_travel', 'slow_living_journal', 'cereal_mag'
];

const COLLECTIONS = [
  'Saved', 'Coding Projects', 'Developer Tools', 'Architecture & Interiors', 
  'Design Systems', 'AI & Machine Learning', 'Typography', 'Visual Essays'
];

const TOPICS = [
  'FastAPI microservices architecture with PostgreSQL and Celery worker queues',
  'Building accessible, keyboard-navigable dialogs with Radix UI and Tailwind CSS',
  'Terminal-based visual git interface for staging, stashing, and conflict resolution',
  'Offline LLMs running locally with llama.cpp and quantized GGUF weights',
  'Brutalist and warm minimalism architectural photography in Kyoto and Copenhagen',
  'CSS container queries and subgrid patterns for responsive editorial layouts',
  'Rust memory safety and concurrency benchmarks compared with Go and C++',
  'Docker Compose orchestration for multi-container development environments',
  'Mid-century modern Scandinavian furniture curation and natural oak joinery',
  'High-throughput Redis caching strategies and write-through cache patterns'
];

const TAGS_POOL = ['python', 'react', 'git', 'design', 'architecture', 'docker', 'ai', 'minimalism', 'rust', 'cli'];

/**
 * Generates an array of synthetic historical posts spanning 2018 to 2026
 * @param {number} count - Total items to generate
 * @returns {Array<Object>}
 */
function generateSyntheticPosts(count = 1000) {
  const items = [];
  const startMs = new Date('2018-01-01').getTime();
  const endMs = new Date('2026-11-27').getTime();
  const timeSpan = endMs - startMs;

  for (let i = 0; i < count; i++) {
    const shortcode = `SC_${Math.random().toString(36).substring(2, 8)}_${i}`;
    const author = CREATORS[i % CREATORS.length];
    const collection = COLLECTIONS[i % COLLECTIONS.length];
    const topic = TOPICS[i % TOPICS.length];
    const isReel = i % 2 === 0;

    // Distribute timestamps realistically across 8 years
    const timestamp = Math.floor(startMs + (Math.random() * timeSpan));
    const d = new Date(timestamp);
    const dateStr = d.toISOString().split('T')[0];
    const year = d.getFullYear();

    const selectedTags = [
      TAGS_POOL[i % TAGS_POOL.length],
      TAGS_POOL[(i + 3) % TAGS_POOL.length]
    ];

    items.push({
      shortcode: shortcode,
      original_url: `https://www.instagram.com/${isReel ? 'reel' : 'p'}/${shortcode}/`,
      content_type: isReel ? 'reel' : 'photo',
      author_username: author,
      caption: `@${author}: ${topic}`,
      saved_timestamp: timestamp,
      saved_date: dateStr,
      year: year,
      collection_name: collection,
      tags: selectedTags,
      source_file: 'synthetic_generator'
    });
  }

  return items;
}

/**
 * Benchmarks ingestion and query speeds
 */
async function runScaleBenchmark(targetCount = 1000) {
  const testUserId = 'scale-benchmark-user';
  console.log(`\n======================================================`);
  console.log(`  Scale Benchmark: Testing with ${targetCount.toLocaleString()} items`);
  console.log(`======================================================`);

  // Ensure test user exists
  db.prepare(`INSERT OR IGNORE INTO users (id, username, email, created_at) VALUES (?, ?, ?, ?)`).run(testUserId, 'benchmark_user', 'bench@archive.test', Date.now());

  console.log(`[1] Generating ${targetCount.toLocaleString()} synthetic posts spanning 2018-2026...`);
  const t0Gen = performance.now();
  const posts = generateSyntheticPosts(targetCount);
  console.log(`  ✓ Generated in ${(performance.now() - t0Gen).toFixed(1)}ms`);

  console.log(`[2] Ingesting into SQLite using transaction and deduplication index...`);
  const t0Ingest = performance.now();
  const stats = ingestPostsToDatabase(testUserId, posts, 'benchmark_run');
  const ingestTimeMs = performance.now() - t0Ingest;
  console.log(`  ✓ Ingested ${stats.added.toLocaleString()} records in ${ingestTimeMs.toFixed(1)}ms`);
  console.log(`  ✓ Ingestion throughput: ${Math.round(targetCount / (ingestTimeMs / 1000)).toLocaleString()} posts/sec`);

  console.log(`[3] Benchmarking Query Latencies...`);
  
  // Test A: Paginated Newest First Query
  const t0QueryA = performance.now();
  const page1 = db.prepare(`
    SELECT * FROM saved_posts 
    WHERE user_id = ? 
    ORDER BY saved_timestamp DESC 
    LIMIT 48
  `).all(testUserId);
  const latencyQueryA = performance.now() - t0QueryA;
  console.log(`  ✓ Newest-first paginated fetch (48 items): ${latencyQueryA.toFixed(2)}ms (Count: ${page1.length})`);

  // Test B: Year-based Filter Query
  const t0QueryB = performance.now();
  const year2023 = db.prepare(`
    SELECT COUNT(*) as count FROM saved_posts 
    WHERE user_id = ? AND year = 2023
  `).get(testUserId);
  const latencyQueryB = performance.now() - t0QueryB;
  console.log(`  ✓ Year filter query (2023 count: ${year2023.count}): ${latencyQueryB.toFixed(2)}ms`);

  // Test C: Text Search Query
  const t0QueryC = performance.now();
  const searchResults = db.prepare(`
    SELECT * FROM saved_posts 
    WHERE user_id = ? AND (LOWER(caption) LIKE '%python%' OR LOWER(author_username) LIKE '%python%')
    LIMIT 48
  `).all(testUserId);
  const latencyQueryC = performance.now() - t0QueryC;
  console.log(`  ✓ Substring search query: ${latencyQueryC.toFixed(2)}ms (Found: ${searchResults.length})`);

  // Clean up benchmark user
  db.prepare(`DELETE FROM users WHERE id = ?`).run(testUserId);
  console.log(`[4] Cleanup complete.\n`);
}

// Allow CLI execution: node testGenerator.js [count]
if (require.main === module) {
  const count = parseInt(process.argv[2]) || 1200;
  runScaleBenchmark(count).catch(console.error);
}

module.exports = {
  generateSyntheticPosts,
  runScaleBenchmark
};
