# 🎬 InstaSaved Vault — AI Reel Gallery & Memory

A lightweight, high-performance static web application (HTML, CSS, JavaScript) that organizes your saved Instagram reels into categorized cards (GitHub Repos, Coding Projects, AI Tools, etc.) and gives you an **AI Assistant** to remember, search, and recall any repo or project you've ever saved.

---

## 🚀 Features

* **Categorized Gallery**: Filter your saved reels with one click:
  * ⭐ **GitHub Repos** (direct links to repo, star badges, clone commands)
  * 💻 **Coding Projects** (full-stack templates, boilerplates, libraries)
  * 🤖 **AI & ML Tools** (local LLMs, vision models, prompt tools)
  * 🌐 **Web Dev** (UI component libraries, CSS tricks, frameworks)
  * ⚡ **DevOps & CLI** (terminal tools, Docker, shell scripts)
  * 📁 **Other** (general reels and tips)
* **🧠 AI Reel Memory (Gemini 3.8 Flash)**:
  * Chat with your vault: *"Did I save a reel with a GitHub repo for git commands?"*
  * Ask for specific technologies: *"Show me all Python terminal tools I saved."*
  * Powered directly in the browser via Google Gemini 3.8 Flash API (no backend server required).
* **✨ Auto-Fill with AI**:
  * When adding a new reel, click **Auto-fill with Gemini AI** to automatically extract the project title, category, tags, and summary.
* **💾 Zero Server Required & Data Portability**:
  * Saves to browser `localStorage` automatically.
  * **Export JSON**: Download your vault data anytime as a backup file.
  * **Import JSON**: Restore a backup or import Instagram's exported `saved_posts.json` archive directly.

---

## 📁 File Structure

```text
D:\instasaved\
├── index.html       # Modern responsive gallery interface
├── style.css        # Dark-mode styling, glassmorphism, and badge colors
├── app.js           # Gallery rendering, local storage, and Gemini API logic
├── reels.json       # Starter library with sample coding repos & projects
└── README.md        # This guide
```

---

## 💻 How to Run Locally

### Option 1: Direct Double Click
Simply double-click `index.html` in `D:\instasaved`. It will open in Chrome, Edge, or Firefox immediately!

### Option 2: Local Python Server (Recommended for testing)
Open PowerShell in `D:\instasaved` and run:
```powershell
cd D:\instasaved
python -m http.server 8000
```
Then visit `http://localhost:8000` in your browser.

---

## 🌐 How to Host on Any Free Platform ($0 Hosting)

Because this app consists purely of HTML, CSS, and JavaScript, you can host it for free forever with no server setup:

### 1. GitHub Pages
1. Create a free repository on GitHub (e.g. `instasaved-vault`).
2. Push or upload the files (`index.html`, `style.css`, `app.js`, `reels.json`) into the repository.
3. In the repo, go to **Settings → Pages** → select `Branch: main` → **Save**.
4. Your website is live at `https://<your-username>.github.io/instasaved-vault/`!

### 2. Netlify (Drag and Drop in 10 seconds)
1. Go to [Netlify Drop](https://app.netlify.com/drop).
2. Drag and drop the `D:\instasaved` folder directly into your browser.
3. Your site is instantly published on a live public URL!

### 3. Vercel or Cloudflare Pages
* Simply link your GitHub repository or use `npx vercel` / `npx wrangler pages deploy .` from your terminal.

---

## 🔑 Activating the AI Assistant

1. Get a free Gemini API key from [Google AI Studio](https://aistudio.google.com/app/apikey).
2. Open your InstaSaved Vault website.
3. Click the **⚙️ Settings** icon in the top header.
4. Paste your API key and click **Save Settings**.
5. Click **✨ Ask AI Assistant** and start asking questions about your saved reels!
