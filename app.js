/**
 * InstaSaved Vault - Main JavaScript Application
 * Client-side gallery, category filtering, localStorage DB, and Gemini AI integration
 */

// Initial Seed Data (ensures it works instantly even when opened directly via file://)
const DEFAULT_REELS = [
  {
    id: "reel-1",
    title: "Lazygit - Terminal UI for Git Commands",
    category: "GitHub Repos",
    original_url: "https://www.instagram.com/reel/C3_sample1/",
    github_url: "https://github.com/jesseduffield/lazygit",
    tags: ["Git", "Go", "CLI", "Developer Tools"],
    summary: "A fast, keyboard-driven terminal UI for git that lets you stage individual lines, resolve merge conflicts, and manage branches visually.",
    commands: "brew install lazygit\nlazygit",
    saved_date: "2026-11-15"
  },
  {
    id: "reel-2",
    title: "Ollama - Run LLMs Locally on Your Machine",
    category: "AI & ML Tools",
    original_url: "https://www.instagram.com/reel/C3_sample2/",
    github_url: "https://github.com/ollama/ollama",
    tags: ["AI", "LLM", "Local AI", "Python", "Llama 3"],
    summary: "Run open-source large language models (Llama 3, Mistral, DeepSeek) completely offline on macOS, Windows, and Linux with a single command.",
    commands: "ollama run llama3",
    saved_date: "2026-11-18"
  },
  {
    id: "reel-3",
    title: "FastAPI Full-Stack Starter Template",
    category: "Coding Projects",
    original_url: "https://www.instagram.com/reel/C3_sample3/",
    github_url: "https://github.com/tiangolo/full-stack-fastapi-template",
    tags: ["Python", "FastAPI", "React", "PostgreSQL", "Docker"],
    summary: "Production-ready full-stack boilerplate with FastAPI backend, React frontend, Celery task queue, PostgreSQL, automatic OpenAPI docs, and Docker compose.",
    commands: "git clone https://github.com/tiangolo/full-stack-fastapi-template",
    saved_date: "2026-11-20"
  },
  {
    id: "reel-4",
    title: "Shadcn/UI - Beautifully Designed Components",
    category: "Web Dev",
    original_url: "https://www.instagram.com/reel/C3_sample4/",
    github_url: "https://github.com/shadcn-ui/ui",
    tags: ["React", "Next.js", "Tailwind CSS", "UI/UX"],
    summary: "Accessible, customizable component library built on Radix UI and Tailwind CSS that you copy-paste directly into your project code.",
    commands: "npx shadcn@latest init",
    saved_date: "2026-11-22"
  },
  {
    id: "reel-5",
    title: "Plotext - Plot Data in Pure Python Terminal",
    category: "GitHub Repos",
    original_url: "https://www.instagram.com/reel/C3_sample5/",
    github_url: "https://github.com/piccolomo/plotext",
    tags: ["Python", "CLI", "Data Science", "Charts"],
    summary: "Python library that lets you plot scatter plots, bar charts, line graphs, and histograms directly in your shell or terminal window without any GUI dependencies.",
    commands: "pip install plotext",
    saved_date: "2026-11-24"
  },
  {
    id: "reel-6",
    title: "Hoppscotch - Open-Source Postman Alternative",
    category: "DevOps & Tools",
    original_url: "https://www.instagram.com/reel/C3_sample6/",
    github_url: "https://github.com/hoppscotch/hoppscotch",
    tags: ["API", "REST", "GraphQL", "Websocket", "OpenSource"],
    summary: "Lightweight, ultra-fast web-based API testing tool supporting REST, GraphQL, and WebSockets. Privacy-first and run locally or in-browser.",
    commands: "docker run -p 3000:3000 hoppscotch/hoppscotch",
    saved_date: "2026-11-26"
  }
];

// App State
let reels = [];
let currentCategory = "All";
let searchQuery = "";
let geminiApiKey = localStorage.getItem("instasaved_gemini_key") || "";
let geminiModel = localStorage.getItem("instasaved_gemini_model") || "gemini-3.8-flash-lite";

// DOM Elements
const galleryGrid = document.getElementById("gallery-grid");
const emptyState = document.getElementById("empty-state");
const searchInput = document.getElementById("search-input");
const clearSearchBtn = document.getElementById("clear-search-btn");
const categoryTabsContainer = document.getElementById("category-tabs-container");

// Modals & Drawers
const reelModal = document.getElementById("reel-modal");
const reelForm = document.getElementById("reel-form");
const openAddModalBtn = document.getElementById("open-add-reel-modal");
const emptyAddBtn = document.getElementById("empty-add-btn");
const closeModalBtn = document.getElementById("close-modal-btn");
const cancelModalBtn = document.getElementById("cancel-modal-btn");
const autoAiBtn = document.getElementById("auto-ai-btn");

const aiChatDrawer = document.getElementById("ai-chat-drawer");
const openAiChatBtn = document.getElementById("open-ai-chat-btn");
const closeAiChatBtn = document.getElementById("close-ai-chat-btn");
const aiChatForm = document.getElementById("ai-chat-form");
const aiChatInput = document.getElementById("ai-chat-input");
const aiChatMessages = document.getElementById("ai-chat-messages");

const settingsModal = document.getElementById("settings-modal");
const openSettingsBtn = document.getElementById("open-settings-modal");
const closeSettingsBtn = document.getElementById("close-settings-btn");
const geminiApiKeyInput = document.getElementById("gemini-api-key-input");
const geminiModelSelect = document.getElementById("gemini-model-select");
const saveSettingsBtn = document.getElementById("save-settings-btn");
const exportJsonBtn = document.getElementById("export-json-btn");
const importJsonFile = document.getElementById("import-json-file");
const resetDataBtn = document.getElementById("reset-data-btn");

// Init App
function initApp() {
  loadReelsData();
  setupEventListeners();
  renderGallery();
  updateCategoryCounts();
  if (window.lucide) window.lucide.createIcons();
}

// 1. Data Management
function loadReelsData() {
  const stored = localStorage.getItem("instasaved_vault_reels");
  if (stored) {
    try {
      reels = JSON.parse(stored);
    } catch (e) {
      reels = [...DEFAULT_REELS];
    }
  } else {
    reels = [...DEFAULT_REELS];
    saveReelsData();
  }
}

function saveReelsData() {
  localStorage.setItem("instasaved_vault_reels", JSON.stringify(reels));
  updateCategoryCounts();
}

// 2. Render Gallery Cards
function renderGallery() {
  const filtered = reels.filter(reel => {
    const matchCategory = (currentCategory === "All") || (reel.category === currentCategory);
    if (!matchCategory) return false;

    if (!searchQuery.trim()) return true;
    const query = searchQuery.toLowerCase();
    const matchTitle = reel.title?.toLowerCase().includes(query);
    const matchSummary = reel.summary?.toLowerCase().includes(query);
    const matchTags = reel.tags?.some(tag => tag.toLowerCase().includes(query));
    const matchGithub = reel.github_url?.toLowerCase().includes(query);
    const matchCommands = reel.commands?.toLowerCase().includes(query);

    return matchTitle || matchSummary || matchTags || matchGithub || matchCommands;
  });

  if (filtered.length === 0) {
    galleryGrid.innerHTML = "";
    emptyState.classList.remove("hidden");
    emptyState.classList.add("flex");
  } else {
    emptyState.classList.add("hidden");
    emptyState.classList.remove("flex");

    galleryGrid.innerHTML = filtered.map(reel => {
      const badgeClass = getBadgeClass(reel.category);
      const tagsHtml = (reel.tags || []).map(t => 
        `<span class="text-[10px] px-2 py-0.5 rounded-md bg-gray-800 text-gray-400 border border-gray-700/50">#${escapeHtml(t)}</span>`
      ).join("");

      return `
        <div class="reel-card glass-panel rounded-2xl p-5 flex flex-col justify-between relative overflow-hidden group">
          <!-- Top Row: Category & Actions -->
          <div>
            <div class="flex items-center justify-between gap-2 mb-3">
              <span class="text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${badgeClass}">
                ${escapeHtml(reel.category)}
              </span>
              <div class="flex items-center gap-1 opacity-80 group-hover:opacity-100 transition">
                <button onclick="editReel('${reel.id}')" class="p-1.5 text-gray-400 hover:text-white rounded-lg hover:bg-gray-800 transition" title="Edit">
                  <i data-lucide="pencil" class="w-3.5 h-3.5"></i>
                </button>
                <button onclick="deleteReel('${reel.id}')" class="p-1.5 text-gray-400 hover:text-red-400 rounded-lg hover:bg-gray-800 transition" title="Delete">
                  <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                </button>
              </div>
            </div>

            <!-- Title -->
            <h3 class="font-bold text-sm text-white mb-2 leading-snug group-hover:text-indigo-300 transition-colors">
              ${escapeHtml(reel.title)}
            </h3>

            <!-- Summary -->
            <p class="text-xs text-gray-300 mb-3.5 leading-relaxed line-clamp-3">
              ${escapeHtml(reel.summary || "No description provided.")}
            </p>

            <!-- Optional Terminal Command -->
            ${reel.commands ? `
              <div class="code-command rounded-lg p-2.5 text-[11px] text-gray-300 mb-3.5 flex items-center justify-between">
                <code class="truncate pr-2">${escapeHtml(reel.commands)}</code>
                <button onclick="copyToClipboard('${escapeHtml(reel.commands)}', this)" class="text-gray-400 hover:text-white transition shrink-0" title="Copy command">
                  <i data-lucide="copy" class="w-3.5 h-3.5"></i>
                </button>
              </div>
            ` : ""}

            <!-- Tags -->
            <div class="flex flex-wrap gap-1.5 mb-4">
              ${tagsHtml}
            </div>
          </div>

          <!-- Bottom Action Buttons -->
          <div class="pt-3 border-t border-gray-800/80 flex items-center justify-between gap-2 text-xs">
            <!-- GitHub Button (if exists) -->
            ${reel.github_url ? `
              <a href="${escapeHtml(reel.github_url)}" target="_blank" rel="noopener noreferrer" class="flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-yellow-500/10 hover:bg-yellow-500/20 text-yellow-300 border border-yellow-500/30 font-medium transition">
                <i data-lucide="github" class="w-3.5 h-3.5"></i>
                <span>Open Repo</span>
              </a>
            ` : `
              <span class="text-[11px] text-gray-500 italic">No repo link</span>
            `}

            <!-- Reel Link Button -->
            <a href="${escapeHtml(reel.original_url)}" target="_blank" rel="noopener noreferrer" class="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 border border-indigo-500/30 font-medium transition">
              <i data-lucide="external-link" class="w-3.5 h-3.5"></i>
              <span>Reel</span>
            </a>
          </div>
        </div>
      `;
    }).join("");
  }

  if (window.lucide) window.lucide.createIcons();
}

function getBadgeClass(category) {
  switch (category) {
    case "GitHub Repos": return "badge-github";
    case "Coding Projects": return "badge-coding";
    case "AI & ML Tools": return "badge-ai";
    case "Web Dev": return "badge-web";
    case "DevOps & Tools": return "badge-devops";
    default: return "badge-other";
  }
}

// 3. Update Filter and Counters
function updateCategoryCounts() {
  const counts = {
    All: reels.length,
    "GitHub Repos": 0,
    "Coding Projects": 0,
    "AI & ML Tools": 0,
    "Web Dev": 0,
    "DevOps & Tools": 0,
    Other: 0
  };

  reels.forEach(r => {
    if (counts[r.category] !== undefined) {
      counts[r.category]++;
    } else {
      counts.Other++;
    }
  });

  document.getElementById("stat-total").textContent = counts.All;
  document.getElementById("stat-repos").textContent = counts["GitHub Repos"];
  document.getElementById("stat-ai").textContent = counts["AI & ML Tools"];

  document.getElementById("count-all").textContent = counts.All;
  document.getElementById("count-github").textContent = counts["GitHub Repos"];
  document.getElementById("count-coding").textContent = counts["Coding Projects"];
  document.getElementById("count-ai").textContent = counts["AI & ML Tools"];
  document.getElementById("count-web").textContent = counts["Web Dev"];
  document.getElementById("count-devops").textContent = counts["DevOps & Tools"];
  document.getElementById("count-other").textContent = counts.Other;
}

// 4. Setup Event Listeners
function setupEventListeners() {
  // Category tabs
  categoryTabsContainer.addEventListener("click", e => {
    const btn = e.target.closest(".category-tab");
    if (!btn) return;
    document.querySelectorAll(".category-tab").forEach(t => {
      t.classList.remove("active", "bg-indigo-600", "text-white");
      t.classList.add("bg-gray-900/80", "text-gray-300");
    });
    btn.classList.add("active", "bg-indigo-600", "text-white");
    btn.classList.remove("bg-gray-900/80", "text-gray-300");
    currentCategory = btn.dataset.category;
    renderGallery();
  });

  // Search input
  searchInput.addEventListener("input", e => {
    searchQuery = e.target.value;
    clearSearchBtn.classList.toggle("hidden", !searchQuery);
    renderGallery();
  });

  clearSearchBtn.addEventListener("click", () => {
    searchInput.value = "";
    searchQuery = "";
    clearSearchBtn.classList.add("hidden");
    renderGallery();
  });

  // Modal Toggles: Add Reel
  const openModal = () => {
    document.getElementById("modal-title").innerHTML = `<i data-lucide="plus-circle" class="w-5 h-5 text-indigo-400"></i> Add Instagram Reel`;
    reelForm.reset();
    document.getElementById("reel-id").value = "";
    reelModal.classList.remove("hidden");
    if (window.lucide) window.lucide.createIcons();
  };
  openAddModalBtn.addEventListener("click", openModal);
  emptyAddBtn.addEventListener("click", openModal);
  closeModalBtn.addEventListener("click", () => reelModal.classList.add("hidden"));
  cancelModalBtn.addEventListener("click", () => reelModal.classList.add("hidden"));

  // Form Submit: Save Reel
  reelForm.addEventListener("submit", e => {
    e.preventDefault();
    const id = document.getElementById("reel-id").value || "reel-" + Date.now();
    const originalUrl = document.getElementById("form-url").value.trim();
    const title = document.getElementById("form-title").value.trim();
    const category = document.getElementById("form-category").value;
    const githubUrl = document.getElementById("form-github").value.trim();
    const tags = document.getElementById("form-tags").value.split(",").map(t => t.trim()).filter(Boolean);
    const commands = document.getElementById("form-commands").value.trim();
    const summary = document.getElementById("form-summary").value.trim();

    const existingIndex = reels.findIndex(r => r.id === id);
    const reelObj = {
      id,
      title,
      category,
      original_url: originalUrl,
      github_url: githubUrl,
      tags,
      commands,
      summary,
      saved_date: new Date().toISOString().split("T")[0]
    };

    if (existingIndex >= 0) {
      reels[existingIndex] = reelObj;
      showToast("Reel updated successfully!");
    } else {
      reels.unshift(reelObj);
      showToast("New Reel added to your Vault!");
    }

    saveReelsData();
    renderGallery();
    reelModal.classList.add("hidden");
  });

  // Auto-Categorize with Gemini
  autoAiBtn.addEventListener("click", handleAutoAiCategorize);

  // AI Assistant Drawer
  openAiChatBtn.addEventListener("click", () => {
    aiChatDrawer.classList.remove("translate-x-full");
    document.getElementById("ai-chat-input").focus();
  });
  closeAiChatBtn.addEventListener("click", () => {
    aiChatDrawer.classList.add("translate-x-full");
  });
  aiChatForm.addEventListener("submit", handleAiChatSubmit);

  // Quick Prompt Chips
  document.querySelectorAll(".ai-prompt-chip").forEach(chip => {
    chip.addEventListener("click", () => {
      aiChatInput.value = chip.textContent.trim();
      aiChatForm.dispatchEvent(new Event("submit"));
    });
  });

  // Settings Modal
  openSettingsBtn.addEventListener("click", () => {
    geminiApiKeyInput.value = geminiApiKey;
    if (geminiModelSelect) geminiModelSelect.value = geminiModel;
    settingsModal.classList.remove("hidden");
  });
  closeSettingsBtn.addEventListener("click", () => settingsModal.classList.add("hidden"));
  saveSettingsBtn.addEventListener("click", () => {
    geminiApiKey = geminiApiKeyInput.value.trim();
    if (geminiModelSelect) {
      geminiModel = geminiModelSelect.value;
      localStorage.setItem("instasaved_gemini_model", geminiModel);
    }
    localStorage.setItem("instasaved_gemini_key", geminiApiKey);
    settingsModal.classList.add("hidden");
    showToast("Settings and API key saved!");
  });

  // Export JSON
  exportJsonBtn.addEventListener("click", () => {
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(reels, null, 2));
    const dlAnchorElem = document.createElement("a");
    dlAnchorElem.setAttribute("href", dataStr);
    dlAnchorElem.setAttribute("download", `instasaved_vault_${new Date().toISOString().slice(0,10)}.json`);
    dlAnchorElem.click();
    showToast("Reels exported to JSON file!");
  });

  // Import JSON
  importJsonFile.addEventListener("change", handleImportJson);

  // Reset Data
  resetDataBtn.addEventListener("click", () => {
    if (confirm("Reset gallery to the default demo reels? This will overwrite your current list.")) {
      reels = [...DEFAULT_REELS];
      saveReelsData();
      renderGallery();
      settingsModal.classList.add("hidden");
      showToast("Reset to demo data!");
    }
  });
}

// 5. Actions: Edit & Delete
window.editReel = function(id) {
  const reel = reels.find(r => r.id === id);
  if (!reel) return;
  document.getElementById("modal-title").innerHTML = `<i data-lucide="pencil" class="w-5 h-5 text-indigo-400"></i> Edit Reel`;
  document.getElementById("reel-id").value = reel.id;
  document.getElementById("form-url").value = reel.original_url || "";
  document.getElementById("form-title").value = reel.title || "";
  document.getElementById("form-category").value = reel.category || "Other";
  document.getElementById("form-github").value = reel.github_url || "";
  document.getElementById("form-tags").value = (reel.tags || []).join(", ");
  document.getElementById("form-commands").value = reel.commands || "";
  document.getElementById("form-summary").value = reel.summary || "";
  reelModal.classList.remove("hidden");
  if (window.lucide) window.lucide.createIcons();
};

window.deleteReel = function(id) {
  if (confirm("Are you sure you want to remove this reel from your vault?")) {
    reels = reels.filter(r => r.id !== id);
    saveReelsData();
    renderGallery();
    showToast("Reel removed from vault.");
  }
};

window.copyToClipboard = function(text, btn) {
  navigator.clipboard.writeText(text).then(() => {
    showToast("Command copied to clipboard!");
  });
};

// 6. Robust Gemini API Helper with Auto-Fallback on High Demand / 503 / 429
async function callGeminiGenerate(prompt, statusCallback = null) {
  const candidateModels = [
    geminiModel,
    "gemini-3.8-flash-lite",
    "gemini-3.8-flash",
    "gemini-2.0-flash",
    "gemini-1.5-flash"
  ];
  // Deduplicate preserving preference order
  const modelsToTry = [...new Set(candidateModels.filter(Boolean))];

  let lastError = null;

  for (let i = 0; i < modelsToTry.length; i++) {
    const currentModel = modelsToTry[i];
    try {
      if (statusCallback && i > 0) {
        statusCallback(`Model busy. Auto-switching to ${currentModel}...`);
      }

      const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${currentModel}:generateContent?key=${geminiApiKey}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }]
        })
      });

      if (!response.ok) {
        let errMsg = `HTTP ${response.status}`;
        try {
          const errData = await response.json();
          errMsg = errData.error?.message || errMsg;
        } catch (_) {}

        // Check for temporary capacity, high demand, rate limit or model unavailable
        const isTemporary = response.status === 503 || 
                            response.status === 429 || 
                            response.status === 404 ||
                            errMsg.toLowerCase().includes("high demand") || 
                            errMsg.toLowerCase().includes("quota") ||
                            errMsg.toLowerCase().includes("unavailable") ||
                            errMsg.toLowerCase().includes("spikes in demand");

        if (isTemporary && i < modelsToTry.length - 1) {
          console.warn(`[Gemini API] ${currentModel} returned: ${errMsg}. Trying fallback ${modelsToTry[i+1]}...`);
          lastError = new Error(`${currentModel}: ${errMsg}`);
          await new Promise(r => setTimeout(r, 350));
          continue;
        }

        throw new Error(errMsg);
      }

      const data = await response.json();
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) throw new Error("Empty response received from Gemini.");
      return { text, modelUsed: currentModel };
    } catch (err) {
      lastError = err;
      if (i < modelsToTry.length - 1) {
        continue;
      }
    }
  }

  throw lastError || new Error("All Gemini models are temporarily experiencing high demand. Please try again in a few moments.");
}

// 7. Gemini AI Assistant Q&A
async function handleAiChatSubmit(e) {
  e.preventDefault();
  const query = aiChatInput.value.trim();
  if (!query) return;

  // Add User Message
  appendChatMessage("user", query);
  aiChatInput.value = "";

  // Check API Key
  if (!geminiApiKey) {
    appendChatMessage("ai", `⚠️ **Gemini API Key Required**\nPlease click the **⚙️ Settings** icon in the top header and enter your free Google Gemini API key to enable AI search.`);
    return;
  }

  // Add Loading State
  const loadingId = "loading-" + Date.now();
  appendChatMessage("ai", `<div class="flex items-center gap-2"><div class="animate-spin w-3 h-3 border-2 border-purple-500 border-t-transparent rounded-full"></div> Searching your saved reels vault...</div>`, loadingId);

  try {
    const prompt = `You are an AI assistant for the user's personal Instagram Saved Reels Vault.
The user has saved a collection of programming, tech, and developer reels.
Here is the user's saved reels database in JSON format:
${JSON.stringify(reels, null, 2)}

User Question: "${query}"

Instructions:
1. Search through the saved reels above to see if any match the user's inquiry (check project names, categories, GitHub repos, tech tags, and summaries).
2. If matching reels are found:
   - Identify them by title and category.
   - Mention the GitHub repository link if available (make it a markdown link [repo](url)).
   - Provide a brief summary and commands/instructions mentioned in the reel.
3. If no exact match is found, clearly state that no reel in their saved vault matches, but suggest related tech or keywords from their collection if applicable.
4. Keep the tone helpful, direct, and concise with clean markdown formatting.`;

    const { text, modelUsed } = await callGeminiGenerate(prompt, (status) => {
      const loadingElem = document.getElementById(loadingId);
      if (loadingElem) {
        loadingElem.innerHTML = `<div class="flex items-center gap-2 text-yellow-300"><div class="animate-spin w-3 h-3 border-2 border-yellow-400 border-t-transparent rounded-full"></div> ${escapeHtml(status)}</div>`;
      }
    });

    const loadingElem = document.getElementById(loadingId);
    if (loadingElem) {
      loadingElem.innerHTML = marked.parse(text) + `<div class="text-[10px] text-gray-500 mt-2 font-mono flex items-center gap-1"><span class="w-1.5 h-1.5 rounded-full bg-emerald-400"></span> Generated via ${escapeHtml(modelUsed)}</div>`;
    }
  } catch (error) {
    const loadingElem = document.getElementById(loadingId);
    if (loadingElem) {
      loadingElem.innerHTML = `<span class="text-red-400">Error: ${escapeHtml(error.message)}</span><p class="text-[11px] text-gray-400 mt-1.5">Tip: You can switch model in <b>⚙️ Settings</b> to <code>gemini-3.8-flash-lite</code>.</p>`;
    }
  }
}

function appendChatMessage(sender, htmlContent, customId = null) {
  const isUser = sender === "user";
  const msgWrapper = document.createElement("div");
  msgWrapper.className = `flex items-start gap-2.5 ${isUser ? "justify-end" : ""}`;

  if (isUser) {
    msgWrapper.innerHTML = `
      <div class="bg-indigo-600 text-white rounded-2xl rounded-tr-sm p-3 text-xs shadow-sm max-w-[85%] leading-relaxed">
        ${escapeHtml(htmlContent)}
      </div>
      <div class="w-7 h-7 rounded-lg bg-indigo-500/30 text-indigo-300 border border-indigo-500/30 flex items-center justify-center shrink-0 mt-0.5">
        <i data-lucide="user" class="w-3.5 h-3.5"></i>
      </div>
    `;
  } else {
    msgWrapper.innerHTML = `
      <div class="w-7 h-7 rounded-lg bg-purple-600/30 text-purple-400 border border-purple-500/30 flex items-center justify-center shrink-0 mt-0.5">
        <i data-lucide="sparkles" class="w-3.5 h-3.5"></i>
      </div>
      <div id="${customId || ''}" class="bg-gray-800/90 border border-gray-700/70 rounded-2xl rounded-tl-sm p-3.5 text-xs text-gray-200 ai-chat-bubble shadow-sm leading-relaxed max-w-[85%]">
        ${htmlContent}
      </div>
    `;
  }

  aiChatMessages.appendChild(msgWrapper);
  aiChatMessages.scrollTop = aiChatMessages.scrollHeight;
  if (window.lucide) window.lucide.createIcons();
}

// 8. Auto-Categorize with Gemini AI
async function handleAutoAiCategorize() {
  if (!geminiApiKey) {
    alert("Please set your Google Gemini API Key in the Settings (⚙️) first!");
    return;
  }

  const titleVal = document.getElementById("form-title").value.trim();
  const summaryVal = document.getElementById("form-summary").value.trim();
  const urlVal = document.getElementById("form-url").value.trim();

  if (!titleVal && !summaryVal) {
    alert("Please enter at least a project title, reel link, or brief note so Gemini can analyze it.");
    return;
  }

  const btn = autoAiBtn;
  const originalHtml = btn.innerHTML;
  btn.innerHTML = `<span class="animate-spin inline-block mr-1">⌛</span> Analyzing with AI...`;
  btn.disabled = true;

  try {
    const prompt = `Analyze this Instagram reel info about a coding project/tool:
URL: "${urlVal}"
Input text / Notes: "${titleVal} - ${summaryVal}"

Output a JSON object with:
{
  "title": "Clean concise project title",
  "category": "One of: GitHub Repos, Coding Projects, AI & ML Tools, Web Dev, DevOps & Tools, Other",
  "github_url": "best guess GitHub URL if it's a known project or blank string",
  "tags": ["array", "of", "3-5", "tech", "tags"],
  "commands": "install or clone command if known or blank",
  "summary": "2-3 sentence clear explanation of what this tool/project is and why it is useful"
}
Output ONLY valid raw JSON with no markdown wrapping.`;

    const { text } = await callGeminiGenerate(prompt, (status) => {
      btn.innerHTML = `<span class="animate-spin inline-block mr-1">⌛</span> ${escapeHtml(status)}`;
    });

    let cleaned = text.replace(/```json/g, "").replace(/```/g, "").trim();
    const parsed = JSON.parse(cleaned);

    if (parsed.title) document.getElementById("form-title").value = parsed.title;
    if (parsed.category) document.getElementById("form-category").value = parsed.category;
    if (parsed.github_url) document.getElementById("form-github").value = parsed.github_url;
    if (parsed.tags && Array.isArray(parsed.tags)) document.getElementById("form-tags").value = parsed.tags.join(", ");
    if (parsed.commands) document.getElementById("form-commands").value = parsed.commands;
    if (parsed.summary) document.getElementById("form-summary").value = parsed.summary;

    showToast("Auto-categorized by Gemini!");
  } catch (err) {
    alert("Could not auto-categorize: " + err.message);
  } finally {
    btn.innerHTML = originalHtml;
    btn.disabled = false;
  }
}

// 9. Import JSON (Supports custom vault JSON and Instagram's official saved_posts.json)
function handleImportJson(e) {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = function(event) {
    try {
      const parsed = JSON.parse(event.target.result);
      let importedReels = [];

      // Check if this is an Instagram official export (saved_posts.json)
      if (parsed.saved_saved_media || Array.isArray(parsed)) {
        const rawItems = parsed.saved_saved_media || parsed;
        importedReels = rawItems.map((item, idx) => {
          if (item.title && item.category) {
            // It's already in our vault format
            return item;
          }
          // Instagram export format
          const href = item.string_list_data?.[0]?.href || item.href || "";
          return {
            id: "ig-" + Date.now() + "-" + idx,
            title: item.title || "Instagram Saved Reel #" + (idx + 1),
            category: "Other",
            original_url: href,
            github_url: "",
            tags: ["Instagram"],
            commands: "",
            summary: "Imported from Instagram saved posts export.",
            saved_date: new Date().toISOString().split("T")[0]
          };
        });
      }

      if (importedReels.length > 0) {
        // Merge or replace
        reels = [...importedReels, ...reels.filter(r => !importedReels.some(ir => ir.id === r.id))];
        saveReelsData();
        renderGallery();
        settingsModal.classList.add("hidden");
        showToast(`Successfully imported ${importedReels.length} reels!`);
      } else {
        alert("No valid reel items found in this JSON file.");
      }
    } catch (err) {
      alert("Error reading JSON file: " + err.message);
    }
  };
  reader.readAsText(file);
}

// 9. Toast Notification Helper
function showToast(message) {
  const toast = document.getElementById("toast");
  const toastMsg = document.getElementById("toast-msg");
  toastMsg.textContent = message;
  toast.classList.remove("translate-y-20", "opacity-0");
  setTimeout(() => {
    toast.classList.add("translate-y-20", "opacity-0");
  }, 3200);
}

function escapeHtml(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

// Start application
window.addEventListener("DOMContentLoaded", initApp);
