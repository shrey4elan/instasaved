# Meta Data Portability & Direct Destination Investigation

## 1. Executive Summary

Meta's **Data Portability API** and **Portability Transfer Program** represent Meta's compliance with data portability frameworks (such as EU GDPR Article 20 and Digital Markets Act, alongside voluntary global rollouts).

Currently, Instagram's consumer Accounts Center lists a curated set of external transfer destinations:
* **Google Drive**
* **Dropbox**
* **Box** (business accounts)

This document investigates whether and how our platform (`InstaSaved`) could graduate from using Google Drive as an intermediary to becoming an **official direct transfer destination listed inside Instagram's Accounts Center**.

---

## 2. Developer Eligibility & Meta Programs

To interface with Meta's automated data transfers without third-party cloud storage intermediaries, two potential pathways exist within the Meta Developer platform:

### Pathway A: Direct Data Portability API (Server-to-Server)
* **API Documentation**: Meta for Developers — *User Data Portability API* (`https://developers.facebook.com/docs/development/data-portability`)
* **Developer Requirements**:
  1. **Verified Business Account**: Meta Business Manager account with formal legal entity verification (D-U-N-S number, certificate of incorporation).
  2. **App Review & Permission Approval**: Specific review for data portability permissions (`user_data_portability_instagram`).
  3. **Data Protection Assessment (DPA)**: Annual compliance audit demonstrating SOC 2 or ISO 27001 compliance, AES-256 data encryption at rest, TLS 1.3 in transit, and documented data retention/deletion lifecycles.
* **Current Limitation**: In initial phases, Meta has restricted direct programmatic batch pull access primarily to users downloading their own data through Meta's download portal, opening direct APIs selectively to enterprise partners under the Data Transfer Project (DTP).

### Pathway B: Becoming an Official Transfer Destination (DTP / Meta Portability Partner)
* **Framework**: Meta participates in the open-source **Data Transfer Project (DTP)** (now organized under the *Data Transfer Initiative* at `https://dtinit.org/`).
* **Requirements to become a Destination Provider**:
  1. Implement DTP standard data model adapters (Data Portability Data Models for media and saved links).
  2. Implement OAuth 2.0 PKCE Authorization Server that Meta's Accounts Center can redirect users to when authorizing the destination.
  3. Implement webhook / ingest endpoint capable of receiving multi-gigabyte chunked signed S3/GCS download streams from Meta's backend.
  4. Pass Meta's third-party vendor security assessment and contractual agreement.

---

## 3. Supported Data Categories

Within Meta's Data Portability specification, Instagram data is divided into distinct modular scopes:
* `saved_content` (Saved posts, reels, audio, and collections) — **Our Target Scope**
* `media_content` (Posts, stories, reels authored by the user)
* `messages` (Direct message threads and media)
* `comments_and_likes` (Engagement history)
* `profile_information` (Bio, followers, following)

For `InstaSaved`, requesting only `saved_content` aligns strictly with the principle of data minimization.

---

## 4. Regional Availability & Regulatory Frameworks

| Region | Portability Level | Supported Export Frequencies | Direct Cloud Destinations |
|---|---|---|---|
| **India** | Verified Active | Daily, Weekly, Monthly, Yearly (Up to 3-Year Schedule) | Google Drive, Dropbox |
| **European Union (EU/EEA)** | Full DMA Compliance | Daily Continuous Transfer API | Google Drive, Dropbox, DTI Partners |
| **United States** | Active | Daily, Weekly, Monthly, Yearly | Google Drive, Dropbox |
| **Rest of World** | Active Rollout | Periodic schedules (up to 3 years) | Google Drive |

---

## 5. Feasibility Verdict & Recommended Roadmap

### Immediate Term (Current Production Architecture):
* **Recommended & Optimal Path**: The **Instagram $\to$ Google Drive $\to$ InstaSaved Backend** pipeline is by far the most resilient, friction-free, and legally compliant method available today.
* **Why**: It requires zero Meta enterprise contracts, zero user credential collection, functions globally without regional restrictions, and leverages Meta's verified 3-year automated export schedule to Google Drive.

### Long Term (Direct Destination Partnership):
* Once `InstaSaved` achieves production scale, apply through the **Data Transfer Initiative (dtinit.org)** and Meta Developer Partner Portal for onboarding as an authorized transfer partner.
