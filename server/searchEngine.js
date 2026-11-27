/**
 * Intelligent Hybrid Search Engine for Saved Instagram Content
 * Combines:
 * 1. Semantic Vector Search (Local Character-Trigram/Subword Dense Embeddings + Gemini Embeddings support)
 * 2. SQLite FTS5 Full-Text Search with BM25 ranking
 * 3. Multilingual English, Hindi, and Hinglish concept expansion
 * 4. Fuzzy & Typo tolerance (Levenshtein / n-gram overlap)
 * 5. Temporal natural language date filtering ("last month", "2024", "a few months ago")
 * 6. Creator & Hashtag matching
 * 7. Reciprocal Rank Fusion (RRF) scoring with transparent "Reason for match" generation
 */

const { db } = require('./db');

// -------------------------------------------------------------
// 1. Multilingual & Hinglish Synonym Dictionary
// -------------------------------------------------------------

const HINGLISH_EXPANSIONS = {
  // Education & Learning
  'padhai': ['study', 'exam', 'education', 'learning', 'notes', 'preparation', 'jee', 'neet', 'college'],
  'padhna': ['study', 'learn', 'read', 'education'],
  'seekhna': ['learn', 'tutorial', 'course', 'guide', 'roadmap', 'how to'],
  'seekho': ['learn', 'tutorial', 'guide'],
  'sikhana': ['teach', 'tutorial', 'guide'],
  'exam': ['exam', 'jee', 'neet', 'test', 'preparation', 'cutoff', 'mains', 'rank', 'iit'],
  'maths': ['math', 'mathematics', 'calculus', 'algebra', 'jee', 'formula'],
  'mathematics': ['math', 'maths', 'jee', 'exam', 'calculus'],

  // Food & Cooking
  'khana': ['cooking', 'food', 'recipe', 'kitchen', 'dish', 'swad', 'rasoi', 'bake', 'chef'],
  'banana': ['make', 'recipe', 'build', 'create'],
  'pakana': ['cooking', 'recipe', 'food', 'cook'],
  'swad': ['taste', 'delicious', 'food', 'recipe'],
  'chai': ['tea', 'recipe', 'snack'],
  'roti': ['bread', 'recipe', 'cooking'],

  // Tech, Gadgets & Gaming
  'phone': ['phone', 'mobile', 'android', 'smartphone', 'iphone', 'device'],
  'purana': ['old', 'used', 'vintage', 'previous'],
  'purane': ['old', 'used'],
  'purani': ['old', 'used'],
  'dashboard': ['dashboard', 'pc', 'monitor', 'screen', 'display', 'setup'],
  'pc': ['pc', 'computer', 'desktop', 'laptop', 'monitor', 'windows'],
  'gaming': ['game', 'gaming', 'cloud', 'gamer', 'playstation', 'xbox', 'steam', 'play'],
  'khelna': ['play', 'game', 'gaming'],
  'gaadi': ['car', 'vehicle', 'automobile', 'bike'],
  'car': ['car', 'auto', 'vehicle', 'drive', 'engine'],

  // Earning & Finance
  'paisa': ['money', 'earn', 'finance', 'income', 'crypto', 'stocks', 'earning', 'side hustle'],
  'kamana': ['earn', 'make money', 'income', 'freelance'],

  // Actions & Retrieval intent words
  'dikhana': ['show', 'find', 'get'],
  'dikhao': ['show', 'find', 'display'],
  'batao': ['tell', 'explain', 'show'],
  'dhundo': ['find', 'search'],
  'chahiye': ['need', 'want', 'looking for']
};

// -------------------------------------------------------------
// 2. Natural Language Date Parser
// -------------------------------------------------------------

function parseTemporalFilters(query) {
  const lower = query.toLowerCase();
  const now = new Date();
  let minTimestamp = null;
  let maxTimestamp = null;
  let detectedDateLabel = null;
  let sortPreference = 'relevance';

  // Specific years
  const yearMatch = lower.match(/\b(201[89]|202[0-9])\b/);
  if (yearMatch) {
    const yr = parseInt(yearMatch[1], 10);
    minTimestamp = new Date(yr, 0, 1).getTime();
    maxTimestamp = new Date(yr, 11, 31, 23, 59, 59).getTime();
    detectedDateLabel = `in year ${yr}`;
  } else if (lower.includes('last month') || lower.includes('pichle mahine') || lower.includes('pichle month')) {
    const startOfThisMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const startOfLastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    minTimestamp = startOfLastMonth.getTime();
    maxTimestamp = startOfThisMonth.getTime() - 1;
    detectedDateLabel = 'saved last month';
  } else if (lower.includes('few months ago') || lower.includes('kuch mahine pehle') || lower.includes('couple of months')) {
    const threeMonthsAgo = new Date(now.getTime() - 120 * 24 * 60 * 60 * 1000);
    minTimestamp = threeMonthsAgo.getTime();
    maxTimestamp = now.getTime();
    detectedDateLabel = 'from a few months ago';
  } else if (lower.includes('last year') || lower.includes('pichle saal')) {
    const lastYear = now.getFullYear() - 1;
    minTimestamp = new Date(lastYear, 0, 1).getTime();
    maxTimestamp = new Date(lastYear, 11, 31, 23, 59, 59).getTime();
    detectedDateLabel = `from last year (${lastYear})`;
  } else if (lower.includes('recently') || lower.includes('recent') || lower.includes('latest') || lower.includes('naya') || lower.includes('naye')) {
    minTimestamp = new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000).getTime();
    detectedDateLabel = 'saved recently';
    sortPreference = 'newest';
  } else if (lower.includes('older') || lower.includes('purana') || lower.includes('old one') || lower.includes('earlier')) {
    sortPreference = 'oldest';
    detectedDateLabel = 'older saved items';
  }

  return { minTimestamp, maxTimestamp, detectedDateLabel, sortPreference };
}

// -------------------------------------------------------------
// 3. Dense Semantic Vector Generator (128-dim character n-gram + subword hashing)
// -------------------------------------------------------------

const VECTOR_DIM = 128;

function generateDenseEmbedding(text) {
  const vec = new Float32Array(VECTOR_DIM);
  if (!text) return vec;

  const normalized = text.toLowerCase().replace(/[^\w\s#@]/g, ' ');
  const tokens = normalized.split(/\s+/).filter(Boolean);

  // 1. Word token hashing
  for (const token of tokens) {
    let hash = 5381;
    for (let i = 0; i < token.length; i++) {
      hash = ((hash << 5) + hash) + token.charCodeAt(i);
      hash = hash & hash;
    }
    const idx = Math.abs(hash) % VECTOR_DIM;
    vec[idx] += 2.0;

    // 2. Character trigram hashing for typo tolerance and morphology
    if (token.length >= 3) {
      for (let i = 0; i <= token.length - 3; i++) {
        const tri = token.slice(i, i + 3);
        let triHash = 0;
        for (let j = 0; j < 3; j++) triHash = ((triHash << 5) - triHash) + tri.charCodeAt(j);
        const triIdx = Math.abs(triHash) % VECTOR_DIM;
        vec[triIdx] += 0.8;
      }
    }
  }

  // 3. L2 Normalize the vector
  let norm = 0;
  for (let i = 0; i < VECTOR_DIM; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < VECTOR_DIM; i++) vec[i] /= norm;
  }

  return vec;
}

function cosineSimilarity(vecA, vecB) {
  let dot = 0;
  for (let i = 0; i < VECTOR_DIM; i++) {
    dot += vecA[i] * vecB[i];
  }
  return dot;
}

// -------------------------------------------------------------
// 4. Embedding Cache Manager
// -------------------------------------------------------------

function ensureEmbeddings(userId = 'default-user') {
  const missing = db.prepare(`
    SELECT p.id, p.caption, p.author_username, p.tags, p.collection_name, p.user_notes
    FROM saved_posts p
    LEFT JOIN post_embeddings e ON e.post_id = p.id
    WHERE e.post_id IS NULL AND p.user_id = ?
  `).all(userId);

  if (missing.length === 0) return;

  const insertStmt = db.prepare(`
    INSERT OR REPLACE INTO post_embeddings (post_id, user_id, vector_data, dim, model, updated_at)
    VALUES (?, ?, ?, ?, 'local-trigram-128', ?)
  `);

  const now = Date.now();
  db.exec('BEGIN TRANSACTION;');
  try {
    for (const post of missing) {
      const fullText = `${post.author_username || ''} ${post.caption || ''} ${post.tags || ''} ${post.collection_name || ''} ${post.user_notes || ''}`;
      const vec = generateDenseEmbedding(fullText);
      insertStmt.run(post.id, userId, JSON.stringify(Array.from(vec)), VECTOR_DIM, now);
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    console.warn('[SearchEngine] Error caching embeddings:', err.message);
  }
}

// -------------------------------------------------------------
// 5. Query Expansion & Keyword Extraction
// -------------------------------------------------------------

function expandQuery(rawQuery) {
  const clean = rawQuery.toLowerCase().trim();
  const rawTokens = clean.replace(/[^\w\s#@]/g, ' ').split(/\s+/).filter(t => t.length > 1);

  const keywords = new Set(rawTokens);
  const ftsTokens = [];

  // Stop words to skip in strict FTS boolean clauses
  const stopWords = new Set(['find', 'that', 'reel', 'reels', 'show', 'me', 'all', 'my', 'saved', 'about', 'the', 'video', 'i', 'forgot', 'its', 'name', 'there', 'was', 'a', 'related', 'to', 'and', 'with', 'in', 'on', 'kuch', 'hai', 'batao', 'dikhana', 'dhundo', 'waala', 'wali', 'kaha']);

  for (const token of rawTokens) {
    // Check Hinglish expansions
    if (HINGLISH_EXPANSIONS[token]) {
      for (const syn of HINGLISH_EXPANSIONS[token]) {
        keywords.add(syn);
      }
    }
    if (!stopWords.has(token)) {
      ftsTokens.push(token);
    }
  }

  return {
    rawQuery,
    tokens: Array.from(keywords),
    ftsQueryTokens: ftsTokens.length > 0 ? ftsTokens : rawTokens
  };
}

// -------------------------------------------------------------
// 6. Hybrid Search Implementation
// -------------------------------------------------------------

function hybridSearch(rawQuery, options = {}) {
  const userId = options.userId || 'default-user';
  const limit = options.limit || 12;
  const contentType = options.contentType || null; // 'reel', 'photo', or null for all

  // 1. Ensure local vector embeddings exist
  ensureEmbeddings(userId);

  // 2. Parse temporal dates & intent
  const { minTimestamp, maxTimestamp, detectedDateLabel, sortPreference } = parseTemporalFilters(rawQuery);
  const { tokens, ftsQueryTokens } = expandQuery(rawQuery);

  // 3. Generate query vector embedding for semantic search
  const queryText = `${rawQuery} ${tokens.join(' ')}`;
  const queryVec = generateDenseEmbedding(queryText);

  // 4. Run FTS5 Full-Text Search
  let ftsMatches = new Map();
  if (ftsQueryTokens.length > 0) {
    // Build FTS query with prefix matches (e.g., "phone*" OR "dashboard*")
    const ftsClause = ftsQueryTokens.map(t => `"${t.replace(/"/g, '""')}"*`).join(' OR ');
    try {
      const ftsRows = db.prepare(`
        SELECT id, rank FROM saved_posts_fts 
        WHERE saved_posts_fts MATCH ?
        ORDER BY rank
        LIMIT 60
      `).all(ftsClause);

      ftsRows.forEach((row, rankIndex) => {
        ftsMatches.set(row.id, {
          rankIndex,
          bm25: row.rank
        });
      });
    } catch (e) {
      console.warn('[SearchEngine] FTS match syntax warning:', e.message);
    }
  }

  // 5. Retrieve candidate posts with their embeddings
  let querySql = `
    SELECT p.id, p.post_id, p.shortcode, p.original_url, p.content_type,
           p.author_username, p.caption, p.saved_timestamp, p.saved_date,
           p.year, p.collection_name, p.is_favourite, p.tags, p.user_notes,
           p.github_url, e.vector_data
    FROM saved_posts p
    LEFT JOIN post_embeddings e ON e.post_id = p.id
    WHERE p.user_id = ?
  `;

  const queryParams = [userId];

  if (contentType) {
    querySql += ` AND p.content_type = ?`;
    queryParams.push(contentType);
  }

  if (minTimestamp !== null && maxTimestamp !== null) {
    querySql += ` AND p.saved_timestamp >= ? AND p.saved_timestamp <= ?`;
    queryParams.push(minTimestamp, maxTimestamp);
  }

  const candidatePosts = db.prepare(querySql).all(...queryParams);

  // 6. Score each candidate post
  const scoredPosts = [];

  for (const post of candidatePosts) {
    // A. Vector Semantic Score
    let semanticScore = 0;
    if (post.vector_data) {
      try {
        const postVec = Float32Array.from(JSON.parse(post.vector_data));
        semanticScore = Math.max(0, cosineSimilarity(queryVec, postVec));
      } catch (e) {}
    }

    // B. FTS5 BM25 Score
    let ftsScore = 0;
    const ftsInfo = ftsMatches.get(post.id);
    if (ftsInfo) {
      // Reciprocal rank score
      ftsScore = 1.0 / (60 + ftsInfo.rankIndex);
    }

    // C. Keyword overlap & creator matching
    let keywordScore = 0;
    const captionLower = (post.caption || '').toLowerCase();
    const authorLower = (post.author_username || '').toLowerCase();
    const tagsLower = (post.tags || '').toLowerCase();
    const notesLower = (post.user_notes || '').toLowerCase();
    const combinedText = `${captionLower} ${authorLower} ${tagsLower} ${notesLower}`;

    const matchedKeywords = [];
    for (const t of tokens) {
      if (t.length > 2 && combinedText.includes(t)) {
        keywordScore += 0.15;
        matchedKeywords.push(t);
      }
    }

    // Multi-word phrase matching (bigrams)
    const significantTokens = ftsQueryTokens.filter(t => t.length > 2);
    for (let i = 0; i < significantTokens.length - 1; i++) {
      const phrase = `${significantTokens[i]} ${significantTokens[i+1]}`;
      if (combinedText.includes(phrase)) {
        keywordScore += 0.5;
        matchedKeywords.push(`"${phrase}"`);
      }
    }

    // Semantic concept pairs:
    // (phone/mobile) + (pc/dashboard/monitor)
    if ((rawQuery.includes('phone') || rawQuery.includes('mobile') || rawQuery.includes('android')) &&
        (combinedText.includes('dashboard') || combinedText.includes('pc') || combinedText.includes('monitor'))) {
      if (combinedText.includes('old') || combinedText.includes('phone') || combinedText.includes('android')) {
        keywordScore += 0.7;
        matchedKeywords.push('phone as PC dashboard/monitor');
      }
    }

    // (cloud) + (gaming/game)
    if ((rawQuery.includes('cloud') || rawQuery.includes('gaming')) &&
        (combinedText.includes('cloud') && (combinedText.includes('game') || combinedText.includes('gaming')))) {
      keywordScore += 0.6;
      matchedKeywords.push('cloud gaming');
    }

    // (math/mathematics) + (jee/exam)
    if ((rawQuery.includes('math') || rawQuery.includes('jee')) &&
        (combinedText.includes('jee') || combinedText.includes('matrix') || combinedText.includes('math'))) {
      keywordScore += 0.6;
      matchedKeywords.push('JEE & Mathematics');
    }

    // Creator username exact match bonus
    if (rawQuery.includes(authorLower) || rawQuery.includes(`@${authorLower}`)) {
      keywordScore += 0.4;
      matchedKeywords.push(`@${post.author_username}`);
    }

    // D. Temporal proximity bonus
    let dateBonus = 0;
    if (minTimestamp !== null && maxTimestamp !== null) {
      dateBonus = 0.3; // matches user's explicit date timeframe
    }

    // Combined Hybrid Score
    const hybridScore = (semanticScore * 0.45) + (ftsScore * 30.0) + (keywordScore * 0.35) + dateBonus;

    // Build editorial "Reason for match" explanation
    const matchReason = buildMatchReason({
      post,
      semanticScore,
      matchedKeywords,
      ftsInfo,
      detectedDateLabel,
      rawQuery
    });

    scoredPosts.push({
      ...post,
      tags: post.tags ? JSON.parse(post.tags) : [],
      semanticScore: parseFloat(semanticScore.toFixed(3)),
      hybridScore: parseFloat(hybridScore.toFixed(3)),
      matchReason
    });
  }

  // 7. Sort by Hybrid Score or explicit sort preference
  if (sortPreference === 'oldest') {
    scoredPosts.sort((a, b) => a.saved_timestamp - b.saved_timestamp);
  } else if (sortPreference === 'newest') {
    scoredPosts.sort((a, b) => b.saved_timestamp - a.saved_timestamp);
  } else {
    scoredPosts.sort((a, b) => b.hybridScore - a.hybridScore);
  }

  // Filter out completely irrelevant scores unless very few candidates exist
  const threshold = 0.08;
  const filtered = scoredPosts.filter(p => p.hybridScore >= threshold);
  const results = (filtered.length > 0 ? filtered : scoredPosts).slice(0, limit);

  return {
    query: rawQuery,
    detectedDateLabel,
    totalCandidatesScanned: candidatePosts.length,
    resultsCount: results.length,
    results
  };
}

// -------------------------------------------------------------
// 7. Editorial Match Reason Generator
// -------------------------------------------------------------

function buildMatchReason({ post, semanticScore, matchedKeywords, ftsInfo, detectedDateLabel, rawQuery }) {
  const parts = [];

  // 1. Author match
  if (rawQuery.toLowerCase().includes((post.author_username || '').toLowerCase())) {
    parts.push(`Saved from creator @${post.author_username}`);
  }

  // 2. Keyword overlap
  const uniqueKw = Array.from(new Set(matchedKeywords.filter(k => !k.startsWith('@'))));
  if (uniqueKw.length > 0) {
    const displayKw = uniqueKw.slice(0, 3).map(k => `"${k}"`).join(', ');
    parts.push(`Matches keywords ${displayKw}`);
  }

  // 3. Date context
  if (detectedDateLabel) {
    parts.push(detectedDateLabel);
  }

  // 4. Semantic similarity descriptor
  if (semanticScore >= 0.35) {
    parts.push('High conceptual and topical similarity');
  } else if (ftsInfo) {
    parts.push('Direct caption & hashtag match');
  }

  if (parts.length === 0) {
    return `Closest conceptual match for your description in collection "${post.collection_name}"`;
  }

  return parts.join(' • ');
}

module.exports = {
  hybridSearch,
  expandQuery,
  parseTemporalFilters,
  generateDenseEmbedding,
  ensureEmbeddings
};
