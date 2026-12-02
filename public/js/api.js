const API_BASE = '/api/v1';

async function request(path, options = {}) {
  const headers = {
    'X-Requested-With': 'XMLHttpRequest',
    ...(options.headers || {})
  };

  if (options.body && !(options.body instanceof FormData) && !(options.body instanceof Blob) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    credentials: 'same-origin',
    headers
  });

  const contentType = response.headers.get('content-type') || '';
  const payload = contentType.includes('application/json') ? await response.json() : null;

  if (!response.ok) {
    const message = payload?.error?.message || `Request failed (${response.status})`;
    const error = new Error(message);
    error.status = response.status;
    error.code = payload?.error?.code;
    throw error;
  }

  return payload;
}

export function uploadSingleWithProgress(file, folderId, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_BASE}/files/upload`);
    xhr.withCredentials = true;
    xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');

    xhr.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    });

    xhr.addEventListener('load', () => {
      try {
        const data = JSON.parse(xhr.responseText || '{}');
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(data);
        } else {
          reject(new Error(data?.error?.message || `Upload failed (${xhr.status})`));
        }
      } catch {
        reject(new Error(`Upload failed (${xhr.status})`));
      }
    });

    xhr.addEventListener('error', () => reject(new Error('Network error during file upload.')));

    const formData = new FormData();
    if (folderId) formData.append('folderId', folderId);
    formData.append('files', file);
    xhr.send(formData);
  });
}

export async function uploadChunkedFile(file, folderId, onProgress) {
  const chunkSize = 2 * 1024 * 1024; // 2 MB chunks
  const session = await request('/files/uploads/init', {
    method: 'POST',
    body: JSON.stringify({
      folderId: folderId || null,
      filename: file.name,
      mimeType: file.type || 'application/octet-stream',
      totalSize: file.size,
      chunkSize
    })
  });

  try {
    for (let i = 0; i < session.totalChunks; i++) {
      const start = i * session.chunkSize;
      const end = Math.min(start + session.chunkSize, file.size);
      const chunkBlob = file.slice(start, end);

      const formData = new FormData();
      formData.append('chunk', chunkBlob, `chunk_${i}`);

      await request(`/files/uploads/${session.uploadId}/chunks/${i}`, {
        method: 'PUT',
        body: formData
      });

      if (onProgress) {
        onProgress(Math.round(((i + 1) / session.totalChunks) * 100));
      }
    }

    const completed = await request(`/files/uploads/${session.uploadId}/complete`, {
      method: 'POST'
    });
    return {
      uploaded: [completed.file],
      duplicates: completed.duplicateDetected
        ? [{ uploadedFileId: completed.file.id, uploadedFileName: completed.file.name, matches: completed.duplicateDetected }]
        : []
    };
  } catch (err) {
    await request(`/files/uploads/${session.uploadId}`, { method: 'DELETE' }).catch(() => {});
    throw err;
  }
}

export const api = {
  // Auth
  register: (data) => request('/auth/register', { method: 'POST', body: JSON.stringify(data) }),
  login: (data) => request('/auth/login', { method: 'POST', body: JSON.stringify(data) }),
  logout: () => request('/auth/logout', { method: 'POST' }),
  me: () => request('/auth/me'),
  updateProfile: (data) => request('/auth/profile', { method: 'PATCH', body: JSON.stringify(data) }),
  changePassword: (data) => request('/auth/change-password', { method: 'POST', body: JSON.stringify(data) }),
  forgotPassword: (email) => request('/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }) }),
  resetPassword: (data) => request('/auth/reset-password', { method: 'POST', body: JSON.stringify(data) }),
  listSessions: () => request('/auth/sessions'),
  revokeSession: (id) => request(`/auth/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  deleteAccount: (password) => request('/auth/account', { method: 'DELETE', body: JSON.stringify({ password }) }),

  // Folders
  listFolders: (params = {}) => {
    const qs = new URLSearchParams();
    if (params.parentId) qs.set('parentId', params.parentId);
    if (params.trashed) qs.set('trashed', 'true');
    if (params.all) qs.set('all', 'true');
    return request(`/folders?${qs.toString()}`);
  },
  createFolder: (data) => request('/folders', { method: 'POST', body: JSON.stringify(data) }),
  getBreadcrumbs: (id) => request(`/folders/${encodeURIComponent(id)}/breadcrumbs`),
  renameOrMoveFolder: (id, data) => request(`/folders/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(data) }),
  trashFolder: (id, permanent = false) => request(`/folders/${encodeURIComponent(id)}${permanent ? '?permanent=true' : ''}`, { method: 'DELETE' }),
  restoreFolder: (id) => request(`/folders/${encodeURIComponent(id)}/restore`, { method: 'POST' }),

  // Files
  listFiles: (params = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([key, val]) => {
      if (val !== null && val !== undefined && val !== '') {
        qs.set(key, String(val));
      }
    });
    return request(`/files?${qs.toString()}`);
  },
  renameOrMoveFile: (id, data) => request(`/files/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(data) }),
  trashFile: (id, permanent = false) => request(`/files/${encodeURIComponent(id)}${permanent ? '?permanent=true' : ''}`, { method: 'DELETE' }),
  restoreFile: (id) => request(`/files/${encodeURIComponent(id)}/restore`, { method: 'POST' }),
  emptyTrash: () => request('/files/trash/empty', { method: 'POST' }),
  listVersions: (id) => request(`/files/${encodeURIComponent(id)}/versions`),
  uploadNewVersion: (id, file) => {
    const fd = new FormData();
    fd.append('file', file);
    return request(`/files/${encodeURIComponent(id)}/versions`, { method: 'POST', body: fd });
  },
  restoreVersion: (id, version) => request(`/files/${encodeURIComponent(id)}/versions/${version}/restore`, { method: 'POST' }),
  listDuplicates: () => request('/files/duplicates'),

  // Shares
  listShares: () => request('/shares'),
  createShare: (data) => request('/shares', { method: 'POST', body: JSON.stringify(data) }),
  updateSharePermission: (id, permission) => request(`/shares/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ permission }) }),
  revokeShare: (id) => request(`/shares/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  getPublicShare: (token) => request(`/shares/public/${encodeURIComponent(token)}`),
  fetchPublicShareBlob: async (token, { password = '', mode = 'preview' } = {}) => {
    const response = await fetch(`${API_BASE}/shares/public/${encodeURIComponent(token)}/content`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({ password, mode })
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      throw new Error(payload?.error?.message || `Failed to load shared content (${response.status})`);
    }
    return response.blob();
  },

  // Analytics & Admin
  getAnalytics: () => request('/analytics'),
  getAdminOverview: () => request('/analytics/admin/overview'),
  updateUserQuota: (userId, data) => request(`/analytics/admin/users/${encodeURIComponent(userId)}/quota`, { method: 'PATCH', body: JSON.stringify(data) })
};
