/**
 * Google Drive Integration Module
 * Handles:
 * - Google OAuth 2.0 Code Flow & Refresh Token Management
 * - Minimal scope authorization (drive.readonly & userinfo.email)
 * - Automatic detection of Instagram export archives in Google Drive
 * - Direct stream download and sync pipeline
 * - Disconnect and token revocation
 */

const { db } = require('./db');

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const GOOGLE_DRIVE_API = 'https://www.googleapis.com/drive/v3';

// Scopes required:
// Note on scopes: Meta's scheduled export uploads files directly into the user's Drive.
// Since our application did not create the file, 'drive.file' cannot read it.
// Therefore 'https://www.googleapis.com/auth/drive.readonly' is the minimal legitimate scope.
const SCOPES = [
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/userinfo.email'
];

/**
 * Generates OAuth 2.0 Authorization URL
 */
function getGoogleAuthUrl(clientId, redirectUri, state = 'default-user') {
  if (!clientId || !redirectUri) {
    throw new Error('Google Client ID and Redirect URI must be configured.');
  }

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPES.join(' '),
    access_type: 'offline', // Requests refresh_token
    prompt: 'consent',      // Ensures refresh_token is returned
    state: state
  });

  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

/**
 * Exchanges authorization code for tokens
 */
async function exchangeCodeForTokens(code, clientId, clientSecret, redirectUri) {
  const params = new URLSearchParams({
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code'
  });

  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString()
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Token exchange failed (${res.status}): ${errText}`);
  }

  const data = await res.json();
  const tokenExpiry = Date.now() + ((data.expires_in || 3600) * 1000);

  // Fetch user email for display
  let userEmail = '';
  try {
    const userInfoRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${data.access_token}` }
    });
    if (userInfoRes.ok) {
      const userInfo = await userInfoRes.json();
      userEmail = userInfo.email || '';
    }
  } catch (err) {
    console.warn('Could not fetch Google user info:', err.message);
  }

  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    token_expiry: tokenExpiry,
    scope: data.scope,
    email: userEmail
  };
}

/**
 * Retrieves a valid access token for a user, automatically refreshing if expired
 */
async function getValidAccessToken(userId, clientId, clientSecret) {
  const authRow = db.prepare(`SELECT * FROM google_auth WHERE user_id = ?`).get(userId);
  if (!authRow || !authRow.refresh_token) {
    throw new Error('Google Drive account is not connected.');
  }

  // If token is still valid (with 60-second buffer), return it
  if (authRow.access_token && authRow.token_expiry > Date.now() + 60000) {
    return authRow.access_token;
  }

  // Refresh token
  const params = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: authRow.refresh_token,
    grant_type: 'refresh_token'
  });

  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString()
  });

  if (!res.ok) {
    const errText = await res.text();
    // Mark authorization as expired if refresh token was revoked
    db.prepare(`
      UPDATE google_auth 
      SET sync_status = 'expired', error_message = ?, updated_at = ?
      WHERE user_id = ?
    `).run('Google authorization expired or was revoked. Please reconnect.', Date.now(), userId);

    throw new Error(`Failed to refresh Google token (${res.status}): ${errText}`);
  }

  const data = await res.json();
  const newExpiry = Date.now() + ((data.expires_in || 3600) * 1000);
  const newAccessToken = data.access_token;

  db.prepare(`
    UPDATE google_auth 
    SET access_token = ?, token_expiry = ?, sync_status = 'idle', error_message = NULL, updated_at = ?
    WHERE user_id = ?
  `).run(newAccessToken, newExpiry, Date.now(), userId);

  return newAccessToken;
}

/**
 * Searches Google Drive for newly received Instagram export files
 */
async function searchInstagramExports(accessToken, targetFolderId = null) {
  // Query only binary archive files (ZIP or JSON), strictly excluding Google Docs/Sheets/Slides/Folders
  let q = "trashed = false and not mimeType contains 'application/vnd.google-apps' and (mimeType = 'application/zip' or mimeType = 'application/x-zip-compressed' or mimeType = 'application/json' or name contains '.zip' or name contains '.json') and (name contains 'instagram' or name contains 'saved')";
  if (targetFolderId) {
    q += ` and '${targetFolderId}' in parents`;
  }

  const queryParams = new URLSearchParams({
    q: q,
    fields: 'files(id, name, mimeType, size, createdTime, modifiedTime)',
    orderBy: 'createdTime desc',
    pageSize: '25'
  });

  const res = await fetch(`${GOOGLE_DRIVE_API}/files?${queryParams.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Failed to query Google Drive files (${res.status}): ${errText}`);
  }

  const data = await res.json();
  return (data.files || []).filter(f => !f.mimeType || !f.mimeType.includes('application/vnd.google-apps'));
}

/**
 * Downloads a file from Google Drive as a Buffer
 */
async function downloadDriveFile(accessToken, fileId) {
  const res = await fetch(`${GOOGLE_DRIVE_API}/files/${fileId}?alt=media`, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Failed to download file ${fileId} (${res.status}): ${errText}`);
  }

  const arrayBuffer = await res.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

/**
 * Disconnects and revokes Google Drive access
 */
async function disconnectGoogleDrive(userId) {
  const authRow = db.prepare(`SELECT refresh_token FROM google_auth WHERE user_id = ?`).get(userId);
  if (authRow && authRow.refresh_token) {
    try {
      await fetch(`${GOOGLE_REVOKE_URL}?token=${authRow.refresh_token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
      });
    } catch (e) {
      console.warn('Could not revoke token with Google:', e.message);
    }
  }

  db.prepare(`DELETE FROM google_auth WHERE user_id = ?`).run(userId);
}

module.exports = {
  getGoogleAuthUrl,
  exchangeCodeForTokens,
  getValidAccessToken,
  searchInstagramExports,
  downloadDriveFile,
  disconnectGoogleDrive
};
