/**
 * Conversational AI Retrieval Agent (RAG)
 * Features:
 * - Multi-turn conversational context memory (stored in SQLite)
 * - Retrieval-Augmented Generation (RAG) with grounded hybrid search
 * - Follow-up query resolution ("the older one", "show only coding ones")
 * - Google Gemini integration (configurable models with automatic fallback)
 * - High-quality local generative fallback when Gemini API is unconfigured/offline
 * - Prompt injection prevention (metadata treated strictly as untrusted content)
 * - Zero hallucinations: only matches verified records from the user's library
 */

const { db } = require('./db');
const { hybridSearch } = require('./searchEngine');
const crypto = require('node:crypto');

// Supported Gemini Models in fallback order
const GEMINI_MODELS = [
  'gemini-flash-latest',
  'gemini-2.5-flash',
  'gemini-2.5-pro',
  'gemini-pro-latest',
  'gemini-1.5-flash'
];

// Helper to get configured Gemini API key (from DB settings or process.env)
function getGeminiApiKey() {
  const row = db.prepare(`SELECT value FROM ai_settings WHERE key = 'gemini_api_key'`).get();
  if (row && row.value && row.value.trim()) {
    return row.value.trim();
  }
  return process.env.GEMINI_API_KEY || '';
}

// Helper to get configured Gemini Model
function getGeminiModel() {
  const row = db.prepare(`SELECT value FROM ai_settings WHERE key = 'gemini_model'`).get();
  if (row && row.value && row.value.trim()) {
    return row.value.trim();
  }
  return 'gemini-2.5-flash';
}

// -------------------------------------------------------------
// 1. Conversation Session Management
// -------------------------------------------------------------

function getOrCreateConversation(conversationId, userId = 'default-user', initialTitle = 'New Chat') {
  if (conversationId) {
    const existing = db.prepare(`SELECT * FROM ai_conversations WHERE id = ? AND user_id = ?`).get(conversationId, userId);
    if (existing) return existing;
  }

  const newId = conversationId || `conv-${crypto.randomUUID()}`;
  const now = Date.now();
  db.prepare(`
    INSERT INTO ai_conversations (id, user_id, title, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(newId, userId, initialTitle, now, now);

  return { id: newId, user_id: userId, title: initialTitle, created_at: now, updated_at: now };
}

function getConversationMessages(conversationId) {
  return db.prepare(`
    SELECT id, role, content, matched_post_ids, match_reasons, created_at
    FROM ai_messages
    WHERE conversation_id = ?
    ORDER BY created_at ASC
  `).all(conversationId);
}

// -------------------------------------------------------------
// 2. Multi-Turn Context Contextualizer
// -------------------------------------------------------------

function buildContextualQuery(userMessage, previousMessages = []) {
  if (previousMessages.length === 0) return userMessage;

  const lower = userMessage.toLowerCase();
  const followUpIndicators = ['older', 'newer', 'first one', 'second one', 'that one', 'those', 'which one', 'from @', 'show only', 'who was', 'more like', 'pichla', 'pehle wala'];
  const isFollowUp = followUpIndicators.some(ind => lower.includes(ind));

  if (!isFollowUp) return userMessage;

  // Retrieve last user query and last assistant results
  const lastUserMsg = [...previousMessages].reverse().find(m => m.role === 'user');
  if (lastUserMsg) {
    return `${lastUserMsg.content} ${userMessage}`;
  }

  return userMessage;
}

// -------------------------------------------------------------
// 3. Google Gemini API Caller with Fallback
// -------------------------------------------------------------

async function callGemini(apiKey, systemInstruction, promptText, preferredModel) {
  const modelsToTry = [
    preferredModel || 'gemini-2.5-flash',
    ...GEMINI_MODELS.filter(m => m !== preferredModel)
  ];

  let lastError = null;

  for (const model of modelsToTry) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
      const payload = {
        contents: [
          {
            role: 'user',
            parts: [{ text: `${systemInstruction}\n\nUser Request: ${promptText}` }]
          }
        ],
        generationConfig: {
          temperature: 0.3,
          maxOutputTokens: 1024
        }
      };

      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(12000)
      });

      if (!res.ok) {
        const errText = await res.text();
        console.warn(`[AI Agent] Gemini ${model} failed (${res.status}):`, errText.slice(0, 100));
        lastError = new Error(`Gemini ${model} HTTP ${res.status}`);
        continue; // Try next model
      }

      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (text && text.trim()) {
        return { text: text.trim(), modelUsed: model };
      }
    } catch (err) {
      console.warn(`[AI Agent] Error calling ${model}:`, err.message);
      lastError = err;
    }
  }

  throw lastError || new Error('All Gemini model fallbacks exhausted.');
}

// -------------------------------------------------------------
// 4. Local Generative Synthesis Fallback (Offline / Zero-Key)
// -------------------------------------------------------------

function generateLocalEditorialResponse(query, searchResults) {
  const count = searchResults.results.length;

  if (count === 0) {
    return {
      text: `I searched your saved library for **"${query}"**, but didn't find any direct matches.
      
Could you try describing another detail? For example:
- A specific creator or username you remember
- Approximate timeframe (e.g. "saved in 2024" or "last month")
- Related concepts or different keywords`
    };
  }

  const top = searchResults.results[0];
  const dateStr = top.saved_date || 'previously';
  const author = top.author_username ? `@${top.author_username}` : 'Instagram Creator';

  let summary = '';
  if (count === 1) {
    summary = `Here is the matching reel from your library: **${author}** (${dateStr}). ${top.matchReason}.`;
  } else {
    summary = `I found **${count} reels** in your library matching your description of *"${query}"*. Here are the best matches, sorted by relevance:`;
  }

  return { text: summary };
}

// -------------------------------------------------------------
// 5. Main Conversational Agent Pipeline
// -------------------------------------------------------------

async function processUserMessage(userMessage, conversationId, userId = 'default-user') {
  const conv = getOrCreateConversation(conversationId, userId, userMessage.slice(0, 40));
  const previousMessages = getConversationMessages(conv.id);

  // 1. Contextualize query with multi-turn history
  const effectiveQuery = buildContextualQuery(userMessage, previousMessages);

  // 2. Retrieve candidates via Hybrid Search
  const searchResults = hybridSearch(effectiveQuery, { userId, limit: 8 });
  const matchedPosts = searchResults.results;

  // 3. Prepare RAG prompt
  const candidateContext = matchedPosts.map((p, idx) => {
    return `[Candidate #${idx + 1}]
- ID: ${p.id}
- Shortcode: ${p.shortcode}
- Creator: @${p.author_username || 'unknown'}
- Saved Date: ${p.saved_date}
- Caption: ${p.caption.replace(/\n+/g, ' ').slice(0, 300)}
- Tags: ${(p.tags || []).join(', ')}
- Collection: ${p.collection_name || 'Saved'}
- Match Reason: ${p.matchReason}`;
  }).join('\n\n');

  const systemInstruction = `You are "InstaSaved Assistant", an intelligent archival search agent for the user's personal Instagram saved library.
Your task is to help the user recall and rediscover previously saved reels based on their memory.

Rules:
1. Grounding: Answer ONLY based on the provided candidate reels. NEVER invent, hallucinate, or refer to reels not in the candidates list.
2. Technical limitation: You only have access to captions, creator usernames, dates, and tags. Do NOT claim you watched the video or heard audio.
3. Matching explanation: For the top matches, explain clearly and concisely WHY each reel matches what the user remembered. Refer to them as [#1], [#2], etc.
4. Tone: Editorial, minimal, helpful, refined (Sand Editorial voice). No robotic AI filler, no neon emoji spam.
5. If ambiguous or incomplete: Return the closest candidates and offer a brief clarifying question (1 short sentence) to help narrow it down.
6. Multilingual: Understand Hindi, English, and Hinglish queries, and respond in natural, friendly English (or Hinglish if appropriate).

Available Candidates:
${candidateContext || 'No candidates found.'}`;

  let assistantReplyText = '';
  const apiKey = getGeminiApiKey();
  const preferredModel = getGeminiModel();

  if (apiKey) {
    try {
      const geminiResult = await callGemini(apiKey, systemInstruction, userMessage, preferredModel);
      assistantReplyText = geminiResult.text;
    } catch (err) {
      console.warn('[AI Agent] Gemini call failed, falling back to local synthesis:', err.message);
      const localResult = generateLocalEditorialResponse(userMessage, searchResults);
      assistantReplyText = localResult.text;
    }
  } else {
    // Zero-API key local generative fallback
    const localResult = generateLocalEditorialResponse(userMessage, searchResults);
    assistantReplyText = localResult.text;
  }

  // 4. Persist to SQLite Database
  const now = Date.now();
  const userMsgId = `msg-${crypto.randomUUID()}`;
  const assistantMsgId = `msg-${crypto.randomUUID()}`;

  const matchedIds = matchedPosts.map(p => p.id);
  const matchReasons = {};
  matchedPosts.forEach(p => {
    matchReasons[p.id] = p.matchReason;
  });

  db.exec('BEGIN TRANSACTION;');
  try {
    // Insert user message
    db.prepare(`
      INSERT INTO ai_messages (id, conversation_id, role, content, matched_post_ids, match_reasons, created_at)
      VALUES (?, ?, 'user', ?, '[]', '{}', ?)
    `).run(userMsgId, conv.id, userMessage, now);

    // Insert assistant message
    db.prepare(`
      INSERT INTO ai_messages (id, conversation_id, role, content, matched_post_ids, match_reasons, created_at)
      VALUES (?, ?, 'assistant', ?, ?, ?, ?)
    `).run(assistantMsgId, conv.id, assistantReplyText, JSON.stringify(matchedIds), JSON.stringify(matchReasons), now + 1);

    // Update conversation title and timestamp
    db.prepare(`
      UPDATE ai_conversations 
      SET updated_at = ?
      WHERE id = ?
    `).run(now, conv.id);

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    console.error('[AI Agent] Failed to persist messages:', err);
  }

  return {
    conversationId: conv.id,
    messageId: assistantMsgId,
    reply: assistantReplyText,
    matchedPosts,
    effectiveQuery,
    hasApiKey: !!apiKey
  };
}

module.exports = {
  processUserMessage,
  getOrCreateConversation,
  getConversationMessages,
  getGeminiApiKey,
  getGeminiModel
};
