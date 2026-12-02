export function escapeHtml(value) {
  const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };
  return String(value ?? '').replace(/[&<>"']/g, (m) => map[m]);
}

export function formatBytes(bytes) {
  const num = Number(bytes) || 0;
  if (num === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(Math.floor(Math.log(num) / Math.log(1024)), units.length - 1);
  const value = num / (1024 ** idx);
  return `${value.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function formatDate(isoStr) {
  if (!isoStr) return '—';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

export function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  container.appendChild(toast);

  setTimeout(() => {
    toast.remove();
  }, 4200);
}

let activeModalCleanup = null;

export function closeModal() {
  const backdrop = document.getElementById('modal-backdrop');
  const body = document.getElementById('modal-body');
  if (backdrop) backdrop.hidden = true;
  if (body) body.innerHTML = '';
  if (activeModalCleanup) {
    activeModalCleanup();
    activeModalCleanup = null;
  }
}

export function openModal(title, renderContent) {
  const backdrop = document.getElementById('modal-backdrop');
  const titleEl = document.getElementById('modal-title');
  const bodyEl = document.getElementById('modal-body');
  if (!backdrop || !titleEl || !bodyEl) return;

  closeModal();
  titleEl.textContent = title;
  renderContent(bodyEl, closeModal);
  backdrop.hidden = false;

  const escHandler = (e) => {
    if (e.key === 'Escape') closeModal();
  };
  document.addEventListener('keydown', escHandler);
  activeModalCleanup = () => document.removeEventListener('keydown', escHandler);
}

export function confirmDialog(title, message, confirmLabel = 'Confirm', isDanger = false) {
  return new Promise((resolve) => {
    openModal(title, (body, close) => {
      const p = document.createElement('p');
      p.textContent = message;
      body.appendChild(p);

      const actions = document.createElement('div');
      actions.className = 'action-btn-row';
      actions.style.justifyContent = 'flex-end';

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn-secondary';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.addEventListener('click', () => {
        close();
        resolve(false);
      });

      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.className = isDanger ? 'btn-cancel' : 'btn-primary';
      okBtn.textContent = confirmLabel;
      okBtn.addEventListener('click', () => {
        close();
        resolve(true);
      });

      actions.append(cancelBtn, okBtn);
      body.appendChild(actions);
    });
  });
}

export function initClock() {
  const clockContainer = document.getElementById('live-clock');
  if (!clockContainer) return;

  function updateTime() {
    const now = new Date();
    const dateStr = now.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
    const timeStr = now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    clockContainer.innerHTML = `
      <span class="clock-date">${escapeHtml(dateStr)}</span>
      <span class="clock-separator" aria-hidden="true">|</span>
      <span class="clock-time">${escapeHtml(timeStr)}</span>
    `;
  }

  updateTime();
  setInterval(updateTime, 1000);
}

export function initThemeSwitcher() {
  const btn = document.getElementById('theme-toggle-btn');
  if (!btn) return;

  const applyTheme = (isDark) => {
    document.body.classList.toggle('dark-theme', isDark);
    btn.innerHTML = isDark
      ? '<span class="theme-btn-icon" aria-hidden="true">&#9788;</span> <span class="theme-btn-text">Light Mode</span>'
      : '<span class="theme-btn-icon" aria-hidden="true">&#9790;</span> <span class="theme-btn-text">Dark Mode</span>';
  };

  applyTheme(localStorage.getItem('theme') === 'dark');

  btn.addEventListener('click', () => {
    const nextDark = !document.body.classList.contains('dark-theme');
    localStorage.setItem('theme', nextDark ? 'dark' : 'light');
    applyTheme(nextDark);
  });
}

export function initScrollTopButton() {
  const btn = document.getElementById('scroll-top-btn');
  if (!btn) return;
  window.addEventListener('scroll', () => {
    btn.classList.toggle('visible', window.scrollY > 300);
  });
  btn.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
}
