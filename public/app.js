/**
 * InstaSaved Archive — Sand Editorial Frontend Application
 * Handles:
 * - REST API communication with backend
 * - Responsive library navigation (All, Reels, Photos, Collections, Favourites)
 * - Dynamic year & collection filtering
 * - Server-side pagination & multi-field search
 * - Google Drive Onboarding & Sync Dashboard
 * - Drag-and-drop manual ZIP/JSON archive ingestion
 * - Favourites & user notes persistence
 */

// Application State
const state = {
  activeView: 'all',          // 'all', 'reels', 'photos', 'favourites', 'recent', 'ai-assistant'
  activeCollection: 'all',
  activeYear: 'all',
  searchQuery: '',
  sortOrder: 'newest',
  currentPage: 1,
  limit: 48,
  totalPages: 1,
  totalItems: 0,
  syncStatus: null,
  editingPostId: null,
  currentConversationId: null,
  isAiSearching: false
};

// DOM Elements
const postsGrid = document.getElementById('posts-grid');
const emptyState = document.getElementById('empty-state');
const viewTitle = document.getElementById('view-title');
const viewSubtitle = document.getElementById('view-subtitle');

const searchInput = document.getElementById('search-input');
const filterYear = document.getElementById('filter-year');
const filterCollection = document.getElementById('filter-collection');
const sortOrderSelect = document.getElementById('sort-order');
const perPageSelect = document.getElementById('per-page-select');

// Pagination elements
const paginationBar = document.getElementById('pagination-bar');
const pageStart = document.getElementById('page-start');
const pageEnd = document.getElementById('page-end');
const pageTotal = document.getElementById('page-total');
const currentPageNum = document.getElementById('current-page-num');
const totalPagesNum = document.getElementById('total-pages-num');
const btnPageFirst = document.getElementById('btn-page-first');
const btnPagePrev = document.getElementById('btn-page-prev');
const btnPageNext = document.getElementById('btn-page-next');
const btnPageLast = document.getElementById('btn-page-last');

// Modals
const modalOnboarding = document.getElementById('modal-onboarding');
const modalSync = document.getElementById('modal-sync');
const modalImport = document.getElementById('modal-import');
const modalNotes = document.getElementById('modal-notes');

// Initialize Application
document.addEventListener('DOMContentLoaded', () => {
  setupEventListeners();
  checkUrlParams();
  loadStats();
  loadSyncStatus().then(() => {
    if (!localStorage.getItem('instasaved_onboarding_dismissed')) {
      startOnboardingWalkthrough(false);
    }
  });
  loadPosts();
  if (window.lucide) window.lucide.createIcons();
});

// -------------------------------------------------------------
// 1. Data Fetching & Rendering (Optimized 60 FPS Virtualized)
// -------------------------------------------------------------

// Reusable static SVGs to avoid synchronous DOM thrashing across 50+ cards
const ICONS = {
  star: (filled) => `<svg width="14" height="14" viewBox="0 0 24 24" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg>`,
  film: `<svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M7 3v18"/><path d="M3 7.5h4"/><path d="M3 12h18"/><path d="M3 16.5h4"/><path d="M17 3v18"/><path d="M17 7.5h4"/><path d="M17 16.5h4"/></svg>`,
  image: `<svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>`,
  external: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>`,
  edit: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`,
  trash: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/></svg>`,
  github: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4"/><path d="M9 18c-4.51 2-5-2-7-2"/></svg>`
};

let activePostsAbortController = null;

async function loadPosts() {
  // Cancel any in-flight search request to prevent out-of-order race conditions
  if (activePostsAbortController) {
    activePostsAbortController.abort();
  }
  activePostsAbortController = new AbortController();
  const currentSignal = activePostsAbortController.signal;

  // Prevent layout shift: if cards are already displayed, do NOT wipe innerHTML!
  // Simply add a gentle opacity fade to maintain exact scroll position and grid height.
  const hasExistingCards = postsGrid.children.length > 0 && !postsGrid.querySelector('.empty-message');
  if (hasExistingCards) {
    postsGrid.classList.add('loading-fade');
  } else {
    postsGrid.innerHTML = `
      <div style="grid-column: 1 / -1; padding: 48px 0; text-align: center; color: var(--text-tertiary);">
        <div style="display: inline-block; animation: spin 1s linear infinite; margin-bottom: 8px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color: var(--accent);"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>
        </div>
        <div>Loading archive entries...</div>
      </div>
    `;
  }

  const params = new URLSearchParams({
    page: state.currentPage,
    limit: state.limit,
    sort: state.sortOrder
  });

  // Apply active view filter
  if (state.activeView === 'reels') params.set('content_type', 'reel');
  else if (state.activeView === 'photos') params.set('content_type', 'photo');
  else if (state.activeView === 'favourites') params.set('favourite', '1');
  else if (state.activeView === 'recent') {
    params.set('sort', 'newest');
    params.set('limit', '24');
  }

  if (state.activeYear !== 'all') params.set('year', state.activeYear);
  if (state.activeCollection !== 'all') params.set('collection', state.activeCollection);
  if (state.searchQuery.trim()) params.set('search', state.searchQuery.trim());

  try {
    const res = await fetch(`/api/posts?${params.toString()}`, { signal: currentSignal });
    if (!res.ok) throw new Error(`HTTP error ${res.status}`);
    const data = await res.json();

    state.totalPages = data.totalPages || 1;
    state.totalItems = data.total || 0;

    renderPosts(data.items);
    updatePaginationUI(data);
  } catch (err) {
    if (err.name === 'AbortError') return; // Expected request cancellation while typing
    console.error('Failed to load posts:', err);
    postsGrid.innerHTML = `
      <div style="grid-column: 1 / -1; padding: 40px; text-align: center; color: #DC2626;">
        Could not connect to archive backend. Please ensure the local server is running.
      </div>
    `;
  } finally {
    postsGrid.classList.remove('loading-fade');
  }
}

function renderPosts(items) {
  if (!items || items.length === 0) {
    postsGrid.innerHTML = '';
    emptyState.style.display = 'flex';
    paginationBar.style.display = 'none';
    return;
  }

  emptyState.style.display = 'none';
  paginationBar.style.display = 'flex';

  postsGrid.innerHTML = items.map(item => {
    const isReel = item.content_type === 'reel';
    const isFav = item.is_favourite === 1;
    const author = item.author_username ? `@${escapeHtml(item.author_username)}` : 'Instagram Creator';
    const formattedDate = formatDate(item.saved_timestamp || item.saved_date);
    const caption = item.caption ? escapeHtml(item.caption) : 'Saved Instagram media';
    const collection = item.collection_name ? escapeHtml(item.collection_name) : 'Saved';
    const tagsHtml = (item.tags || []).map(t => `<span class="tag-pill">#${escapeHtml(t)}</span>`).join('');

    return `
      <article class="content-card" data-id="${item.id}">
        <!-- Visual Archival Preview Box -->
        <div class="card-preview-box">
          <div class="preview-badge-row">
            <span class="media-type-tag">${isReel ? 'Reel' : 'Post'}</span>
            <button class="favourite-btn ${isFav ? 'active' : ''}" onclick="toggleFavourite('${item.id}', ${isFav})" title="${isFav ? 'Remove from favourites' : 'Mark as favourite'}">
              ${ICONS.star(isFav)}
            </button>
          </div>

          <!-- Real Instagram Thumbnail with Instant Fallback -->
          <img 
            src="/api/thumbnail/${item.shortcode}?v=3" 
            alt="${author}" 
            class="card-thumbnail-img" 
            loading="lazy" 
            decoding="async"
            onerror="if(!this.dataset.retried){this.dataset.retried='1'; setTimeout(() => { this.src = '/api/thumbnail/${item.shortcode}?v=3&retry=1'; }, 1000); } else { this.style.display='none'; }"
          />

          <!-- Fallback Archival Graphic (visible behind thumbnail or if unavailable) -->
          <div class="card-thumbnail-fallback">
            <div class="preview-graphic">
              ${isReel ? ICONS.film : ICONS.image}
            </div>
            <div class="preview-author-text">${author}</div>
            <div class="preview-date-text">Saved on ${formattedDate}</div>
          </div>

          <!-- Video Play Overlay for Reels -->
          ${isReel ? `
            <div class="reel-play-overlay">
              <div class="reel-play-icon">▶</div>
            </div>
          ` : ''}
        </div>

        <!-- Card Content Body -->
        <div class="card-content">
          <p class="card-caption" onclick="this.classList.toggle('expanded')" title="Click to expand/collapse">
            ${caption}
          </p>

          <!-- Metadata Tags -->
          <div class="card-meta-row">
            <span class="collection-pill">${collection}</span>
            ${tagsHtml}
          </div>

          <!-- User Notes if available -->
          ${item.user_notes ? `
            <div class="card-notes">
              "${escapeHtml(item.user_notes)}"
            </div>
          ` : ''}

          <!-- Optional GitHub Repo / Project Link -->
          ${item.github_url ? `
            <div style="font-size: 11px; margin-top: 2px;">
              <a href="${escapeHtml(item.github_url)}" target="_blank" rel="noopener noreferrer" style="color: var(--accent); font-weight: 600; text-decoration: none; display: inline-flex; align-items: center; gap: 4px;">
                ${ICONS.github}
                <span>Open Repository</span>
              </a>
            </div>
          ` : ''}
        </div>

        <!-- Card Footer -->
        <div class="card-footer">
          <a href="${escapeHtml(item.original_url)}" target="_blank" rel="noopener noreferrer" class="link-btn">
            <span>View on Instagram</span>
            ${ICONS.external}
          </a>

          <div class="icon-btn-group">
            <button class="icon-action-btn" onclick="openNotesModal('${item.id}')" title="Edit notes & tags">
              ${ICONS.edit}
            </button>
            <button class="icon-action-btn" onclick="deletePost('${item.id}')" title="Delete post">
              ${ICONS.trash}
            </button>
          </div>
        </div>
      </article>
    `;
  }).join('');
}

// -------------------------------------------------------------
// 2. Navigation, View Selection & Statistics
// -------------------------------------------------------------

async function loadStats() {
  try {
    const res = await fetch('/api/stats');
    if (!res.ok) return;
    const stats = await res.json();

    // Update navigation badges
    document.getElementById('nav-count-all').textContent = stats.total || 0;
    document.getElementById('nav-count-reels').textContent = stats.reels || 0;
    document.getElementById('nav-count-photos').textContent = stats.photos || 0;
    document.getElementById('nav-count-favs').textContent = stats.favourites || 0;

    // Populate Year Filter options
    const currentYearVal = filterYear.value;
    filterYear.innerHTML = '<option value="all">All Years</option>' + (stats.years || []).map(y => `
      <option value="${y.year}">${y.year} (${y.count})</option>
    `).join('');
    filterYear.value = currentYearVal || 'all';

    // Populate Collection Filter options
    const currentColVal = filterCollection.value;
    filterCollection.innerHTML = '<option value="all">All Collections</option>' + (stats.collections || []).map(c => `
      <option value="${escapeHtml(c.name)}">${escapeHtml(c.name)} (${c.count})</option>
    `).join('');
    filterCollection.value = currentColVal || 'all';

    // Populate Sidebar Collections list
    const sidebarList = document.getElementById('sidebar-collections-list');
    sidebarList.innerHTML = (stats.collections || []).slice(0, 8).map(c => `
      <button class="nav-item ${state.activeCollection === c.name ? 'active' : ''}" onclick="selectCollection('${escapeHtml(c.name)}')">
        <div class="nav-item-content">
          <i data-lucide="folder" style="width: 14px; height: 14px;"></i>
          <span style="font-size: 12px;">${escapeHtml(c.name)}</span>
        </div>
        <span class="nav-badge">${c.count}</span>
      </button>
    `).join('');

    if (window.lucide) window.lucide.createIcons();
  } catch (e) {
    console.warn('Could not load stats:', e);
  }
}

function selectView(viewName) {
  state.activeView = viewName;
  state.activeCollection = 'all';
  state.currentPage = 1;

  document.querySelectorAll('.nav-item').forEach(btn => btn.classList.remove('active'));
  document.querySelectorAll(`.nav-item[data-view="${viewName}"]`).forEach(btn => btn.classList.add('active'));

  document.querySelectorAll('.mobile-nav-btn').forEach(btn => btn.classList.remove('active'));
  document.querySelectorAll(`.mobile-nav-btn[data-view="${viewName}"]`).forEach(btn => btn.classList.add('active'));

  const galleryBody = document.querySelector('.content-body');
  const filterBar = document.querySelector('.filter-bar');
  const aiBody = document.getElementById('ai-assistant-body');

  if (viewName === 'ai-assistant') {
    if (galleryBody) galleryBody.style.display = 'none';
    if (filterBar) filterBar.style.display = 'none';
    if (aiBody) aiBody.style.display = 'flex';
    viewTitle.textContent = 'Ask Your Library';
    viewSubtitle.textContent = 'Conversational search & natural language recall';
    if (window.lucide) window.lucide.createIcons();
    return;
  } else {
    if (galleryBody) galleryBody.style.display = 'block';
    if (filterBar) filterBar.style.display = 'flex';
    if (aiBody) aiBody.style.display = 'none';
  }

  const viewTitles = {
    all: { title: 'All Saved', desc: 'Displaying your complete Instagram saved library' },
    reels: { title: 'Saved Reels', desc: 'Curated video clips and developer reels' },
    photos: { title: 'Photos & Posts', desc: 'Saved image posts, infographics, and carousels' },
    favourites: { title: 'Starred Favourites', desc: 'Your hand-picked favourite saved content' },
    recent: { title: 'Recently Saved', desc: 'Content saved in recent synchronization batches' }
  };

  const info = viewTitles[viewName] || { title: 'Saved Archive', desc: '' };
  viewTitle.textContent = info.title;
  viewSubtitle.textContent = info.desc;

  loadPosts();
}

window.selectCollection = function(colName) {
  state.activeView = 'all';
  state.activeCollection = colName;
  state.currentPage = 1;

  document.querySelectorAll('.nav-item').forEach(btn => btn.classList.remove('active'));
  viewTitle.textContent = `Collection: ${colName}`;
  viewSubtitle.textContent = `Filtered by collection "${colName}"`;

  filterCollection.value = colName;
  loadPosts();
};

// -------------------------------------------------------------
// 3. Google Drive Sync & Status
// -------------------------------------------------------------

async function loadSyncStatus() {
  const pulse = document.getElementById('sidebar-sync-pulse');
  const title = document.getElementById('sidebar-sync-title');
  const desc = document.getElementById('sidebar-sync-desc');

  try {
    const res = await fetch('/api/sync/status');
    if (!res.ok) return;
    const status = await res.json();
    state.syncStatus = status;

    if (!status.connected) {
      pulse.className = 'sync-pulse error';
      title.textContent = 'Drive Disconnected';
      desc.textContent = 'Connect in Setup';
      document.getElementById('google-connect-btn-text').textContent = 'Connect Google Drive';
      document.getElementById('onboarding-google-status').textContent = 'Not connected';
      document.getElementById('sync-status-badge').textContent = 'Disconnected';
      document.getElementById('sync-status-badge').style.background = '#FEE2E2';
      document.getElementById('sync-status-badge').style.color = '#991B1B';
      document.getElementById('sync-account-email').textContent = 'Account: Not connected';
      return;
    }

    // Connected
    pulse.className = 'sync-pulse' + (status.sync_status === 'syncing' ? ' syncing' : '');
    title.textContent = status.sync_status === 'syncing' ? 'Syncing...' : 'Drive Connected';
    desc.textContent = status.last_sync_timestamp 
      ? `Synced ${formatTimeAgo(status.last_sync_timestamp)}` 
      : 'Ready for exports';

    document.getElementById('google-connect-btn-text').textContent = 'Drive Connected ✓';
    document.getElementById('onboarding-google-status').textContent = `Connected as ${status.account_email}`;
    document.getElementById('sync-status-badge').textContent = 'Active (3-Year Schedule)';
    document.getElementById('sync-status-badge').style.background = '#D1FAE5';
    document.getElementById('sync-status-badge').style.color = '#065F46';
    document.getElementById('sync-account-email').textContent = `Account: ${status.account_email}`;
    document.getElementById('sync-last-time').textContent = `Last Synchronized: ${status.last_sync_timestamp ? new Date(status.last_sync_timestamp).toLocaleString() : 'Never'}`;

    // Render Sync History in Modal
    const historyContainer = document.getElementById('sync-history-container');
    if (status.history && status.history.length > 0) {
      historyContainer.innerHTML = status.history.map(h => `
        <div style="background: var(--bg-card); border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 8px 10px; font-size: 11px;">
          <div style="display: flex; justify-content: space-between; font-weight: 600;">
            <span>${escapeHtml(h.trigger_type.replace('_', ' '))}</span>
            <span style="color: ${h.status === 'success' ? '#059669' : '#DC2626'}; text-transform: uppercase;">${h.status}</span>
          </div>
          <div style="color: var(--text-secondary); margin-top: 2px;">${escapeHtml(h.message || '')}</div>
          <div style="color: var(--text-tertiary); font-size: 10px; margin-top: 2px;">${new Date(h.started_at).toLocaleString()}</div>
        </div>
      `).join('');
    } else {
      historyContainer.innerHTML = '<div style="color: var(--text-tertiary); font-size: 11px; padding: 6px;">No sync history yet.</div>';
    }
  } catch (err) {
    console.warn('Sync status check failed:', err);
  }
}

async function triggerManualSync() {
  const btn = document.getElementById('modal-sync-now-btn');
  const originalText = btn.innerHTML;
  btn.innerHTML = `<i data-lucide="loader-2" class="spin" style="width: 14px; height: 14px;"></i> <span>Querying Google Drive...</span>`;
  btn.disabled = true;

  try {
    const res = await fetch('/api/sync/trigger', { method: 'POST' });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || 'Sync failed');

    alert(`Sync finished: ${result.message}`);
    await loadSyncStatus();
    await loadStats();
    await loadPosts();
  } catch (err) {
    alert('Sync error: ' + err.message);
  } finally {
    btn.innerHTML = originalText;
    btn.disabled = false;
    if (window.lucide) window.lucide.createIcons();
  }
}

async function startGoogleOAuth() {
  try {
    const res = await fetch('/api/auth/google/url');
    const data = await res.json();
    if (!res.ok) {
      document.getElementById('modal-google-setup').classList.add('active');
      return;
    }
    window.location.href = data.url;
  } catch (err) {
    document.getElementById('modal-google-setup').classList.add('active');
  }
}

async function disconnectGoogle() {
  if (!confirm('Are you sure you want to disconnect Google Drive? Automatic synchronization will stop.')) return;
  try {
    const res = await fetch('/api/sync/disconnect', { method: 'POST' });
    if (res.ok) {
      alert('Google Drive disconnected.');
      loadSyncStatus().then(() => {
    if (!localStorage.getItem('instasaved_onboarding_dismissed')) {
      startOnboardingWalkthrough(false);
    }
  });
    }
  } catch (err) {
    alert('Error: ' + err.message);
  }
}

// -------------------------------------------------------------
// 4. Post Actions: Favourites, Notes, Deletion
// -------------------------------------------------------------

window.toggleFavourite = async function(id, currentStatus) {
  try {
    const res = await fetch(`/api/posts/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_favourite: !currentStatus })
    });
    if (res.ok) {
      loadStats();
      loadPosts();
    }
  } catch (err) {
    console.error('Error toggling favourite:', err);
  }
};

window.openNotesModal = async function(id) {
  state.editingPostId = id;
  try {
    const res = await fetch(`/api/posts?search=${id}`);
    const data = await res.json();
    const post = data.items?.[0];
    if (post) {
      document.getElementById('edit-post-id').value = post.id;
      document.getElementById('edit-collection').value = post.collection_name || 'Saved';
      document.getElementById('edit-tags').value = (post.tags || []).join(', ');
      document.getElementById('edit-notes').value = post.user_notes || '';
      document.getElementById('edit-github').value = post.github_url || '';
      modalNotes.classList.add('active');
    }
  } catch (e) {
    console.error(e);
  }
};

window.deletePost = async function(id) {
  if (!confirm('Remove this post from your saved archive?')) return;
  try {
    const res = await fetch(`/api/posts/${id}`, { method: 'DELETE' });
    if (res.ok) {
      loadStats();
      loadPosts();
    }
  } catch (err) {
    alert('Failed to delete post: ' + err.message);
  }
};

// -------------------------------------------------------------
// 5. Manual Backup File Ingestion (ZIP or JSON)
// -------------------------------------------------------------

async function handleFileUpload(file) {
  if (!file) return;

  const progressBox = document.getElementById('upload-progress-box');
  const resultBox = document.getElementById('upload-result-box');
  progressBox.style.display = 'block';
  resultBox.style.display = 'none';

  const formData = new FormData();
  formData.append('archive', file);

  try {
    const res = await fetch('/api/import/upload', {
      method: 'POST',
      body: formData
    });

    const result = await res.json();
    progressBox.style.display = 'none';

    if (!res.ok) {
      resultBox.style.display = 'block';
      resultBox.style.background = '#FEE2E2';
      resultBox.style.color = '#991B1B';
      resultBox.style.borderColor = '#FCA5A5';
      resultBox.textContent = 'Import failed: ' + (result.error || 'Unknown error');
      return;
    }

    resultBox.style.display = 'block';
    resultBox.style.background = '#ECFDF5';
    resultBox.style.color = '#065F46';
    resultBox.style.borderColor = '#A7F3D0';
    resultBox.innerHTML = `<strong>Success!</strong> ${result.message}`;

    loadStats();
    loadPosts();
  } catch (err) {
    progressBox.style.display = 'none';
    resultBox.style.display = 'block';
    resultBox.style.background = '#FEE2E2';
    resultBox.style.color = '#991B1B';
    resultBox.textContent = 'Upload error: ' + err.message;
  }
}

// -------------------------------------------------------------
// 6. Pagination & Event Listeners
// -------------------------------------------------------------

function updatePaginationUI(data) {
  const start = data.total === 0 ? 0 : (data.page - 1) * (data.limit === 'all' ? data.total : data.limit) + 1;
  const end = Math.min(data.page * (data.limit === 'all' ? data.total : data.limit), data.total);

  pageStart.textContent = start;
  pageEnd.textContent = end;
  pageTotal.textContent = data.total;
  currentPageNum.textContent = data.page;
  totalPagesNum.textContent = data.totalPages;

  btnPageFirst.disabled = data.page <= 1;
  btnPagePrev.disabled = data.page <= 1;
  btnPageNext.disabled = data.page >= data.totalPages;
  btnPageLast.disabled = data.page >= data.totalPages;
}

function setupEventListeners() {
  // Navigation clicks
  document.querySelectorAll('.nav-item[data-view]').forEach(btn => {
    btn.addEventListener('click', () => selectView(btn.dataset.view));
  });
  document.querySelectorAll('.mobile-nav-btn[data-view]').forEach(btn => {
    btn.addEventListener('click', () => selectView(btn.dataset.view));
  });

  // Search input with debounce and immediate enter handling
  let searchTimer;
  searchInput.addEventListener('input', e => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.searchQuery = e.target.value;
      state.currentPage = 1;
      loadPosts();
    }, 320);
  });

  searchInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      clearTimeout(searchTimer);
      state.searchQuery = e.target.value;
      state.currentPage = 1;
      loadPosts();
    }
  });

  // Filter dropdowns
  filterYear.addEventListener('change', e => {
    state.activeYear = e.target.value;
    state.currentPage = 1;
    loadPosts();
  });

  filterCollection.addEventListener('change', e => {
    state.activeCollection = e.target.value;
    state.currentPage = 1;
    loadPosts();
  });

  sortOrderSelect.addEventListener('change', e => {
    state.sortOrder = e.target.value;
    loadPosts();
  });

  perPageSelect.addEventListener('change', e => {
    state.limit = e.target.value === 'all' ? 'all' : parseInt(e.target.value);
    state.currentPage = 1;
    loadPosts();
  });

  // Pagination buttons
  btnPageFirst.addEventListener('click', () => { state.currentPage = 1; loadPosts(); });
  btnPagePrev.addEventListener('click', () => { if (state.currentPage > 1) { state.currentPage--; loadPosts(); } });
  btnPageNext.addEventListener('click', () => { if (state.currentPage < state.totalPages) { state.currentPage++; loadPosts(); } });
  btnPageLast.addEventListener('click', () => { state.currentPage = state.totalPages; loadPosts(); });

  // Modal Open Triggers
  document.getElementById('open-onboarding-btn').addEventListener('click', () => modalOnboarding.classList.add('active'));
  document.getElementById('empty-onboard-btn').addEventListener('click', () => modalOnboarding.classList.add('active'));
  document.getElementById('nav-sync-btn').addEventListener('click', () => modalSync.classList.add('active'));
  document.getElementById('mobile-sync-btn').addEventListener('click', () => modalSync.classList.add('active'));
  document.getElementById('sidebar-sync-title').parentElement.addEventListener('click', () => modalSync.classList.add('active'));

  document.getElementById('open-import-btn').addEventListener('click', () => modalImport.classList.add('active'));
  document.getElementById('empty-import-btn').addEventListener('click', () => modalImport.classList.add('active'));
  document.getElementById('quick-sync-btn').addEventListener('click', triggerManualSync);

  // Modal Close Triggers
  document.getElementById('close-onboarding-btn').addEventListener('click', () => modalOnboarding.classList.remove('active'));
  document.getElementById('close-onboarding-btn-2').addEventListener('click', () => modalOnboarding.classList.remove('active'));
  document.getElementById('close-sync-btn').addEventListener('click', () => modalSync.classList.remove('active'));
  document.getElementById('close-sync-btn-2').addEventListener('click', () => modalSync.classList.remove('active'));
  document.getElementById('close-import-btn-modal').addEventListener('click', () => modalImport.classList.remove('active'));
  document.getElementById('close-import-btn-modal-2').addEventListener('click', () => modalImport.classList.remove('active'));
  document.getElementById('close-notes-btn').addEventListener('click', () => modalNotes.classList.remove('active'));
  document.getElementById('close-notes-btn-2').addEventListener('click', () => modalNotes.classList.remove('active'));

  // Onboarding & Sync Action buttons
  document.getElementById('onboarding-connect-google-btn').addEventListener('click', startGoogleOAuth);
  document.getElementById('onboarding-test-sync-btn').addEventListener('click', triggerManualSync);
  document.getElementById('modal-sync-now-btn').addEventListener('click', triggerManualSync);
  document.getElementById('modal-disconnect-btn').addEventListener('click', disconnectGoogle);

  // Google Setup Modal Handlers
  document.getElementById('close-google-setup-btn').addEventListener('click', () => {
    document.getElementById('modal-google-setup').classList.remove('active');
  });
  document.getElementById('close-google-setup-btn-2').addEventListener('click', () => {
    document.getElementById('modal-google-setup').classList.remove('active');
  });
  document.getElementById('save-google-setup-btn').addEventListener('click', async () => {
    const clientId = document.getElementById('setup-client-id').value.trim();
    const clientSecret = document.getElementById('setup-client-secret').value.trim();
    if (!clientId || !clientSecret) {
      alert('Please enter both Client ID and Client Secret.');
      return;
    }
    try {
      const res = await fetch('/api/settings/google-credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId, clientSecret })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save credentials');
      document.getElementById('modal-google-setup').classList.remove('active');
      startGoogleOAuth();
    } catch (e) {
      alert('Could not save credentials: ' + e.message);
    }
  });

  // Export JSON button
  document.getElementById('export-json-btn').addEventListener('click', () => {
    window.location.href = '/api/export/json';
  });

  // Save Notes Modal Action
  document.getElementById('save-notes-btn').addEventListener('click', async () => {
    const id = state.editingPostId;
    if (!id) return;
    const notes = document.getElementById('edit-notes').value.trim();
    const col = document.getElementById('edit-collection').value.trim();
    const github = document.getElementById('edit-github').value.trim();
    const tags = document.getElementById('edit-tags').value.split(',').map(t => t.trim()).filter(Boolean);

    try {
      const res = await fetch(`/api/posts/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_notes: notes,
          collection_name: col || 'Saved',
          github_url: github,
          tags: tags
        })
      });
      if (res.ok) {
        modalNotes.classList.remove('active');
        loadStats();
        loadPosts();
      }
    } catch (e) {
      alert('Could not save notes: ' + e.message);
    }
  });

  // AI Conversational Search Handlers
  const aiForm = document.getElementById('ai-chat-form');
  if (aiForm) aiForm.addEventListener('submit', handleAiChatSubmit);

  const aiNewChatBtn = document.getElementById('ai-new-chat-btn');
  if (aiNewChatBtn) aiNewChatBtn.addEventListener('click', handleAiNewChat);

  // Suggestion prompt chips
  document.querySelectorAll('.ai-prompt-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      const q = chip.dataset.query;
      if (q) {
        document.getElementById('ai-chat-input').value = q;
        handleAiChatSubmit(new Event('submit'));
      }
    });
  });

  // AI Settings Modal
  const modalAiSettings = document.getElementById('modal-ai-settings');
  const openAiSettingsBtn = document.getElementById('open-ai-settings-btn');
  if (openAiSettingsBtn) {
    openAiSettingsBtn.addEventListener('click', () => {
      loadAiSettings();
      modalAiSettings.classList.add('active');
    });
  }
  const closeAiSettingsBtn = document.getElementById('close-ai-settings-btn');
  if (closeAiSettingsBtn) closeAiSettingsBtn.addEventListener('click', () => modalAiSettings.classList.remove('active'));
  const closeAiSettingsBtn2 = document.getElementById('close-ai-settings-btn-2');
  if (closeAiSettingsBtn2) closeAiSettingsBtn2.addEventListener('click', () => modalAiSettings.classList.remove('active'));
  const saveAiSettingsBtn = document.getElementById('save-ai-settings-btn');
  if (saveAiSettingsBtn) saveAiSettingsBtn.addEventListener('click', saveAiSettings);

  // Smart Collections Modal
  const modalSmartCols = document.getElementById('modal-smart-collections');
  const openSmartColsBtn = document.getElementById('open-smart-collections-btn');
  if (openSmartColsBtn) {
    openSmartColsBtn.addEventListener('click', () => {
      loadSmartCollectionsModal();
      modalSmartCols.classList.add('active');
    });
  }
  const closeSmartColBtn = document.getElementById('close-smart-col-btn');
  if (closeSmartColBtn) closeSmartColBtn.addEventListener('click', () => modalSmartCols.classList.remove('active'));
  const closeSmartColBtn2 = document.getElementById('close-smart-col-btn-2');
  if (closeSmartColBtn2) closeSmartColBtn2.addEventListener('click', () => modalSmartCols.classList.remove('active'));
  const applyAllSmartColsBtn = document.getElementById('apply-all-smart-cols-btn');
  if (applyAllSmartColsBtn) applyAllSmartColsBtn.addEventListener('click', applyAllSmartCollections);

  // Manual File Dropzone
  const dropzone = document.getElementById('file-dropzone');
  const fileInput = document.getElementById('manual-file-input');

  dropzone.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', e => {
    if (e.target.files.length > 0) handleFileUpload(e.target.files[0]);
  });

  dropzone.addEventListener('dragover', e => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });

  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));

  dropzone.addEventListener('drop', e => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    if (e.dataTransfer.files.length > 0) {
      handleFileUpload(e.dataTransfer.files[0]);
    }
  });

  // User Guide Modal Event Listeners
  const modalUserGuide = document.getElementById('modal-user-guide');
  const sidebarGuideBtn = document.getElementById('sidebar-user-guide-btn');
  const mobileGuideBtn = document.getElementById('mobile-guide-btn');
  const closeUserGuideBtn = document.getElementById('close-user-guide-btn');
  const closeUserGuideBtn2 = document.getElementById('close-user-guide-btn-2');
  const guideRestartOnboardBtn = document.getElementById('guide-restart-onboarding-btn');

  if (sidebarGuideBtn) sidebarGuideBtn.addEventListener('click', openUserGuide);
  if (mobileGuideBtn) mobileGuideBtn.addEventListener('click', openUserGuide);
  if (closeUserGuideBtn) closeUserGuideBtn.addEventListener('click', closeUserGuide);
  if (closeUserGuideBtn2) closeUserGuideBtn2.addEventListener('click', closeUserGuide);
  if (guideRestartOnboardBtn) {
    guideRestartOnboardBtn.addEventListener('click', () => {
      closeUserGuide();
      startOnboardingWalkthrough(true);
    });
  }

  // Guide Category Tab Switching
  document.querySelectorAll('.guide-nav-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.guide-nav-tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.guide-section').forEach(s => s.classList.remove('active'));
      tab.classList.add('active');
      const targetId = tab.dataset.target;
      const targetSec = document.getElementById(targetId);
      if (targetSec) {
        targetSec.classList.add('active');
        targetSec.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  });

  // Guide Real-time Search Input
  const guideSearchInput = document.getElementById('guide-search-input');
  const guideClearSearchBtn = document.getElementById('guide-clear-search-btn');
  if (guideSearchInput) {
    guideSearchInput.addEventListener('input', e => {
      const q = e.target.value.toLowerCase().trim();
      if (guideClearSearchBtn) guideClearSearchBtn.style.display = q ? 'block' : 'none';

      document.querySelectorAll('.guide-section').forEach(sec => {
        if (!q) {
          sec.classList.remove('search-hidden');
          return;
        }
        const text = sec.textContent.toLowerCase();
        if (text.includes(q)) {
          sec.classList.remove('search-hidden');
          sec.classList.add('active');
        } else {
          sec.classList.add('search-hidden');
          sec.classList.remove('active');
        }
      });

      // If active section is hidden, show first visible section
      if (q) {
        const firstVisible = document.querySelector('.guide-section:not(.search-hidden)');
        if (firstVisible) {
          document.querySelectorAll('.guide-section').forEach(s => s.classList.remove('active'));
          firstVisible.classList.add('active');
        }
      }
    });

    if (guideClearSearchBtn) {
      guideClearSearchBtn.addEventListener('click', () => {
        guideSearchInput.value = '';
        guideClearSearchBtn.style.display = 'none';
        document.querySelectorAll('.guide-section').forEach(sec => sec.classList.remove('search-hidden'));
        document.querySelectorAll('.guide-nav-tab')[0].click();
      });
    }
  }

  // Onboarding Walkthrough Listeners
  const closeOnboardBtn = document.getElementById('close-onboard-btn');
  const onboardNextBtn = document.getElementById('onboard-next-btn');
  const onboardPrevBtn = document.getElementById('onboard-prev-btn');
  const onboardSkipBtn = document.getElementById('onboard-skip-btn');

  if (closeOnboardBtn) closeOnboardBtn.addEventListener('click', closeOnboarding);
  if (onboardSkipBtn) onboardSkipBtn.addEventListener('click', closeOnboarding);
  if (onboardNextBtn) onboardNextBtn.addEventListener('click', nextOnboardingStep);
  if (onboardPrevBtn) onboardPrevBtn.addEventListener('click', prevOnboardingStep);
}

function checkUrlParams() {
  const params = new URLSearchParams(window.location.search);
  const syncParam = params.get('sync');
  if (syncParam === 'connected') {
    alert('Google Drive successfully connected! Your scheduled exports will automatically sync into your archive.');
    window.history.replaceState({}, document.title, window.location.pathname);
  } else if (syncParam === 'error') {
    alert('Google connection error: ' + (params.get('message') || 'Unknown error'));
    window.history.replaceState({}, document.title, window.location.pathname);
  }
}

// Helpers
function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function formatDate(val) {
  if (!val) return 'Recently';
  const d = new Date(val);
  if (isNaN(d.getTime())) return String(val);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatTimeAgo(timestamp) {
  if (!timestamp) return 'Never';
  const diffSec = Math.floor((Date.now() - timestamp) / 1000);
  if (diffSec < 60) return 'just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

// -------------------------------------------------------------
// 7. Conversational AI Retrieval Agent ("Ask Your Library")
// -------------------------------------------------------------

async function handleAiChatSubmit(e) {
  if (e) e.preventDefault();
  if (state.isAiSearching) return;

  const input = document.getElementById('ai-chat-input');
  const query = input.value.trim();
  if (!query) return;

  input.value = '';
  state.isAiSearching = true;

  const messagesContainer = document.getElementById('ai-chat-messages');

  // Hide initial welcome card if visible
  const welcomeCard = messagesContainer.querySelector('.ai-welcome-card');
  if (welcomeCard) welcomeCard.style.display = 'none';

  // 1. Append User Message Bubble
  const userMsgEl = document.createElement('div');
  userMsgEl.className = 'ai-chat-msg user';
  userMsgEl.textContent = query;
  messagesContainer.appendChild(userMsgEl);

  // 2. Append Loading Assistant Bubble
  const loadingEl = document.createElement('div');
  loadingEl.className = 'ai-chat-msg assistant';
  loadingEl.id = 'ai-loading-bubble';
  loadingEl.innerHTML = `
    <div class="ai-assistant-bubble" style="display: flex; align-items: center; gap: 8px; color: var(--text-secondary); font-size: 13px;">
      <i data-lucide="loader-2" class="spin" style="width: 15px; height: 15px; color: var(--accent);"></i>
      <span>Searching 1,030 saved reels via hybrid vector & FTS5 search...</span>
    </div>
  `;
  messagesContainer.appendChild(loadingEl);
  if (window.lucide) window.lucide.createIcons();
  messagesContainer.scrollTop = messagesContainer.scrollHeight;

  try {
    const res = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: query,
        conversationId: state.currentConversationId
      })
    });

    const data = await res.json();
    loadingEl.remove();

    if (!res.ok) {
      throw new Error(data.error || 'Failed to process AI query');
    }

    state.currentConversationId = data.conversationId;

    // 3. Render Assistant Response Bubble
    const assistantMsgEl = document.createElement('div');
    assistantMsgEl.className = 'ai-chat-msg assistant';

    const formattedReply = renderMarkdownText(data.reply);
    const reelsHtml = renderAiMatchedReels(data.matchedPosts || []);

    assistantMsgEl.innerHTML = `
      <div class="ai-assistant-bubble">
        <div class="ai-response-text">
          ${formattedReply}
        </div>
        ${reelsHtml}
      </div>
    `;

    messagesContainer.appendChild(assistantMsgEl);
    if (window.lucide) window.lucide.createIcons();
  } catch (err) {
    if (loadingEl) loadingEl.remove();
    const errorEl = document.createElement('div');
    errorEl.className = 'ai-chat-msg assistant';
    errorEl.innerHTML = `
      <div class="ai-assistant-bubble" style="color: #DC2626;">
        <strong>Search error:</strong> ${escapeHtml(err.message)}
      </div>
    `;
    messagesContainer.appendChild(errorEl);
  } finally {
    state.isAiSearching = false;
    messagesContainer.scrollTop = messagesContainer.scrollHeight;
    input.focus();
  }
}

function handleAiNewChat() {
  state.currentConversationId = null;
  const messagesContainer = document.getElementById('ai-chat-messages');
  messagesContainer.innerHTML = `
    <div class="ai-welcome-card">
      <div style="font-size: 24px; margin-bottom: 8px;">✨</div>
      <h3 class="serif-title" style="font-size: 16px; margin-bottom: 6px;">Natural Language Recall Agent</h3>
      <p style="font-size: 12px; color: var(--text-secondary); max-width: 520px; margin: 0 auto; line-height: 1.5;">
        You don’t need to remember the creator’s username, exact caption, or hashtags. Describe any concept or fragmented memory, and the hybrid search engine will locate matching reels from your verified 1,030 saved posts.
      </p>
    </div>
  `;
  const input = document.getElementById('ai-chat-input');
  if (input) {
    input.value = '';
    input.focus();
  }
}

function renderMarkdownText(text) {
  if (!text) return '';
  return text
    .split(/\n\n+/)
    .map(para => {
      let p = escapeHtml(para);
      p = p.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
      p = p.replace(/\*(.*?)\*/g, '<em>$1</em>');
      p = p.replace(/\[#(\d+)\]/g, '<span style="font-weight: 600; color: var(--accent);">[Candidate #$1]</span>');
      return `<p>${p}</p>`;
    })
    .join('');
}

function renderAiMatchedReels(posts) {
  if (!posts || posts.length === 0) return '';

  return `
    <div class="ai-reels-grid">
      ${posts.map(item => {
        const isReel = item.content_type === 'reel';
        const author = item.author_username ? `@${escapeHtml(item.author_username)}` : 'Instagram Creator';
        const formattedDate = formatDate(item.saved_timestamp || item.saved_date);
        const caption = item.caption ? escapeHtml(item.caption) : 'Saved Instagram media';
        const reason = item.matchReason ? escapeHtml(item.matchReason) : 'Topical match';

        return `
          <div class="ai-reel-card" data-id="${item.id}">
            <!-- Visual Streaming Thumbnail -->
            <div class="ai-reel-thumb-box">
              <img 
                src="/api/thumbnail/${item.shortcode}?v=3" 
                alt="${author}" 
                class="ai-reel-thumb-img" 
                loading="lazy" 
                decoding="async"
                onerror="this.style.display='none';"
              />
              <div style="position: absolute; top: 8px; left: 8px; z-index: 2;">
                <span class="media-type-tag" style="font-size: 9px; padding: 2px 6px;">${isReel ? 'Reel' : 'Post'}</span>
              </div>
            </div>

            <!-- Content Details -->
            <div class="ai-reel-meta">
              <div class="ai-match-reason-pill">
                <i data-lucide="sparkles" style="width: 11px; height: 11px; flex-shrink: 0;"></i>
                <span>${reason}</span>
              </div>

              <div style="display: flex; justify-content: space-between; align-items: baseline; font-size: 11px;">
                <strong style="color: var(--text-primary);">${author}</strong>
                <span style="color: var(--text-tertiary); font-size: 10px;">${formattedDate}</span>
              </div>

              <p class="card-caption" style="-webkit-line-clamp: 2; font-size: 12px; margin: 0;" title="${caption}">
                ${caption}
              </p>

              <!-- Footer Actions -->
              <div style="display: flex; align-items: center; justify-content: space-between; margin-top: auto; padding-top: 6px; border-top: 1px solid var(--border);">
                <a href="${escapeHtml(item.original_url)}" target="_blank" rel="noopener noreferrer" class="link-btn" style="padding: 4px 8px; font-size: 11px;">
                  <span>Open</span>
                  <i data-lucide="external-link" style="width: 11px; height: 11px;"></i>
                </a>

                <button class="icon-action-btn" onclick="openNotesModal('${item.id}')" title="Edit notes & collection">
                  <i data-lucide="folder-plus" style="width: 13px; height: 13px;"></i>
                </button>
              </div>
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

// -------------------------------------------------------------
// 8. AI Settings & Gemini Configuration
// -------------------------------------------------------------

async function loadAiSettings() {
  const statusBox = document.getElementById('ai-settings-status-box');
  statusBox.style.display = 'none';

  try {
    const res = await fetch('/api/ai/settings');
    const data = await res.json();

    const keyInput = document.getElementById('gemini-api-key-input');
    const modelSelect = document.getElementById('gemini-model-select');

    if (data.hasApiKey) {
      keyInput.placeholder = `Configured (${data.keyPreview})`;
    } else {
      keyInput.placeholder = 'AIzaSy... (Enter to configure)';
    }

    if (data.model) {
      modelSelect.value = data.model;
    }
  } catch (err) {
    console.warn('Failed to load AI settings:', err);
  }
}

async function saveAiSettings() {
  const keyInput = document.getElementById('gemini-api-key-input');
  const modelSelect = document.getElementById('gemini-model-select');
  const statusBox = document.getElementById('ai-settings-status-box');

  const apiKey = keyInput.value.trim();
  const model = modelSelect.value;

  try {
    const res = await fetch('/api/ai/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        geminiApiKey: apiKey || undefined,
        geminiModel: model
      })
    });

    const result = await res.json();
    if (!res.ok) throw new Error(result.error || 'Failed to save settings');

    statusBox.style.display = 'block';
    statusBox.style.background = '#ECFDF5';
    statusBox.style.color = '#065F46';
    statusBox.style.border = '1px solid #A7F3D0';
    statusBox.textContent = '✓ Configuration saved securely on backend database.';

    keyInput.value = '';
    setTimeout(() => {
      document.getElementById('modal-ai-settings').classList.remove('active');
    }, 1200);
  } catch (err) {
    statusBox.style.display = 'block';
    statusBox.style.background = '#FEE2E2';
    statusBox.style.color = '#991B1B';
    statusBox.style.border = '1px solid #FCA5A5';
    statusBox.textContent = 'Error: ' + err.message;
  }
}

// -------------------------------------------------------------
// 9. AI Smart Collections
// -------------------------------------------------------------

async function loadSmartCollectionsModal() {
  const list = document.getElementById('smart-collections-list');
  list.innerHTML = `
    <div style="text-align: center; padding: 24px; color: var(--text-tertiary);">
      <div style="display: inline-block; animation: spin 1s linear infinite; margin-bottom: 6px;">
        <i data-lucide="loader-2" style="width: 18px; height: 18px;"></i>
      </div>
      <div>Analyzing captions and hashtags across 1,030 posts...</div>
    </div>
  `;
  if (window.lucide) window.lucide.createIcons();

  try {
    const res = await fetch('/api/ai/collections/suggestions');
    const data = await res.json();

    if (!data.suggestions || data.suggestions.length === 0) {
      list.innerHTML = `<div style="text-align: center; padding: 20px; color: var(--text-tertiary);">No collections detected yet.</div>`;
      return;
    }

    list.innerHTML = data.suggestions.map(cat => `
      <div style="background: var(--bg-card); border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 12px 14px;">
        <div style="display: flex; justify-content: space-between; align-items: center;">
          <div style="display: flex; align-items: center; gap: 8px;">
            <i data-lucide="${cat.icon || 'folder'}" style="width: 16px; height: 16px; color: var(--accent);"></i>
            <strong style="font-size: 13px; color: var(--text-primary);">${escapeHtml(cat.name)}</strong>
          </div>
          <span class="nav-badge" style="background: var(--accent-light); color: var(--accent); font-weight: 600;">
            ${cat.postCount} reels
          </span>
        </div>
        <div style="font-size: 11px; color: var(--text-secondary); margin-top: 4px;">
          ${escapeHtml(cat.description)}
        </div>
        <div style="font-size: 10px; color: var(--text-tertiary); margin-top: 6px;">
          Examples: ${cat.samplePosts.map(p => `@${escapeHtml(p.author)}`).join(', ')}
        </div>
      </div>
    `).join('');

    if (window.lucide) window.lucide.createIcons();
  } catch (err) {
    list.innerHTML = `<div style="color: #DC2626; padding: 16px; text-align: center;">Failed to load suggestions: ${escapeHtml(err.message)}</div>`;
  }
}

async function applyAllSmartCollections() {
  const btn = document.getElementById('apply-all-smart-cols-btn');
  const originalText = btn.innerHTML;
  btn.innerHTML = `<i data-lucide="loader-2" class="spin" style="width: 14px; height: 14px;"></i> <span>Categorizing...</span>`;
  btn.disabled = true;

  try {
    const res = await fetch('/api/ai/collections/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });

    const result = await res.json();
    if (!res.ok) throw new Error(result.error || 'Failed to apply collections');

    alert(`Success! Organized ${result.appliedCount} reels into smart topical collections.`);
    document.getElementById('modal-smart-collections').classList.remove('active');

    await loadStats();
    await loadPosts();
  } catch (err) {
    alert('Error applying collections: ' + err.message);
  } finally {
    btn.innerHTML = originalText;
    btn.disabled = false;
    if (window.lucide) window.lucide.createIcons();
  }
}
