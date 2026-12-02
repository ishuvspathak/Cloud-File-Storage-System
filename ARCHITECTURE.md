# Architecture Documentation

## System Overview

The **Cloud File Storage System** is a layered Node.js + Express application backed by SQLite (`node:sqlite`) and a pluggable `StorageProvider` abstraction (`LocalStorageProvider` by default, or `SupabaseStorageProvider`).

```
Browser SPA (public/)
  ├── index.html
  ├── css/style.css
  └── js/ (api.js, ui.js, app.js)
          │
          │ HTTPS / JSON + Multipart + Cookie/Bearer Auth
          ▼
Express API Server (server/)
  ├── app.js (Helmet CSP, CORS, Rate Limiters, Static public/, Error Handler)
  ├── routes/ (health, auth, folders, files, shares, analytics)
  ├── middleware/ (auth + CSRF + RBAC, multer upload limits, rateLimiter)
  ├── services/ (authService, folderService, fileService, uploadSessionService, shareService, analyticsService, auditService)
  ├── db/ (connection.js, migrations.js)  ──► SQLite (users, sessions, folders, files, file_versions, share_links, upload_sessions, audit_logs)
  └── storage/ (StorageProvider interface)
        ├── LocalStorageProvider (Atomic disk writes + traversal checks)
        └── SupabaseStorageProvider (Optional server-side Supabase Storage SDK)
```

## Key Architectural Decisions

1. **Pluggable Storage Provider (`server/storage/StorageProvider.js`)**
   - Separates object byte storage from SQLite metadata so deployments can run 100% self-hosted on local/volume disk (`STORAGE_DRIVER=local`) or delegate blob storage to Supabase (`STORAGE_DRIVER=supabase`) without changing API routes or UI code.
   - All storage keys use opaque UUID paths (`users/<userId>/<fileId>/v<version>_<uuid><ext>`), never user-supplied filenames.

2. **Database & Schema (`server/db/migrations.js`)**
   - Uses Node.js built-in `node:sqlite` (`DatabaseSync`) with `PRAGMA foreign_keys = ON` and WAL mode (`PRAGMA journal_mode = WAL`) for zero-native-build installation and transactional consistency.
   - `files` tracks the current active head pointer (`current_version`, `storage_key`, `sha256`), while `file_versions` preserves immutable historical versions.
   - `users.storage_used_bytes` tracks total physical storage across active, trashed, and historical file versions to prevent quota bypasses.

3. **Security & Isolation (`server/middleware/`, `server/utils/`)**
   - Passwords and share link passwords are hashed with `crypto.scryptSync` and unique 16-byte salts, verified with `crypto.timingSafeEqual`.
   - Sessions are stored as SHA-256 token hashes in `sessions`, allowing immediate individual/bulk revocation and password-reset invalidation.
   - Cookie-authenticated mutating routes require `X-Requested-With: XMLHttpRequest` or same-origin verification to prevent CSRF.
   - File uploads pass extension allow/block checks, executable magic-byte detection (`MZ`, `ELF`, `Mach-O`), and `resolveSafeStoragePath` containment verification. Active web formats (`.html`, `.svg`, `.js`, `.xml`) are never served inline.

4. **Chunked Large File Uploads (`server/services/uploadSessionService.js`)**
   - Files above 5 MB in the web client automatically initialize an `upload_sessions` record, stream 2 MB chunks to `TEMP_UPLOAD_DIR/<uploadId>/chunk_<i>`, and assemble/validate the final payload atomically.
