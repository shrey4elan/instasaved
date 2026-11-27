/**
 * AI-Powered Smart Collections Module
 * Analyzes imported captions, hashtags, and author contexts to:
 * - Automatically discover topical clusters (Technology, Programming, Education, Gaming, Cooking, etc.)
 * - Provide collection suggestions with post counts and representative examples
 * - Apply bulk smart categorization with a single click
 * - Allow renaming, merging, and deleting collections
 */

const { db } = require('./db');

const SMART_CATEGORY_DEFINITIONS = [
  {
    name: 'Technology & AI',
    icon: 'cpu',
    description: 'Artificial intelligence, gadgets, hardware hacks, and tech news',
    rules: ['ai', 'artificial intelligence', 'chatgpt', 'claude', 'gemini', 'llm', 'tech', 'gadget', 'robot', 'automation', 'agent', 'dashboard', 'hardware', 'android', 'apple', 'smartphone', 'mobile', 'gpu', 'nvidia']
  },
  {
    name: 'Programming & Dev',
    icon: 'code-2',
    description: 'Coding tutorials, GitHub repositories, tools, web development, and frameworks',
    rules: ['python', 'javascript', 'typescript', 'react', 'nextjs', 'coding', 'programmer', 'programming', 'developer', 'github', 'git', 'docker', 'api', 'backend', 'frontend', 'css', 'html', 'vscode', 'web dev', 'software', 'sql', 'linux']
  },
  {
    name: 'Education & Academics',
    icon: 'graduation-cap',
    description: 'JEE preparation, mathematics, physics, study tips, notes, and exams',
    rules: ['jee', 'neet', 'exam', 'math', 'maths', 'mathematics', 'calculus', 'physics', 'chemistry', 'study', 'padhai', 'notes', 'college', 'iit', 'cutoff', 'rank', 'student', 'lecture', 'revision']
  },
  {
    name: 'Gaming & Cloud',
    icon: 'gamepad-2',
    description: 'Cloud gaming, PC/console titles, game recommendations, and esports',
    rules: ['gaming', 'game', 'gamer', 'cloud gaming', 'xbox', 'playstation', 'ps5', 'steam', 'counter-strike', 'cs2', 'gta', 'jiogames', 'geforce', 'emulator', 'fps', 'gameplay']
  },
  {
    name: 'Cooking & Recipes',
    icon: 'utensils',
    description: 'Delicious recipes, cooking methods, kitchen hacks, and street food',
    rules: ['cooking', 'recipe', 'food', 'kitchen', 'khana', 'swad', 'bake', 'chef', 'pizza', 'kurkure', 'paneer', 'roti', 'snack', 'masala', 'dessert', 'delicious', 'streetfood']
  },
  {
    name: 'Productivity & Tools',
    icon: 'check-circle-2',
    description: 'Productivity workflows, useful websites, utility apps, and browser tools',
    rules: ['productivity', 'tool', 'website', 'utility', 'extension', 'workflow', 'notion', 'organize', 'shortcut', 'free tool', 'freelance', 'efficiency']
  },
  {
    name: 'Design & Visuals',
    icon: 'palette',
    description: 'UI/UX design, visual animations, creative setups, and photography',
    rules: ['design', 'ui', 'ux', 'figma', 'animation', 'scrolling', 'aesthetic', 'wallpaper', 'art', 'graphic', 'typography', 'creative']
  },
  {
    name: 'Finance & Career',
    icon: 'trending-up',
    description: 'Side hustles, career roadmaps, freelance earnings, and internships',
    rules: ['money', 'earn', 'paisa', 'kamana', 'finance', 'salary', 'internship', 'job', 'interview', 'career', 'freelance', 'business', 'remote work', 'crypto']
  },
  {
    name: 'Entertainment & Media',
    icon: 'film',
    description: 'Movie recommendations, anime, comedy clips, storytelling, and culture',
    rules: ['movie', 'series', 'anime', 'thorfinn', 'film', 'cinema', 'story', 'comedy', 'humor', 'clip', 'song', 'music', 'viral']
  }
];

// -------------------------------------------------------------
// 1. Suggest Smart Collections
// -------------------------------------------------------------

function getSmartCollectionSuggestions(userId = 'default-user') {
  const posts = db.prepare(`
    SELECT id, shortcode, author_username, caption, tags, collection_name 
    FROM saved_posts 
    WHERE user_id = ?
  `).all(userId);

  const suggestions = SMART_CATEGORY_DEFINITIONS.map(cat => ({
    name: cat.name,
    icon: cat.icon,
    description: cat.description,
    postCount: 0,
    matchingPostIds: [],
    samplePosts: []
  }));

  // Track posts that already belong to a non-Saved custom collection
  let unassignedCount = 0;

  for (const post of posts) {
    const text = `${post.caption || ''} ${post.tags || ''} ${post.author_username || ''}`.toLowerCase();
    let bestMatchCategory = null;
    let highestRuleHits = 0;

    for (let i = 0; i < SMART_CATEGORY_DEFINITIONS.length; i++) {
      const def = SMART_CATEGORY_DEFINITIONS[i];
      let hits = 0;

      for (const rule of def.rules) {
        if (text.includes(rule)) {
          hits += rule.includes(' ') ? 3 : 1; // multi-word bonus
        }
      }

      if (hits > highestRuleHits) {
        highestRuleHits = hits;
        bestMatchCategory = i;
      }
    }

    if (bestMatchCategory !== null && highestRuleHits >= 1) {
      suggestions[bestMatchCategory].postCount++;
      suggestions[bestMatchCategory].matchingPostIds.push(post.id);
      if (suggestions[bestMatchCategory].samplePosts.length < 3) {
        suggestions[bestMatchCategory].samplePosts.push({
          id: post.id,
          shortcode: post.shortcode,
          author: post.author_username,
          captionSnippet: (post.caption || '').replace(/\n+/g, ' ').slice(0, 90)
        });
      }
    } else {
      unassignedCount++;
    }
  }

  // Filter out categories with 0 matches, and sort by highest post count
  const activeSuggestions = suggestions
    .filter(s => s.postCount > 0)
    .sort((a, b) => b.postCount - a.postCount);

  return {
    totalPosts: posts.length,
    unassignedCount,
    suggestions: activeSuggestions
  };
}

// -------------------------------------------------------------
// 2. Apply Smart Collections in Bulk
// -------------------------------------------------------------

function applySmartCollections(userId = 'default-user', selectedCategories = null) {
  const { suggestions } = getSmartCollectionSuggestions(userId);
  const now = Date.now();

  const ensureCollectionStmt = db.prepare(`
    INSERT OR IGNORE INTO collections (id, user_id, name, is_system, created_at)
    VALUES (?, ?, ?, 0, ?)
  `);

  const updatePostCollectionStmt = db.prepare(`
    UPDATE saved_posts 
    SET collection_name = ?, updated_at = ?
    WHERE id = ? AND user_id = ?
  `);

  let appliedCount = 0;

  db.exec('BEGIN TRANSACTION;');
  try {
    for (const cat of suggestions) {
      if (selectedCategories && !selectedCategories.includes(cat.name)) {
        continue;
      }

      // Ensure collection entry exists
      const colId = `col-${cat.name.toLowerCase().replace(/[^\w]/g, '-')}`;
      ensureCollectionStmt.run(colId, userId, cat.name, now);

      for (const postId of cat.matchingPostIds) {
        updatePostCollectionStmt.run(cat.name, now, postId, userId);
        appliedCount++;
      }
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return { success: true, appliedCount };
}

// -------------------------------------------------------------
// 3. Rename, Merge, or Delete Collections
// -------------------------------------------------------------

function renameCollection(userId, oldName, newName) {
  const cleanOld = oldName.trim();
  const cleanNew = newName.trim();
  if (!cleanOld || !cleanNew) throw new Error('Both old and new collection names are required.');

  const now = Date.now();
  db.exec('BEGIN TRANSACTION;');
  try {
    // 1. Ensure target collection exists
    db.prepare(`
      INSERT OR IGNORE INTO collections (id, user_id, name, is_system, created_at)
      VALUES (?, ?, ?, 0, ?)
    `).run(`col-${Date.now()}`, userId, cleanNew, now);

    // 2. Update all posts
    const res = db.prepare(`
      UPDATE saved_posts 
      SET collection_name = ?, updated_at = ?
      WHERE user_id = ? AND collection_name = ?
    `).run(cleanNew, now, userId, cleanOld);

    // 3. Delete old collection
    db.prepare(`DELETE FROM collections WHERE user_id = ? AND name = ?`).run(userId, cleanOld);

    db.exec('COMMIT;');
    return { success: true, updatedPosts: res.changes };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

function mergeCollections(userId, sourceCollections, targetCollection) {
  if (!Array.isArray(sourceCollections) || sourceCollections.length === 0 || !targetCollection) {
    throw new Error('Valid source collections and a target collection are required.');
  }

  const cleanTarget = targetCollection.trim();
  const now = Date.now();
  let totalMerged = 0;

  db.exec('BEGIN TRANSACTION;');
  try {
    // Ensure target collection exists
    db.prepare(`
      INSERT OR IGNORE INTO collections (id, user_id, name, is_system, created_at)
      VALUES (?, ?, ?, 0, ?)
    `).run(`col-${Date.now()}`, userId, cleanTarget, now);

    for (const source of sourceCollections) {
      const cleanSource = source.trim();
      if (cleanSource === cleanTarget) continue;

      const res = db.prepare(`
        UPDATE saved_posts 
        SET collection_name = ?, updated_at = ?
        WHERE user_id = ? AND collection_name = ?
      `).run(cleanTarget, now, userId, cleanSource);

      totalMerged += res.changes;

      // Delete source collection
      db.prepare(`DELETE FROM collections WHERE user_id = ? AND name = ?`).run(userId, cleanSource);
    }

    db.exec('COMMIT;');
    return { success: true, mergedPosts: totalMerged, targetCollection: cleanTarget };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

module.exports = {
  getSmartCollectionSuggestions,
  applySmartCollections,
  renameCollection,
  mergeCollections,
  SMART_CATEGORY_DEFINITIONS
};
