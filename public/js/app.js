import { api, uploadSingleWithProgress, uploadChunkedFile } from './api.js';
import {
  escapeHtml,
  formatBytes,
  formatDate,
  showToast,
  openModal,
  closeModal,
  confirmDialog,
  initClock,
  initThemeSwitcher,
  initScrollTopButton
} from './ui.js';

const state = {
  user: null,
  activeView: 'files',
  currentFolderId: null,
  searchQuery: '',
  category: 'all',
  sortBy: 'created_at',
  sortOrder: 'desc',
  page: 1,
  limit: 20,
  totalPages: 1
};

const CHUNK_THRESHOLD_BYTES = 5 * 1024 * 1024; // 5 MB

document.addEventListener('DOMContentLoaded', async () => {
  initClock();
  initThemeSwitcher();
  initScrollTopButton();
  initModalChrome();
  initHeaderMenus();
  initAuthForms();
  initWorkspaceControls();

  const shareToken = detectShareTokenFromLocation();
  if (shareToken) {
    await renderPublicSharePage(shareToken);
    return;
  }

  await bootstrapSession();
});

function detectShareTokenFromLocation() {
  const match = window.location.pathname.match(/^\/share\/([A-Za-z0-9_-]+)$/);
  if (match) return match[1];
  const params = new URLSearchParams(window.location.search);
  return params.get('share') || null;
}

function initModalChrome() {
  const closeBtn = document.getElementById('modal-close-btn');
  const backdrop = document.getElementById('modal-backdrop');
  if (closeBtn) closeBtn.addEventListener('click', closeModal);
  if (backdrop) {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal();
    });
  }
}

function initHeaderMenus() {
  const notifyTrigger = document.getElementById('notify-trigger');
  const notifyPanel = document.getElementById('notification-panel');
  const closeNotify = document.getElementById('close-notify-panel');
  const profileTrigger = document.getElementById('profile-trigger');
  const profileDropdown = document.getElementById('profile-dropdown');

  if (notifyTrigger && notifyPanel) {
    notifyTrigger.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = notifyPanel.classList.toggle('show');
      notifyTrigger.setAttribute('aria-expanded', String(open));
      if (profileDropdown) profileDropdown.classList.remove('show');
    });
  }
  if (closeNotify && notifyPanel) {
    closeNotify.addEventListener('click', () => notifyPanel.classList.remove('show'));
  }

  if (profileTrigger && profileDropdown) {
    profileTrigger.addEventListener('click', (e) => {
      e.stopPropagation();
      profileDropdown.classList.toggle('show');
      if (notifyPanel) notifyPanel.classList.remove('show');
    });
  }

  document.addEventListener('click', (e) => {
    if (notifyPanel && !notifyPanel.contains(e.target) && e.target !== notifyTrigger) {
      notifyPanel.classList.remove('show');
    }
    if (profileDropdown && !profileTrigger?.contains(e.target)) {
      profileDropdown.classList.remove('show');
    }
  });

  document.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (profileDropdown) profileDropdown.classList.remove('show');
      switchView(btn.dataset.nav);
    });
  });

  document.getElementById('profile-logout-btn')?.addEventListener('click', async () => {
    try {
      await api.logout();
      state.user = null;
      showToast('Signed out successfully.', 'success');
      showAuthView();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

async function bootstrapSession() {
  try {
    const data = await api.me();
    state.user = data.user;
    showWorkspaceView();
  } catch {
    showAuthView();
  }
}

function showAuthView() {
  document.getElementById('public-share-view').hidden = true;
  document.getElementById('auth-view').hidden = false;
  document.getElementById('workspace-shell').hidden = true;
  document.getElementById('workspace-nav').hidden = true;
  document.getElementById('auth-header-controls').hidden = true;
  document.getElementById('header-search-wrapper').hidden = true;
}

async function showWorkspaceView() {
  document.getElementById('public-share-view').hidden = true;
  document.getElementById('auth-view').hidden = true;
  document.getElementById('workspace-shell').hidden = false;
  document.getElementById('workspace-nav').hidden = false;
  document.getElementById('auth-header-controls').hidden = false;
  document.getElementById('header-search-wrapper').hidden = false;

  updateHeaderUser();
  await switchView('files');
}

function updateHeaderUser() {
  if (!state.user) return;
  const initials = state.user.name
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase() || 'U';

  document.getElementById('avatar-letters').textContent = initials;
  document.getElementById('display-user-name').textContent = state.user.name;
  document.getElementById('display-user-role').textContent = state.user.role;
  document.getElementById('nav-admin-li').hidden = state.user.role !== 'admin';

  updateQuotaStrip(state.user.storageUsedBytes, state.user.quotaBytes);
}

function updateQuotaStrip(usedBytes, quotaBytes) {
  const percent = quotaBytes > 0 ? Math.min(100, Math.round((usedBytes / quotaBytes) * 100)) : 0;
  document.getElementById('quota-summary-text').textContent =
    `${formatBytes(usedBytes)} of ${formatBytes(quotaBytes)} used`;
  document.getElementById('quota-percent-pill').textContent = `${percent}%`;
  document.getElementById('quota-progress-fill').style.width = `${percent}%`;
  document.getElementById('quota-progressbar').setAttribute('aria-valuenow', String(percent));
}

/* ==========================================================================
   AUTH FORMS
   ========================================================================== */
function initAuthForms() {
  const tabs = document.querySelectorAll('.auth-tab');
  const loginForm = document.getElementById('login-form');
  const registerForm = document.getElementById('register-form');
  const recoveryPanel = document.getElementById('recovery-panel');

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      tabs.forEach((t) => {
        t.classList.remove('active');
        t.setAttribute('aria-selected', 'false');
      });
      tab.classList.add('active');
      tab.setAttribute('aria-selected', 'true');

      const target = tab.dataset.authTab;
      loginForm.hidden = target !== 'login';
      registerForm.hidden = target !== 'register';
      recoveryPanel.hidden = target !== 'recovery';
    });
  });

  loginForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;
    try {
      const res = await api.login({ email, password });
      state.user = res.user;
      loginForm.reset();
      showToast(`Welcome back, ${res.user.name}!`, 'success');
      await showWorkspaceView();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  registerForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('reg-name').value.trim();
    const email = document.getElementById('reg-email').value.trim();
    const password = document.getElementById('reg-password').value;
    const confirmPassword = document.getElementById('reg-confirm-password').value;

    if (password !== confirmPassword) {
      showToast('Passwords do not match.', 'error');
      return;
    }

    try {
      const res = await api.register({ name, email, password });
      state.user = res.user;
      registerForm.reset();
      showToast('Account created and workspace initialized.', 'success');
      await showWorkspaceView();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('forgot-password-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('forgot-email').value.trim();
    const banner = document.getElementById('dev-recovery-banner');
    try {
      const res = await api.forgotPassword(email);
      showToast(res.message, 'info');
      if (res.recoveryToken) {
        banner.hidden = false;
        banner.innerHTML = `<strong>Development Recovery Token:</strong> <code>${escapeHtml(res.recoveryToken)}</code>`;
        document.getElementById('reset-token').value = res.recoveryToken;
      } else {
        banner.hidden = true;
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('reset-password-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const token = document.getElementById('reset-token').value.trim();
    const newPassword = document.getElementById('reset-new-password').value;
    try {
      const res = await api.resetPassword({ token, newPassword });
      showToast(res.message, 'success');
      document.querySelector('[data-auth-tab="login"]')?.click();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

/* ==========================================================================
   WORKSPACE NAVIGATION & DRIVE CONTROLS
   ========================================================================== */
function initWorkspaceControls() {
  document.querySelectorAll('.top-nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  let searchTimer = null;
  document.getElementById('global-search-input')?.addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.searchQuery = e.target.value.trim();
      state.page = 1;
      if (state.activeView !== 'files') {
        switchView('files');
      } else {
        loadDriveContents();
      }
    }, 250);
  });

  document.getElementById('filter-category')?.addEventListener('change', (e) => {
    state.category = e.target.value;
    state.page = 1;
    loadDriveContents();
  });

  document.getElementById('sort-files')?.addEventListener('change', (e) => {
    const [sortBy, sortOrder] = e.target.value.split(':');
    state.sortBy = sortBy;
    state.sortOrder = sortOrder;
    state.page = 1;
    loadDriveContents();
  });

  document.getElementById('btn-prev-page')?.addEventListener('click', () => {
    if (state.page > 1) {
      state.page -= 1;
      loadDriveContents();
    }
  });

  document.getElementById('btn-next-page')?.addEventListener('click', () => {
    if (state.page < state.totalPages) {
      state.page += 1;
      loadDriveContents();
    }
  });

  document.getElementById('btn-refresh-drive')?.addEventListener('click', loadDriveContents);
  document.getElementById('btn-refresh-shares')?.addEventListener('click', loadSharesView);
  document.getElementById('btn-refresh-analytics')?.addEventListener('click', loadAnalyticsView);
  document.getElementById('btn-new-folder')?.addEventListener('click', promptCreateFolder);

  // Multi-file picker & Drag-and-Drop
  const fileInput = document.getElementById('multi-file-input');
  fileInput?.addEventListener('change', () => {
    if (fileInput.files.length > 0) {
      handleFileUploads(Array.from(fileInput.files));
      fileInput.value = '';
    }
  });

  const dropZone = document.getElementById('drop-upload-zone');
  if (dropZone) {
    ['dragenter', 'dragover'].forEach((evt) => {
      dropZone.addEventListener(evt, (e) => {
        e.preventDefault();
        dropZone.classList.add('drag-over');
      });
    });
    ['dragleave', 'drop'].forEach((evt) => {
      dropZone.addEventListener(evt, (e) => {
        e.preventDefault();
        dropZone.classList.remove('drag-over');
      });
    });
    dropZone.addEventListener('drop', (e) => {
      const files = Array.from(e.dataTransfer?.files || []);
      if (files.length > 0) handleFileUploads(files);
    });
  }

  document.getElementById('btn-empty-trash')?.addEventListener('click', async () => {
    const ok = await confirmDialog(
      'Empty Recycle Bin',
      'Permanently delete all files and folders in the recycle bin? This cannot be undone.',
      'Empty Bin',
      true
    );
    if (!ok) return;
    try {
      const res = await api.emptyTrash();
      showToast(`Deleted ${res.deletedFiles} files and reclaimed ${formatBytes(res.reclaimedBytes)}.`, 'success');
      await refreshUserAndDrive();
      await loadTrashView();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  initAccountControls();
}

async function switchView(viewName) {
  state.activeView = viewName;
  document.querySelectorAll('.top-nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });
  document.querySelectorAll('.workspace-view').forEach((section) => {
    section.hidden = section.id !== `view-${viewName}`;
  });

  if (viewName === 'files') await loadDriveContents();
  else if (viewName === 'shares') await loadSharesView();
  else if (viewName === 'trash') await loadTrashView();
  else if (viewName === 'analytics') await loadAnalyticsView();
  else if (viewName === 'account') await loadAccountView();
  else if (viewName === 'admin') await loadAdminView();
}

async function refreshUserAndDrive() {
  const me = await api.me();
  state.user = me.user;
  updateHeaderUser();
  await loadDriveContents();
}

/* ==========================================================================
   UPLOAD WORKFLOW (STANDARD + CHUNKED LARGE FILES + PROGRESS)
   ========================================================================== */
async function handleFileUploads(files) {
  const listEl = document.getElementById('upload-progress-list');
  listEl.hidden = false;
  listEl.innerHTML = '';

  for (const file of files) {
    const itemEl = document.createElement('div');
    itemEl.className = 'upload-progress-item';
    itemEl.innerHTML = `
      <div style="display:flex;justify-content:space-between;margin-bottom:4px;">
        <strong>${escapeHtml(file.name)}</strong>
        <span class="upload-pct">0%</span>
      </div>
      <div class="progress-track" style="height:6px;">
        <div class="progress-fill" style="width:0%;"></div>
      </div>
    `;
    listEl.appendChild(itemEl);

    const pctEl = itemEl.querySelector('.upload-pct');
    const barEl = itemEl.querySelector('.progress-fill');
    const onProgress = (pct) => {
      pctEl.textContent = `${pct}%`;
      barEl.style.width = `${pct}%`;
    };

    try {
      const result = file.size > CHUNK_THRESHOLD_BYTES
        ? await uploadChunkedFile(file, state.currentFolderId, onProgress)
        : await uploadSingleWithProgress(file, state.currentFolderId, onProgress);

      onProgress(100);
      if (result.duplicates?.length > 0) {
        showToast(`Uploaded "${file.name}" (duplicate content detected of "${result.duplicates[0].matches.name}").`, 'warning');
      } else {
        showToast(`Uploaded "${file.name}".`, 'success');
      }
    } catch (err) {
      pctEl.textContent = 'Failed';
      pctEl.style.color = 'var(--danger)';
      showToast(`Upload failed for "${file.name}": ${err.message}`, 'error');
    }
  }

  await refreshUserAndDrive();
  setTimeout(() => {
    listEl.hidden = true;
    listEl.innerHTML = '';
  }, 2500);
}

/* ==========================================================================
   DRIVE EXPLORER: FOLDERS, FILES, PAGINATION, PREVIEW, VERSIONS, SHARING
   ========================================================================== */
async function loadDriveContents() {
  const tbody = document.getElementById('files-table-body');
  const foldersSection = document.getElementById('folders-section');
  const foldersGrid = document.getElementById('folders-grid');
  tbody.innerHTML = '<tr><td colspan="6" class="no-files-placeholder">Loading files...</td></tr>';

  try {
    const [folderRes, fileRes, crumbsRes] = await Promise.all([
      state.searchQuery ? Promise.resolve({ folders: [] }) : api.listFolders({ parentId: state.currentFolderId }),
      api.listFiles({
        folderId: state.currentFolderId,
        allFolders: state.searchQuery ? 'true' : 'false',
        search: state.searchQuery,
        category: state.category,
        sortBy: state.sortBy,
        sortOrder: state.sortOrder,
        page: state.page,
        limit: state.limit
      }),
      state.currentFolderId ? api.getBreadcrumbs(state.currentFolderId) : Promise.resolve({ breadcrumbs: [] })
    ]);

    renderBreadcrumbs(crumbsRes.breadcrumbs || []);
    renderFoldersGrid(folderRes.folders || [], foldersSection, foldersGrid);
    renderFilesTable(fileRes.items || [], fileRes.pagination);
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="6" class="no-files-placeholder">${escapeHtml(err.message)}</td></tr>`;
    showToast(err.message, 'error');
  }
}

function renderBreadcrumbs(breadcrumbs) {
  const container = document.getElementById('folder-breadcrumbs');
  container.innerHTML = '';

  const rootBtn = document.createElement('button');
  rootBtn.type = 'button';
  rootBtn.className = `breadcrumb-btn ${!state.currentFolderId ? 'active' : ''}`;
  rootBtn.textContent = 'Root';
  rootBtn.addEventListener('click', () => {
    state.currentFolderId = null;
    state.page = 1;
    loadDriveContents();
  });
  container.appendChild(rootBtn);

  breadcrumbs.forEach((crumb, idx) => {
    const sep = document.createElement('span');
    sep.textContent = '/';
    sep.className = 'muted-text';
    container.appendChild(sep);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `breadcrumb-btn ${idx === breadcrumbs.length - 1 ? 'active' : ''}`;
    btn.textContent = crumb.name;
    btn.addEventListener('click', () => {
      state.currentFolderId = crumb.id;
      state.page = 1;
      loadDriveContents();
    });
    container.appendChild(btn);
  });
}

function renderFoldersGrid(folders, section, grid) {
  grid.innerHTML = '';
  if (folders.length === 0) {
    section.hidden = true;
    return;
  }
  section.hidden = false;

  folders.forEach((folder) => {
    const card = document.createElement('div');
    card.className = 'folder-card';

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'folder-open-btn';
    openBtn.innerHTML = `<span aria-hidden="true">&#128193;</span> <span>${escapeHtml(folder.name)}</span>`;
    openBtn.addEventListener('click', () => {
      state.currentFolderId = folder.id;
      state.page = 1;
      loadDriveContents();
    });

    const actions = document.createElement('div');
    actions.className = 'folder-actions';

    const renameBtn = document.createElement('button');
    renameBtn.type = 'button';
    renameBtn.className = 'icon-btn';
    renameBtn.title = 'Rename folder';
    renameBtn.textContent = 'Rename';
    renameBtn.addEventListener('click', () => promptRenameFolder(folder));

    const trashBtn = document.createElement('button');
    trashBtn.type = 'button';
    trashBtn.className = 'icon-btn danger';
    trashBtn.title = 'Move folder to recycle bin';
    trashBtn.textContent = 'Trash';
    trashBtn.addEventListener('click', async () => {
      const ok = await confirmDialog('Move Folder to Trash', `Move "${folder.name}" and its contents to the recycle bin?`, 'Move to Trash', true);
      if (!ok) return;
      try {
        await api.trashFolder(folder.id);
        showToast(`Folder "${folder.name}" moved to recycle bin.`, 'success');
        await loadDriveContents();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    actions.append(renameBtn, trashBtn);
    card.append(openBtn, actions);
    grid.appendChild(card);
  });
}

function renderFilesTable(files, pagination) {
  const tbody = document.getElementById('files-table-body');
  const countLabel = document.getElementById('files-count-label');
  const paginationBar = document.getElementById('files-pagination');

  state.totalPages = pagination?.totalPages || 1;
  countLabel.textContent = `${pagination?.total ?? files.length} file(s)`;

  if ((pagination?.totalPages || 1) > 1) {
    paginationBar.hidden = false;
    document.getElementById('pagination-info').textContent = `Page ${pagination.page} of ${pagination.totalPages}`;
    document.getElementById('btn-prev-page').disabled = pagination.page <= 1;
    document.getElementById('btn-next-page').disabled = pagination.page >= pagination.totalPages;
  } else {
    paginationBar.hidden = true;
  }

  if (files.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="no-files-placeholder">No files found in this view. Upload a file above to get started.</td></tr>';
    return;
  }

  tbody.innerHTML = '';
  files.forEach((file) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><strong>${escapeHtml(file.name)}</strong></td>
      <td><span class="category-badge">${escapeHtml(file.category)}</span></td>
      <td>${escapeHtml(formatBytes(file.sizeBytes))}</td>
      <td>v${file.currentVersion}</td>
      <td>${escapeHtml(formatDate(file.createdAt))}</td>
      <td><div class="action-btn-row"></div></td>
    `;

    const actionsCell = tr.querySelector('.action-btn-row');
    actionsCell.append(
      makeActionBtn('Preview', () => openPreviewModal(file)),
      makeActionBtn('Download', () => triggerDownload(file)),
      makeActionBtn('Share', () => openShareModal(file)),
      makeActionBtn('Versions', () => openVersionsModal(file)),
      makeActionBtn('Rename/Move', () => openRenameMoveFileModal(file)),
      makeActionBtn('Trash', async () => {
        try {
          await api.trashFile(file.id);
          showToast(`"${file.name}" moved to recycle bin.`, 'success');
          await loadDriveContents();
        } catch (err) {
          showToast(err.message, 'error');
        }
      }, 'danger')
    );

    tbody.appendChild(tr);
  });
}

function makeActionBtn(label, onClick, variant = '') {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `icon-btn ${variant}`.trim();
  btn.textContent = label;
  btn.addEventListener('click', onClick);
  return btn;
}

function triggerDownload(file) {
  window.location.href = `/api/v1/files/${encodeURIComponent(file.id)}/download`;
}

function promptCreateFolder() {
  openModal('Create New Folder', (body, close) => {
    const form = document.createElement('form');
    form.className = 'stacked-form';
    form.innerHTML = `
      <div class="form-group">
        <label for="new-folder-name">Folder Name</label>
        <input type="text" id="new-folder-name" required maxlength="200" placeholder="e.g. Project Documents">
      </div>
      <button type="submit" class="btn-primary">Create Folder</button>
    `;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = form.querySelector('#new-folder-name').value.trim();
      try {
        await api.createFolder({ name, parentId: state.currentFolderId });
        close();
        showToast(`Folder "${name}" created.`, 'success');
        await loadDriveContents();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
    body.appendChild(form);
    form.querySelector('#new-folder-name').focus();
  });
}

function promptRenameFolder(folder) {
  openModal('Rename Folder', (body, close) => {
    const form = document.createElement('form');
    form.className = 'stacked-form';
    form.innerHTML = `
      <div class="form-group">
        <label for="rename-folder-input">Folder Name</label>
        <input type="text" id="rename-folder-input" required value="${escapeHtml(folder.name)}">
      </div>
      <button type="submit" class="btn-primary">Save Name</button>
    `;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = form.querySelector('#rename-folder-input').value.trim();
      try {
        await api.renameOrMoveFolder(folder.id, { name });
        close();
        showToast('Folder renamed.', 'success');
        await loadDriveContents();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
    body.appendChild(form);
  });
}

async function openRenameMoveFileModal(file) {
  const { folders } = await api.listFolders({ all: true });
  openModal(`Organize "${file.name}"`, (body, close) => {
    const form = document.createElement('form');
    form.className = 'stacked-form';
    const folderOptions = ['<option value="">Root Directory</option>']
      .concat(folders.map((f) => `<option value="${escapeHtml(f.id)}" ${f.id === file.folderId ? 'selected' : ''}>${escapeHtml(f.name)}</option>`))
      .join('');

    form.innerHTML = `
      <div class="form-group">
        <label for="edit-file-name">File Name</label>
        <input type="text" id="edit-file-name" required value="${escapeHtml(file.name)}">
      </div>
      <div class="form-group">
        <label for="edit-file-folder">Destination Folder</label>
        <select id="edit-file-folder">${folderOptions}</select>
      </div>
      <button type="submit" class="btn-primary">Save Changes</button>
    `;

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = form.querySelector('#edit-file-name').value.trim();
      const folderId = form.querySelector('#edit-file-folder').value || null;
      try {
        await api.renameOrMoveFile(file.id, { name, folderId });
        close();
        showToast('File updated.', 'success');
        await loadDriveContents();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
    body.appendChild(form);
  });
}

async function openPreviewModal(file) {
  const url = `/api/v1/files/${encodeURIComponent(file.id)}/download?inline=true`;
  openModal(`Preview: ${file.name}`, async (body) => {
    const frame = document.createElement('div');
    frame.className = 'preview-frame';
    frame.innerHTML = '<p class="no-files-placeholder">Loading preview...</p>';
    body.appendChild(frame);

    try {
      if (file.category === 'image' && file.extension !== '.svg') {
        frame.innerHTML = '';
        const img = document.createElement('img');
        img.src = url;
        img.alt = file.name;
        img.className = 'preview-media';
        frame.appendChild(img);
      } else if (file.extension === '.pdf') {
        frame.innerHTML = '';
        const iframe = document.createElement('iframe');
        iframe.src = url;
        iframe.style.width = '100%';
        iframe.style.height = '65vh';
        iframe.style.border = 'none';
        frame.title = file.name;
        frame.appendChild(document.createTextNode(''));
        frame.appendChild(iframe);
      } else if (file.category === 'video') {
        frame.innerHTML = '';
        const video = document.createElement('video');
        video.src = url;
        video.controls = true;
        video.className = 'preview-media';
        frame.appendChild(video);
      } else if (file.category === 'audio') {
        frame.innerHTML = '';
        const audio = document.createElement('audio');
        audio.src = url;
        audio.controls = true;
        audio.style.width = '100%';
        audio.style.padding = '24px';
        frame.appendChild(audio);
      } else if (['.txt', '.md', '.csv', '.json', '.log', '.yaml', '.yml', '.js', '.ts', '.css', '.py', '.sql'].includes(file.extension)) {
        const res = await fetch(url, { credentials: 'same-origin' });
        if (!res.ok) throw new Error('Could not load text preview.');
        const text = await res.text();
        frame.innerHTML = '';
        const pre = document.createElement('pre');
        pre.className = 'preview-text-pre';
        pre.textContent = text.slice(0, 100000);
        frame.appendChild(pre);
      } else {
        frame.innerHTML = '<p class="no-files-placeholder">Inline preview is not supported for this file format. Use Download to open locally.</p>';
      }
    } catch (err) {
      frame.innerHTML = `<p class="no-files-placeholder">${escapeHtml(err.message)}</p>`;
    }

    const dlBtn = document.createElement('button');
    dlBtn.type = 'button';
    dlBtn.className = 'btn-primary';
    dlBtn.textContent = 'Download File';
    dlBtn.addEventListener('click', () => triggerDownload(file));
    body.appendChild(dlBtn);
  });
}

async function openVersionsModal(file) {
  openModal(`Version History: ${file.name}`, async (body) => {
    const uploadForm = document.createElement('form');
    uploadForm.className = 'toolbar-group';
    uploadForm.innerHTML = `
      <input type="file" id="new-version-file" required>
      <button type="submit" class="btn-primary btn-sm">Upload New Version</button>
    `;

    const listContainer = document.createElement('div');
    listContainer.innerHTML = '<p class="muted-text">Loading versions...</p>';

    async function refreshVersions() {
      const { versions } = await api.listVersions(file.id);
      const { file: latestFile } = await api.listFiles({ search: '', folderId: file.folderId }).then(() => ({ file })).catch(() => ({ file }));
      const activeVer = latestFile.currentVersion;
      listContainer.innerHTML = '';

      versions.forEach((v) => {
        const row = document.createElement('div');
        row.className = 'session-row';
        row.innerHTML = `
          <div>
            <strong>Version v${v.versionNumber}</strong> ${v.versionNumber === activeVer ? '<span class="status-pill active">Current</span>' : ''}
            <div class="muted-text">${escapeHtml(formatBytes(v.sizeBytes))} &bull; ${escapeHtml(formatDate(v.createdAt))}</div>
          </div>
          <div class="action-btn-row"></div>
        `;
        const btns = row.querySelector('.action-btn-row');
        btns.appendChild(makeActionBtn('Download', () => {
          window.location.href = `/api/v1/files/${encodeURIComponent(file.id)}/download?version=${v.versionNumber}`;
        }));
        if (v.versionNumber !== activeVer) {
          btns.appendChild(makeActionBtn('Restore', async () => {
            try {
              await api.restoreVersion(file.id, v.versionNumber);
              file.currentVersion = v.versionNumber;
              showToast(`Restored version v${v.versionNumber}.`, 'success');
              await refreshVersions();
              await loadDriveContents();
            } catch (err) {
              showToast(err.message, 'error');
            }
          }));
        }
        listContainer.appendChild(row);
      });
    }

    uploadForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = uploadForm.querySelector('#new-version-file');
      const nextFile = input.files[0];
      if (!nextFile) return;
      try {
        const res = await api.uploadNewVersion(file.id, nextFile);
        file.currentVersion = res.file.currentVersion;
        input.value = '';
        showToast(`Uploaded version v${res.file.currentVersion}.`, 'success');
        await refreshVersions();
        await refreshUserAndDrive();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    body.append(uploadForm, listContainer);
    await refreshVersions();
  });
}

function openShareModal(file) {
  openModal(`Share "${file.name}"`, (body) => {
    const form = document.createElement('form');
    form.className = 'stacked-form';
    form.innerHTML = `
      <div class="form-group">
        <label for="share-permission">Permission Level</label>
        <select id="share-permission">
          <option value="download">Allow Preview &amp; Download</option>
          <option value="view">Read-Only Preview Only</option>
        </select>
      </div>
      <div class="form-group">
        <label for="share-expiry">Link Expiration (Hours, optional)</label>
        <input type="number" id="share-expiry" min="1" max="8760" placeholder="e.g. 24 (leave blank for no expiry)">
      </div>
      <div class="form-group">
        <label for="share-password">Password Protection (optional)</label>
        <input type="password" id="share-password" minlength="4" placeholder="Min 4 characters">
      </div>
      <div class="form-group">
        <label for="share-max-access">Max Access Count (optional)</label>
        <input type="number" id="share-max-access" min="1" max="100000" placeholder="e.g. 10">
      </div>
      <button type="submit" class="btn-primary">Generate Secure Share Link</button>
    `;

    const resultBox = document.createElement('div');
    resultBox.className = 'info-banner';
    resultBox.hidden = true;

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const { share } = await api.createShare({
          fileId: file.id,
          permission: form.querySelector('#share-permission').value,
          expiresInHours: form.querySelector('#share-expiry').value || null,
          password: form.querySelector('#share-password').value || null,
          maxAccessCount: form.querySelector('#share-max-access').value || null
        });
        const shareUrl = `${window.location.origin}/share/${share.token}`;
        resultBox.hidden = false;
        resultBox.innerHTML = `
          <div><strong>Share URL Ready:</strong></div>
          <div style="margin:6px 0;"><a href="${escapeHtml(shareUrl)}" target="_blank" rel="noopener noreferrer" class="contact-link">${escapeHtml(shareUrl)}</a></div>
          <button type="button" class="btn-secondary btn-sm" id="copy-generated-share">Copy Link</button>
        `;
        resultBox.querySelector('#copy-generated-share').addEventListener('click', async () => {
          await navigator.clipboard.writeText(shareUrl);
          showToast('Share link copied to clipboard.', 'success');
        });
        showToast('Share link generated.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    body.append(form, resultBox);
  });
}

/* ==========================================================================
   SHARES, TRASH, ANALYTICS, ACCOUNT & ADMIN VIEWS
   ========================================================================== */
async function loadSharesView() {
  const tbody = document.getElementById('shares-table-body');
  try {
    const { shares } = await api.listShares();
    if (shares.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="no-files-placeholder">No share links created yet.</td></tr>';
      return;
    }

    tbody.innerHTML = '';
    shares.forEach((share) => {
      const url = `${window.location.origin}/share/${share.token}`;
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><strong>${escapeHtml(share.fileName)}</strong></td>
        <td>${share.permission === 'view' ? 'Read-Only Preview' : 'Download'}</td>
        <td>${share.hasPassword ? 'Password Protected' : 'Public Link'}</td>
        <td>${share.expiresAt ? escapeHtml(formatDate(share.expiresAt)) : 'Never'}</td>
        <td>${share.accessCount}${share.maxAccessCount ? ` / ${share.maxAccessCount}` : ''}</td>
        <td><span class="status-pill ${escapeHtml(share.status)}">${escapeHtml(share.status)}</span></td>
        <td><div class="action-btn-row"></div></td>
      `;

      const actions = tr.querySelector('.action-btn-row');
      if (share.status === 'active') {
        actions.appendChild(makeActionBtn('Copy URL', async () => {
          await navigator.clipboard.writeText(url);
          showToast('Share URL copied.', 'success');
        }));
        const nextPerm = share.permission === 'view' ? 'download' : 'view';
        actions.appendChild(makeActionBtn(share.permission === 'view' ? 'Allow Download' : 'Set Read-Only', async () => {
          try {
            await api.updateSharePermission(share.id, nextPerm);
            showToast('Share permission updated.', 'success');
            await loadSharesView();
          } catch (err) {
            showToast(err.message, 'error');
          }
        }));
        actions.appendChild(makeActionBtn('Revoke', async () => {
          try {
            await api.revokeShare(share.id);
            showToast('Share link revoked.', 'success');
            await loadSharesView();
          } catch (err) {
            showToast(err.message, 'error');
          }
        }, 'danger'));
      }
      tbody.appendChild(tr);
    });
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function loadTrashView() {
  const folderGrid = document.getElementById('trash-folders-container');
  const tbody = document.getElementById('trash-table-body');
  try {
    const [folderRes, fileRes] = await Promise.all([
      api.listFolders({ trashed: true }),
      api.listFiles({ trashed: true, limit: 100 })
    ]);

    folderGrid.innerHTML = '';
    folderRes.folders.forEach((folder) => {
      const card = document.createElement('div');
      card.className = 'folder-card';
      card.innerHTML = `<span>&#128193; <strong>${escapeHtml(folder.name)}</strong></span><div class="folder-actions"></div>`;
      const actions = card.querySelector('.folder-actions');
      actions.appendChild(makeActionBtn('Restore', async () => {
        await api.restoreFolder(folder.id);
        showToast(`Folder "${folder.name}" restored.`, 'success');
        await loadTrashView();
      }));
      actions.appendChild(makeActionBtn('Delete', async () => {
        await api.trashFolder(folder.id, true);
        showToast('Folder permanently deleted.', 'success');
        await refreshUserAndDrive();
        await loadTrashView();
      }, 'danger'));
      folderGrid.appendChild(card);
    });

    if (fileRes.items.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" class="no-files-placeholder">No trashed files.</td></tr>';
      return;
    }

    tbody.innerHTML = '';
    fileRes.items.forEach((file) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><strong>${escapeHtml(file.name)}</strong></td>
        <td>${escapeHtml(formatBytes(file.sizeBytes))}</td>
        <td>${escapeHtml(formatDate(file.trashedAt))}</td>
        <td><div class="action-btn-row"></div></td>
      `;
      const actions = tr.querySelector('.action-btn-row');
      actions.appendChild(makeActionBtn('Restore', async () => {
        await api.restoreFile(file.id);
        showToast(`"${file.name}" restored.`, 'success');
        await loadTrashView();
      }));
      actions.appendChild(makeActionBtn('Delete Forever', async () => {
        const ok = await confirmDialog('Delete Permanently', `Permanently delete "${file.name}" and all its versions?`, 'Delete Forever', true);
        if (!ok) return;
        await api.trashFile(file.id, true);
        showToast('File permanently deleted.', 'success');
        await refreshUserAndDrive();
        await loadTrashView();
      }, 'danger'));
      tbody.appendChild(tr);
    });
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function loadAnalyticsView() {
  try {
    const [analytics, dupRes] = await Promise.all([api.getAnalytics(), api.listDuplicates()]);
    updateQuotaStrip(analytics.quota.usedBytes, analytics.quota.quotaBytes);

    document.getElementById('analytics-kpi-grid').innerHTML = `
      <div class="stat-card"><h4>Active Files</h4><div class="stat-value">${analytics.counts.activeFiles}</div></div>
      <div class="stat-card"><h4>Active Folders</h4><div class="stat-value">${analytics.counts.activeFolders}</div></div>
      <div class="stat-card"><h4>Active Share Links</h4><div class="stat-value">${analytics.counts.activeShares}</div></div>
      <div class="stat-card"><h4>Duplicate Waste</h4><div class="stat-value">${escapeHtml(formatBytes(analytics.counts.duplicateWastedBytes))}</div></div>
    `;

    const breakdownEl = document.getElementById('category-breakdown-list');
    breakdownEl.innerHTML = analytics.breakdownByCategory.length === 0
      ? '<p class="muted-text">No files uploaded yet.</p>'
      : analytics.breakdownByCategory.map((item) => {
          const pct = analytics.quota.usedBytes > 0 ? Math.round((item.totalBytes / analytics.quota.usedBytes) * 100) : 0;
          return `
            <div class="breakdown-row">
              <div style="display:flex;justify-content:space-between;margin-bottom:6px;">
                <strong style="text-transform:capitalize;">${escapeHtml(item.category)} (${item.count})</strong>
                <span>${escapeHtml(formatBytes(item.totalBytes))} (${pct}%)</span>
              </div>
              <div class="progress-track" style="height:6px;"><div class="progress-fill" style="width:${pct}%;"></div></div>
            </div>
          `;
        }).join('');

    const dupEl = document.getElementById('duplicates-list');
    dupEl.innerHTML = dupRes.duplicates.length === 0
      ? '<p class="muted-text">No duplicate files detected.</p>'
      : dupRes.duplicates.map((group) => `
          <div class="duplicate-group">
            <strong>${group.count} copies</strong> &bull; Reclaimable: ${escapeHtml(formatBytes(group.wastedBytes))}
            <div class="muted-text" style="margin-top:4px;">${group.files.map((f) => escapeHtml(f.name)).join(', ')}</div>
          </div>
        `).join('');

    const auditBody = document.getElementById('audit-table-body');
    const notifyList = document.getElementById('notification-list');
    const badge = document.getElementById('notify-badge-count');

    auditBody.innerHTML = analytics.recentActivity.length === 0
      ? '<tr><td colspan="3" class="no-files-placeholder">No audit activity recorded yet.</td></tr>'
      : analytics.recentActivity.map((log) => `
          <tr>
            <td><strong>${escapeHtml(log.action)}</strong></td>
            <td>${escapeHtml(log.resourceType)}</td>
            <td>${escapeHtml(formatDate(log.createdAt))}</td>
          </tr>
        `).join('');

    if (analytics.recentActivity.length > 0 && notifyList && badge) {
      badge.hidden = false;
      badge.textContent = String(Math.min(analytics.recentActivity.length, 99));
      notifyList.innerHTML = analytics.recentActivity.slice(0, 6).map((log) => `
        <li class="notify-item">
          <strong>${escapeHtml(log.action)}</strong> (${escapeHtml(log.resourceType)})
          <div class="notify-time-ago">${escapeHtml(formatDate(log.createdAt))}</div>
        </li>
      `).join('');
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function initAccountControls() {
  document.getElementById('profile-update-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const name = document.getElementById('profile-name').value.trim();
      const bio = document.getElementById('profile-bio').value.trim();
      const res = await api.updateProfile({ name, bio });
      state.user = res.user;
      updateHeaderUser();
      showToast('Profile updated.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('change-password-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const currentPassword = document.getElementById('current-password').value;
      const newPassword = document.getElementById('new-password').value;
      const res = await api.changePassword({ currentPassword, newPassword });
      e.target.reset();
      showToast(res.message, 'success');
      await loadAccountView();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('btn-delete-account')?.addEventListener('click', () => {
    openModal('Delete Account Permanently', (body, close) => {
      const form = document.createElement('form');
      form.className = 'stacked-form';
      form.innerHTML = `
        <p>Enter your password to permanently delete your account and all stored files.</p>
        <div class="form-group">
          <label for="delete-account-password">Password</label>
          <input type="password" id="delete-account-password" required>
        </div>
        <button type="submit" class="btn-cancel">Permanently Delete Account</button>
      `;
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await api.deleteAccount(form.querySelector('#delete-account-password').value);
          close();
          state.user = null;
          showToast('Account deleted.', 'info');
          showAuthView();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
      body.appendChild(form);
    });
  });
}

async function loadAccountView() {
  if (!state.user) return;
  document.getElementById('profile-name').value = state.user.name;
  document.getElementById('profile-email').value = state.user.email;
  document.getElementById('profile-bio').value = state.user.bio || '';

  const sessionsEl = document.getElementById('sessions-list');
  try {
    const { sessions } = await api.listSessions();
    sessionsEl.innerHTML = '';
    sessions.forEach((s) => {
      const row = document.createElement('div');
      row.className = 'session-row';
      row.innerHTML = `
        <div>
          <strong>${escapeHtml(s.userAgent || 'API / Browser Session')}</strong> ${s.isCurrent ? '<span class="status-pill active">Current</span>' : ''}
          <div class="muted-text">IP: ${escapeHtml(s.ipAddress || 'unknown')} &bull; Last active: ${escapeHtml(formatDate(s.lastActiveAt))}</div>
        </div>
        <div></div>
      `;
      if (!s.isCurrent) {
        row.lastElementChild.appendChild(makeActionBtn('Revoke', async () => {
          await api.revokeSession(s.id);
          showToast('Session revoked.', 'success');
          await loadAccountView();
        }, 'danger'));
      }
      sessionsEl.appendChild(row);
    });
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function loadAdminView() {
  if (!state.user || state.user.role !== 'admin') return;
  try {
    const { system, users } = await api.getAdminOverview();
    document.getElementById('admin-kpi-grid').innerHTML = `
      <div class="stat-card"><h4>Total Users</h4><div class="stat-value">${system.totalUsers}</div></div>
      <div class="stat-card"><h4>Active Files</h4><div class="stat-value">${system.totalFiles}</div></div>
      <div class="stat-card"><h4>Total Storage Used</h4><div class="stat-value">${escapeHtml(formatBytes(system.totalUsedBytes))}</div></div>
      <div class="stat-card"><h4>Active Shares</h4><div class="stat-value">${system.totalActiveShares}</div></div>
    `;

    const tbody = document.getElementById('admin-users-body');
    tbody.innerHTML = '';
    users.forEach((u) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><strong>${escapeHtml(u.name)}</strong><div class="muted-text">${escapeHtml(u.email)}</div></td>
        <td><span class="category-badge">${escapeHtml(u.role)}</span></td>
        <td>${escapeHtml(formatBytes(u.storageUsedBytes))}</td>
        <td>${escapeHtml(formatBytes(u.quotaBytes))}</td>
        <td><div class="action-btn-row"></div></td>
      `;
      tr.querySelector('.action-btn-row').appendChild(makeActionBtn('Edit Quota', () => {
        openModal(`Update Quota: ${u.name}`, (body, close) => {
          const form = document.createElement('form');
          form.className = 'stacked-form';
          const currentMb = Math.round(u.quotaBytes / (1024 * 1024));
          form.innerHTML = `
            <div class="form-group">
              <label for="admin-quota-mb">Quota (MB)</label>
              <input type="number" id="admin-quota-mb" min="0" step="1" value="${currentMb}" required>
            </div>
            <button type="submit" class="btn-primary">Save Quota</button>
          `;
          form.addEventListener('submit', async (e) => {
            e.preventDefault();
            const mb = Number(form.querySelector('#admin-quota-mb').value);
            try {
              await api.updateUserQuota(u.id, { quotaBytes: Math.round(mb * 1024 * 1024) });
              close();
              showToast('User quota updated.', 'success');
              await loadAdminView();
            } catch (err) {
              showToast(err.message, 'error');
            }
          });
          body.appendChild(form);
        });
      }));
      tbody.appendChild(tr);
    });
  } catch (err) {
    showToast(err.message, 'error');
  }
}

/* ==========================================================================
   PUBLIC SHARE LANDING PAGE
   ========================================================================== */
async function renderPublicSharePage(token) {
  document.getElementById('public-share-view').hidden = false;
  document.getElementById('auth-view').hidden = true;
  document.getElementById('workspace-shell').hidden = true;
  document.getElementById('workspace-nav').hidden = true;
  document.getElementById('auth-header-controls').hidden = true;
  document.getElementById('header-search-wrapper').hidden = true;

  const container = document.getElementById('public-share-content');
  try {
    const { share } = await api.getPublicShare(token);
    container.innerHTML = `
      <div>
        <h3>${escapeHtml(share.fileName)}</h3>
        <p class="muted-text">
          Size: ${escapeHtml(formatBytes(share.sizeBytes))} &bull;
          Permission: ${share.permission === 'view' ? 'Read-Only Preview' : 'Preview & Download'}
          ${share.expiresAt ? ` &bull; Expires: ${escapeHtml(formatDate(share.expiresAt))}` : ''}
        </p>
      </div>
      ${share.requiresPassword ? `
        <div class="form-group" style="max-width:340px;">
          <label for="public-share-password">Share Password</label>
          <input type="password" id="public-share-password" placeholder="Enter password to unlock">
        </div>
      ` : ''}
      <div class="action-btn-row">
        <button type="button" id="btn-public-preview" class="btn-secondary">Load Preview</button>
        ${share.permission === 'download' ? '<button type="button" id="btn-public-download" class="btn-primary">Download File</button>' : ''}
      </div>
      <div id="public-preview-container" class="preview-frame" hidden></div>
    `;

    const getPassword = () => document.getElementById('public-share-password')?.value || '';

    document.getElementById('btn-public-preview')?.addEventListener('click', async () => {
      const previewEl = document.getElementById('public-preview-container');
      try {
        const blob = await api.fetchPublicShareBlob(token, { password: getPassword(), mode: 'preview' });
        previewEl.hidden = false;
        previewEl.innerHTML = '';
        const blobUrl = URL.createObjectURL(blob);

        if (share.category === 'image' && !share.fileName.toLowerCase().endsWith('.svg')) {
          const img = document.createElement('img');
          img.src = blobUrl;
          img.className = 'preview-media';
          img.alt = share.fileName;
          previewEl.appendChild(img);
        } else if (share.mimeType === 'application/pdf') {
          const iframe = document.createElement('iframe');
          iframe.src = blobUrl;
          iframe.style.width = '100%';
          iframe.style.height = '60vh';
          iframe.style.border = 'none';
          previewEl.appendChild(iframe);
        } else if (share.category === 'video') {
          const video = document.createElement('video');
          video.src = blobUrl;
          video.controls = true;
          video.className = 'preview-media';
          previewEl.appendChild(video);
        } else if (share.category === 'audio') {
          const audio = document.createElement('audio');
          audio.src = blobUrl;
          audio.controls = true;
          audio.style.width = '100%';
          previewEl.appendChild(audio);
        } else if (share.mimeType.startsWith('text/') || share.mimeType.includes('json')) {
          const pre = document.createElement('pre');
          pre.className = 'preview-text-pre';
          pre.textContent = await blob.text();
          previewEl.appendChild(pre);
        } else {
          previewEl.innerHTML = '<p class="no-files-placeholder">Preview unlocked. Use Download to save this file.</p>';
        }
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    document.getElementById('btn-public-download')?.addEventListener('click', async () => {
      try {
        const blob = await api.fetchPublicShareBlob(token, { password: getPassword(), mode: 'download' });
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = share.fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(blobUrl);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  } catch (err) {
    container.innerHTML = `<p class="no-files-placeholder">${escapeHtml(err.message)}</p>`;
  }
}
