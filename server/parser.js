/**
 * Intelligent Instagram Export Parser
 * Supports:
 * - ZIP archives containing Instagram data export (nested folders, multiple files)
 * - Raw JSON export files (saved_posts.json, saved_collections.json)
 * - Legacy and multi-schema Meta export structures
 * - HTML fallback exports
 * - URL normalization & duplicate detection
 * - ZIP bomb protection & file validation
 */

const AdmZip = require('adm-zip');

// Security limits
const MAX_ZIP_ENTRIES = 1000;
const MAX_UNCOMPRESSED_SIZE_BYTES = 250 * 1024 * 1024; // 250 MB

/**
 * Normalizes an Instagram URL:
 * - Strips tracking queries (?igsh=..., ?utm_source=..., etc.)
 * - Standardizes scheme and trailing slash
 * - Extracts shortcode and media type
 */
function normalizeInstagramUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const cleaned = rawUrl.trim();
  
  // Extract shortcode: instagram.com/p/SHORTCODE or /reel/SHORTCODE or /tv/SHORTCODE
  const match = cleaned.match(/instagram\.com\/(p|reel|tv)\/([A-Za-z0-9_-]+)/i);
  if (!match) {
    // Check if it's already a clean shortcode
    if (/^[A-Za-z0-9_-]{8,15}$/.test(cleaned)) {
      return {
        original_url: `https://www.instagram.com/p/${cleaned}/`,
        shortcode: cleaned,
        content_type: 'post'
      };
    }
    return {
      original_url: cleaned.split('?')[0],
      shortcode: 'custom-' + Math.abs(hashCode(cleaned)),
      content_type: 'unknown'
    };
  }

  const type = match[1].toLowerCase();
  const shortcode = match[2];
  let contentType = 'photo';
  if (type === 'reel' || type === 'tv') {
    contentType = 'reel';
  }

  return {
    original_url: `https://www.instagram.com/${type}/${shortcode}/`,
    shortcode,
    content_type: contentType
  };
}

/**
 * Parses an Instagram export from a Buffer (ZIP, JSON, or HTML)
 * @param {Buffer} buffer - File buffer
 * @param {string} fileName - Original file name
 * @returns {Array<Object>} List of standardized post items
 */
function parseInstagramExport(buffer, fileName = '') {
  const isZip = isZipBuffer(buffer) || fileName.toLowerCase().endsWith('.zip');

  if (isZip) {
    return parseZipArchive(buffer);
  }

  const textContent = buffer.toString('utf8');
  if (fileName.toLowerCase().endsWith('.json') || textContent.trim().startsWith('{') || textContent.trim().startsWith('[')) {
    try {
      const parsedJson = JSON.parse(textContent);
      return parseJsonData(parsedJson, fileName);
    } catch (e) {
      // If JSON parse fails, attempt HTML fallback
      return parseHtmlFallback(textContent);
    }
  }

  return parseHtmlFallback(textContent);
}

/**
 * Inspects ZIP buffer and extracts saved posts and collections
 */
function parseZipArchive(buffer) {
  let zip;
  try {
    zip = new AdmZip(buffer);
  } catch (err) {
    throw new Error('Invalid or corrupted ZIP archive: ' + err.message);
  }

  const zipEntries = zip.getEntries();
  if (zipEntries.length > MAX_ZIP_ENTRIES) {
    throw new Error(`ZIP exceeds safety limit of ${MAX_ZIP_ENTRIES} entries.`);
  }

  let totalUncompressedSize = 0;
  const items = [];

  // Identify relevant JSON files inside the ZIP archive
  // Common paths from Meta exports:
  // - your_instagram_activity/saved/saved_posts.json
  // - your_instagram_activity/saved/saved_collections.json
  // - saved_posts.json
  // - saved_collections.json
  for (const entry of zipEntries) {
    totalUncompressedSize += entry.header.size;
    if (totalUncompressedSize > MAX_UNCOMPRESSED_SIZE_BYTES) {
      throw new Error('ZIP uncompressed size exceeds safety threshold (250MB).');
    }

    if (entry.isDirectory) continue;
    const entryName = entry.entryName.toLowerCase();

    // Check if entry is a JSON file relating to saved content
    if (entryName.endsWith('.json') && (entryName.includes('saved') || entryName.includes('post') || entryName.includes('collection'))) {
      try {
        const rawContent = entry.getData().toString('utf8');
        const jsonData = JSON.parse(rawContent);
        const extracted = parseJsonData(jsonData, entry.entryName);
        items.push(...extracted);
      } catch (err) {
        console.warn(`Could not parse JSON entry ${entry.entryName}:`, err.message);
      }
    } else if (entryName.endsWith('.html') && entryName.includes('saved')) {
      // HTML fallback inside zip
      try {
        const htmlContent = entry.getData().toString('utf8');
        const extracted = parseHtmlFallback(htmlContent);
        items.push(...extracted);
      } catch (err) {
        console.warn(`Could not parse HTML entry ${entry.entryName}:`, err.message);
      }
    }
  }

  return items;
}

/**
 * Parses raw JSON objects supporting multiple Instagram schema versions
 */
function parseJsonData(data, sourceFile = '') {
  const results = [];
  if (!data) return results;

  // Schema 1: Standard Modern Meta Export: { saved_saved_media: [ ... ] }
  if (data.saved_saved_media && Array.isArray(data.saved_saved_media)) {
    for (const item of data.saved_saved_media) {
      const parsed = extractItemFromSchema(item, 'Saved', sourceFile);
      if (parsed) results.push(parsed);
    }
  }

  // Schema 2: Saved Collections Export: { saved_collections: [ { title: "Name", media: [ ... ] } ] }
  if (data.saved_collections && Array.isArray(data.saved_collections)) {
    for (const collection of data.saved_collections) {
      const collectionName = collection.title || 'Saved';
      const mediaList = collection.media || collection.string_list_data || [];
      if (Array.isArray(mediaList)) {
        for (const item of mediaList) {
          const parsed = extractItemFromSchema(item, collectionName, sourceFile);
          if (parsed) results.push(parsed);
        }
      }
    }
  }

  // Schema 3: Top-level Array of items: [ { href, timestamp, title } ]
  if (Array.isArray(data)) {
    for (const item of data) {
      const parsed = extractItemFromSchema(item, 'Saved', sourceFile);
      if (parsed) results.push(parsed);
    }
  }

  return results;
}

/**
 * Standardizes an item from various raw Meta record structures
 */
function extractItemFromSchema(item, defaultCollection = 'Saved', sourceFile = '') {
  if (!item) return null;

  let href = '';
  let timestampSec = item.timestamp || 0;
  let title = item.title || '';
  let caption = '';
  let authorUsername = '';
  let hashtags = [];

  // Schema Variant A: Modern Meta export with `label_values` (as in consumer accounts center export)
  if (item.label_values && Array.isArray(item.label_values)) {
    for (const lv of item.label_values) {
      if (lv.label === 'URL') {
        href = lv.href || lv.value || '';
      } else if (lv.label === 'Caption') {
        caption = lv.value || '';
      } else if (lv.label === 'Title' && !title) {
        title = lv.value || '';
      } else if (lv.title === 'Owner' && lv.dict && Array.isArray(lv.dict)) {
        for (const ownerGroup of lv.dict) {
          if (ownerGroup.dict && Array.isArray(ownerGroup.dict)) {
            for (const field of ownerGroup.dict) {
              if (field.label === 'Username') authorUsername = field.value || '';
              if (!authorUsername && field.label === 'Name') authorUsername = field.value || '';
            }
          }
        }
      } else if (lv.title === 'Hashtags' && lv.dict && Array.isArray(lv.dict)) {
        for (const ht of lv.dict) {
          if (ht.value) hashtags.push(ht.value);
        }
      }
    }
  }

  // Schema Variant B: Traditional string_list_data array
  if (!href && item.string_list_data && Array.isArray(item.string_list_data) && item.string_list_data.length > 0) {
    const listData = item.string_list_data[0];
    href = listData.href || listData.uri || '';
    if (!timestampSec) timestampSec = listData.timestamp || 0;
  } else if (!href && (item.href || item.uri)) {
    href = item.href || item.uri;
  }

  if (!href) return null;

  // Clean Meta's latin1/utf8 mojibake on caption/title
  if (caption) {
    try {
      caption = Buffer.from(caption, 'latin1').toString('utf8');
    } catch (_) {}
  }
  if (!caption && title) {
    caption = title;
  }

  const normalized = normalizeInstagramUrl(href);
  if (!normalized) return null;

  // Timestamp formatting (supports seconds or milliseconds)
  let ms = timestampSec ? Number(timestampSec) : Date.now();
  if (ms < 10000000000) {
    ms = ms * 1000; // convert seconds to ms
  }
  const dateObj = new Date(ms);
  const year = isNaN(dateObj.getFullYear()) ? new Date().getFullYear() : dateObj.getFullYear();
  const savedDate = isNaN(dateObj.getTime()) 
    ? new Date().toISOString().split('T')[0] 
    : dateObj.toISOString().split('T')[0];

  // Extract author username if not found in Owner dict
  if (!authorUsername) {
    if (title && !title.includes(' ') && title.length < 35 && !title.startsWith('http')) {
      authorUsername = title.replace(/^@/, '').trim();
    } else if (title.includes('@')) {
      const userMatch = title.match(/@([A-Za-z0-9_.]+)/);
      if (userMatch) authorUsername = userMatch[1];
    }
  }

  // Auto-detect tech tags or repo links if present in caption or title
  const tags = [...hashtags];
  const lowerCaption = (caption + ' ' + authorUsername).toLowerCase();
  ['python', 'javascript', 'typescript', 'react', 'nextjs', 'docker', 'git', 'github', 'ai', 'llm', 'rust', 'golang', 'css', 'api', 'android', 'linux', 'pc', 'design', 'wallpaper'].forEach(kw => {
    if (lowerCaption.includes(kw) && !tags.includes(kw)) tags.push(kw);
  });

  // Extract GitHub URL if present in caption
  let githubUrl = '';
  const ghMatch = caption.match(/https?:\/\/(?:www\.)?github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+/i);
  if (ghMatch) githubUrl = ghMatch[0];

  return {
    shortcode: normalized.shortcode,
    original_url: normalized.original_url,
    content_type: normalized.content_type,
    author_username: authorUsername,
    caption: caption,
    saved_timestamp: ms,
    saved_date: savedDate,
    year: year,
    collection_name: defaultCollection || 'Saved',
    tags: tags,
    github_url: githubUrl,
    source_file: sourceFile
  };
}

/**
 * HTML fallback parser for older/manual HTML exports
 */
function parseHtmlFallback(htmlContent) {
  const results = [];
  // Regex to match Instagram post links inside HTML
  const linkRegex = /href=["'](https?:\/\/(?:www\.)?instagram\.com\/(?:p|reel|tv)\/([A-Za-z0-9_-]+)\/?)["'][^>]*>(.*?)<\/a>/gi;
  let match;

  while ((match = linkRegex.exec(htmlContent)) !== null) {
    const rawUrl = match[1];
    const textSnippet = match[3] ? match[3].replace(/<[^>]+>/g, '').trim() : '';
    const normalized = normalizeInstagramUrl(rawUrl);
    if (normalized) {
      results.push({
        shortcode: normalized.shortcode,
        original_url: normalized.original_url,
        content_type: normalized.content_type,
        author_username: '',
        caption: textSnippet,
        saved_timestamp: Date.now(),
        saved_date: new Date().toISOString().split('T')[0],
        year: new Date().getFullYear(),
        collection_name: 'Saved',
        tags: [],
        source_file: 'html_export'
      });
    }
  }

  return results;
}

/**
 * Quick magic-bytes checker for ZIP files
 */
function isZipBuffer(buffer) {
  if (!buffer || buffer.length < 4) return false;
  return buffer[0] === 0x50 && buffer[1] === 0x4B && buffer[2] === 0x03 && buffer[3] === 0x04;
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
  parseInstagramExport,
  normalizeInstagramUrl,
  parseJsonData,
  parseHtmlFallback
};
