# 🏛️ InstaSaved Archive — Sand Editorial Platform

A fully functional, automated Instagram saved-content management platform featuring a warm, premium **Sand Editorial** interface inspired by Notion, COS, Muji, and Kinfolk.

Users continue using Instagram normally on their mobile phones. Whenever they bookmark a reel, photo, video, or carousel post with Instagram's native **Save** button, the content is automatically archived into their personal digital museum via scheduled export and Google Drive synchronization.

---

## 🌾 Sand Editorial Design System

Strictly avoids generic AI-slop (no neon gradients, glowing buttons, floating shapes, or excessive whitespace). Instead, it adopts a timeless, museum-grade aesthetic:

| Surface | Hex Code | Purpose |
|---|---|---|
| **Main Background** | `#F5F0E6` | Warm oat/linen archival canvas |
| **Secondary Background** | `#E8DFD0` | Muted taupe/sand for sidebars and panels |
| **Card Background** | `#FAF7F2` | Off-white parchment content cards |
| **Primary Text** | `#292620` | Deep espresso for headlines and body text |
| **Secondary Text** | `#70685C` | Warm stone for metadata, dates, and labels |
| **Accent Colour** | `#9A7B56` | Refined camel/terracotta for active states and links |
| **Border Tone** | `#DDD4C6` | Subtle warm clay dividers and borders |

---

## ⚡ Core Automated Architecture

```text
Instagram App (User taps Save)
      │
      ▼
Meta Scheduled Data Export (Daily JSON export scheduled for 3 years)
      │
      ▼
User's Google Drive (Direct Meta export delivery)
      │
      ▼ (Google Drive API / OAuth 2.0 with minimal readonly scope)
InstaSaved Backend (Automatic background polling worker / Manual Sync Now)
      │
      ▼
Intelligent Export Parser (ZIP archives, JSON files, nested schemas, deduplication)
      │
      ▼
SQLite Database (High-throughput WAL mode, full indexing, transaction safety)
      │
      ▼
Sand Editorial Library (Responsive desktop sidebar + mobile-first bottom nav)
```

---

## 🚀 Getting Started

### 1. Prerequisites
* **Node.js** v20+ or v24+ (Node 24 with native `node:sqlite` recommended).
* **Google Cloud Project** with Google Drive API enabled (for automated synchronization).

### 2. Installation
```powershell
cd D:\instasaved
npm install
```

### 3. Environment Configuration
Copy `.env.example` to `.env`:
```powershell
cp .env.example .env
```
Open `.env` and fill in your Google OAuth credentials:
```env
PORT=3000
GOOGLE_CLIENT_ID=your_google_client_id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=your_google_client_secret
GOOGLE_REDIRECT_URI=http://localhost:3000/api/auth/google/callback
SYNC_INTERVAL_MINUTES=60
```

### 4. Run the Platform
```powershell
npm start
```
Visit **`http://localhost:3000`** in your browser.

---

## 🔐 Google Cloud Console Configuration Guide

1. Go to the [Google Cloud Console](https://console.cloud.google.com/).
2. Create a new project (e.g. `InstaSaved Archive`).
3. Under **APIs & Services → Library**, search for and enable **Google Drive API**.
4. Under **APIs & Services → OAuth consent screen**:
   * User Type: **External**.
   * App name: `InstaSaved Archive`.
   * Add test user: your personal Google account email.
5. Under **APIs & Services → Credentials**:
   * Click **Create Credentials → OAuth client ID**.
   * Application type: **Web application**.
   * Authorized redirect URIs: `http://localhost:3000/api/auth/google/callback`.
6. Copy the **Client ID** and **Client Secret** into your `.env` file.

---

## 📱 Meta Instagram Scheduled Export Setup (3-Year Duration)

To enable zero-friction synchronization:
1. Open Instagram on your mobile phone (or desktop).
2. Go to **Settings → Accounts Center → Your Information and Permissions → Download your information**.
3. Choose **Download or transfer information**.
4. Select your Instagram profile $\to$ choose **Specific types of information** $\to$ check **Saved**.
5. Destination: Choose **Transfer to destination → Google Drive**.
6. Set:
   * **Frequency**: `Daily`.
   * **Duration**: `3 years`.
   * **Date range**: `All time` (ensures complete historical content is imported).
   * **Format**: `JSON`.
7. Confirm. Meta will now automatically deliver your saved content archives directly to your Google Drive!

---

## 🧪 Automated Testing & Scale Benchmarks

The platform includes automated unit tests and a performance benchmark tool tested up to **50,000 saved posts**:

### Run Unit Tests:
```powershell
npm test
```
Verifies:
* Instagram URL normalization and shortcode extraction (`/reel/`, `/p/`, `/tv/`).
* Schema 1 parsing (`saved_saved_media` standard format).
* Schema 2 parsing (`saved_collections` with custom collection names).
* Nested ZIP archive parsing with directory traversal.
* Transactional ingestion, deduplication, and preservation of user notes & tags.

### Run Scale Benchmarks:
```powershell
npm run benchmark
```
**Verified Performance on Local Windows Machine:**
* **1,200 posts**: Ingested in **88.5 ms** (13,553 posts/sec throughput). Query latency: **0.36 ms**.
* **10,000 posts**: Ingested in **496.4 ms** (20,145 posts/sec throughput). Query latency: **1.32 ms**. Substring search latency: **5.78 ms**.

---

## 🛡️ Privacy & Security Disclosures

* **Zero Credentials Collected**: InstaSaved never asks for your Instagram password, username, or session cookies.
* **Minimal Scope**: Only requests `drive.readonly` to access export archives created by Meta, plus `userinfo.email` for account identification.
* **Local & Private**: All parsed media metadata and notes are stored locally in your SQLite database (`data/instasaved.db`). No third-party tracking.
* **Disconnect Anytime**: One-click disconnect immediately revokes OAuth tokens and stops background synchronization.

---

## 📄 License
ISC License. Built for personal data sovereignty and archival preservation.
