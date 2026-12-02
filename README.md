# Cloud File Storage System

A self-hostable, security-hardened, full-stack **Cloud File Storage System** built with **Node.js**, **Express**, **SQLite (`node:sqlite`)**, and a pluggable **Storage Provider** layer supporting both **Local Disk** and optional **Supabase Storage**.

## Problem Statement

Many open-source cloud storage demos either store files without authentication/isolation, expose cloud credentials directly in browser JavaScript, or require paid third-party object storage just to run locally. Developers and small teams need a clean, self-contained cloud drive that works out of the box with strong security defaults while remaining extensible to external object storage backends.

## Project Objectives

- Provide a self-hostable personal and team cloud drive with zero mandatory paid external dependencies.
- Enforce real authentication, authorization, quota management, and file upload security controls.
- Maintain a clean modular architecture with a reusable `StorageProvider` adapter pattern.
- Deliver an accessible, responsive web interface alongside a documented REST API and automated test suite.

## Features

### File & Folder Management
- Multi-file uploads and drag-and-drop upload zone with real-time progress bars.
- Automatic chunked upload protocol (`> 5 MB`) for large files.
- Nested folder creation, breadcrumb navigation, rename, and move operations (with cycle detection).
- Real-time search across folders, category filtering (`document`, `image`, `video`, `audio`, `code`, `archive`, `other`), sorting, and pagination.
- Inline browser previews for images, PDFs, audio, video, and text/code files.

### Advanced Storage
- **File Versioning**: Upload new versions, view history, download specific versions, or restore previous versions.
- **Recycle Bin**: Soft-delete files and folders, restore items, or empty trash to reclaim storage quota.
- **Storage Quotas & Analytics**: Per-user byte quotas, category storage breakdown, and recent audit activity log.
- **Duplicate Detection**: Automatic SHA-256 content hashing detects duplicate uploads and reports reclaimable space.

### Secure File Sharing
- Generate cryptographic share links (`/share/:token`) with `view` (read-only preview) or `download` permissions.
- Optional `scrypt` password protection, expiration timestamps, maximum access count limits, access tracking, and instant revocation.

### User Management & Administration
- User registration, login, logout, profile updates, password change, and token-based password recovery.
- Active session management (view and revoke individual sessions).
- Role-Based Access Control (`user` and `admin`; first registered user receives `admin` role for quota administration).

## Technology Stack

- **Backend**: Node.js (`>= 22.0.0`), Express 4, Multer 2, Helmet, CORS, `express-rate-limit`
- **Database**: SQLite via Node's built-in `node:sqlite` (`DatabaseSync`) with WAL mode and schema migrations
- **Storage**: Pluggable `StorageProvider` (`LocalStorageProvider` or optional `SupabaseStorageProvider`)
- **Frontend**: Vanilla HTML5, modular ES Modules (`public/js/`), responsive CSS3 with Light/Dark theme persistence
- **Testing & Quality**: `node:test`, Supertest, ESLint

## Architecture

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the full component diagram, database schema overview, storage adapter contract, and security decisions.

## Prerequisites

- **Node.js** `>= 22.0.0`
- **npm** `>= 10.0.0`
- *(Optional)* Docker & Docker Compose for containerized deployment
- *(Optional)* Supabase project only if setting `STORAGE_DRIVER=supabase`

## Installation & Local Development

1. **Clone the repository**
   ```bash
   git clone https://github.com/ishuvspathak/Cloud-File-Storage-System.git
   cd Cloud-File-Storage-System
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Configure environment variables**
   ```bash
   cp .env.example .env
   ```
   Edit `.env` and set a strong `SESSION_SECRET`:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

4. **Run database migrations (optional — also runs automatically on startup)**
   ```bash
   npm run db:migrate
   ```

5. **Start the application**
   ```bash
   # Development mode (auto-reloads on file changes)
   npm run dev

   # Production mode
   npm start
   ```

6. Open `http://localhost:3000` in your browser. The first registered account is assigned the `admin` role.

## Environment Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development`, `test`, or `production` (`SESSION_SECRET` required in production) |
| `PORT` | `3000` | HTTP port |
| `APP_URL` | `http://localhost:3000` | Public base URL |
| `SESSION_SECRET` | Ephemeral in dev | Required startup secret guard in `production` mode (`NODE_ENV=production`); session tokens themselves are generated with `crypto.randomBytes(32)` and stored as SHA-256 hashes in SQLite |
| `SESSION_TTL_HOURS` | `168` | Session expiration duration in hours |
| `CORS_ORIGINS` | `http://localhost:3000,http://127.0.0.1:3000` | Comma-separated allowed origins |
| `DB_PATH` | `./data/cloud_storage.db` | SQLite database file path |
| `STORAGE_DRIVER` | `local` | `local` or `supabase` |
| `STORAGE_LOCAL_PATH` | `./storage` | Directory for local object storage |
| `MAX_FILE_SIZE_MB` | `50` | Maximum single/chunked upload size in MB |
| `DEFAULT_QUOTA_MB` | `500` | Default per-user storage quota in MB |
| `SUPABASE_URL` | *(empty)* | Server-only Supabase project URL (if `STORAGE_DRIVER=supabase`) |
| `SUPABASE_SERVICE_ROLE_KEY` | *(empty)* | Server-only Supabase service key (never exposed to browser) |
| `SUPABASE_BUCKET` | `file-uploads` | Supabase Storage bucket name |

## API Documentation

All API endpoints are mounted under `/api/v1`. Cookie sessions (`cfss_session`) require `X-Requested-With: XMLHttpRequest` on mutating requests; API clients may also pass `Authorization: Bearer <token>`.

### Health
- `GET /api/v1/health` — Database and storage provider health check.

### Authentication & Account
- `POST /api/v1/auth/register` — Register a new user (`{ name, email, password }`).
- `POST /api/v1/auth/login` — Authenticate and receive session cookie/token.
- `POST /api/v1/auth/logout` — Revoke current session.
- `GET /api/v1/auth/me` — Get authenticated user details.
- `PATCH /api/v1/auth/profile` — Update `name` and `bio`.
- `POST /api/v1/auth/change-password` — Update password and revoke other sessions.
- `POST /api/v1/auth/forgot-password` — Generate single-use password recovery token.
- `POST /api/v1/auth/reset-password` — Complete password recovery using token.
- `GET /api/v1/auth/sessions` — List active sessions.
- `DELETE /api/v1/auth/sessions/:sessionId` — Revoke a specific session.
- `DELETE /api/v1/auth/account` — Permanently delete account and stored files.

### Folders
- `GET /api/v1/folders` — List folders (`?parentId=`, `?trashed=true`, `?all=true`).
- `POST /api/v1/folders` — Create folder (`{ name, parentId }`).
- `GET /api/v1/folders/:id/breadcrumbs` — Retrieve ancestor breadcrumb trail.
- `PATCH /api/v1/folders/:id` — Rename or move folder (`{ name, parentId }`).
- `DELETE /api/v1/folders/:id` — Move to recycle bin (add `?permanent=true` to purge).
- `POST /api/v1/folders/:id/restore` — Restore trashed folder and contents.

### Files & Chunked Uploads
- `GET /api/v1/files` — List files with `folderId`, `allFolders`, `search`, `category`, `sortBy`, `sortOrder`, `trashed`, `page`, `limit`.
- `POST /api/v1/files/upload` — Upload one or more files (`multipart/form-data`, field `files`).
- `POST /api/v1/files/uploads/init` — Initialize chunked upload session.
- `PUT /api/v1/files/uploads/:uploadId/chunks/:index` — Upload chunk binary (`chunk` field).
- `POST /api/v1/files/uploads/:uploadId/complete` — Assemble and commit chunked upload.
- `DELETE /api/v1/files/uploads/:uploadId` — Abort chunked upload session.
- `GET /api/v1/files/:id` — Retrieve metadata for a single file.
- `GET /api/v1/files/:id/download` — Download or inline preview (`?inline=true&version=N`).
- `GET /api/v1/files/:id/versions` — List file version history.
- `POST /api/v1/files/:id/versions` — Upload new file version.
- `POST /api/v1/files/:id/versions/:version/restore` — Restore a previous version.
- `PATCH /api/v1/files/:id` — Rename or move file (`{ name, folderId }`).
- `DELETE /api/v1/files/:id` — Move to recycle bin (`?permanent=true` to purge).
- `POST /api/v1/files/:id/restore` — Restore file from recycle bin.
- `POST /api/v1/files/trash/empty` — Permanently delete all trashed items.
- `GET /api/v1/files/duplicates` — List SHA-256 duplicate file groups.

### File Sharing
- `GET /api/v1/shares` — List share links created by the current user.
- `POST /api/v1/shares` — Create share link (`{ fileId, permission, password, expiresInHours, maxAccessCount }`).
- `PATCH /api/v1/shares/:id` — Update share permission (`view` or `download`).
- `DELETE /api/v1/shares/:id` — Revoke share link.
- `GET /api/v1/shares/public/:token` — Inspect public share metadata.
- `POST /api/v1/shares/public/:token/content` — Preview or download shared file (`{ password, mode }`).

### Analytics & Admin
- `GET /api/v1/analytics` — Quota summary, category breakdown, duplicate waste, and audit trail.
- `GET /api/v1/analytics/admin/overview` — *(Admin)* System-wide storage metrics and user list.
- `PATCH /api/v1/analytics/admin/users/:id/quota` — *(Admin)* Update user quota or role.

## Testing Instructions

```bash
# Run unit and integration tests
npm test

# Run ESLint code quality checks
npm run lint
```

## Deployment Instructions (Docker)

```bash
# Set a strong SESSION_SECRET in .env first
cp .env.example .env

# Build and start in detached mode
docker compose up -d --build
```

Persistent SQLite data and uploaded objects are stored in Docker named volumes (`cfss_data` and `cfss_storage`). Terminate TLS using a reverse proxy (e.g., Nginx, Caddy, or Traefik) in front of port `3000` when deploying to production.

## Security Considerations

- Always set `NODE_ENV=production` and a high-entropy `SESSION_SECRET` before public deployment.
- Serve behind HTTPS so `HttpOnly` session cookies receive the `Secure` attribute.
- Review [SECURITY.md](./SECURITY.md) for vulnerability reporting and security design details.

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](./CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md) before opening an issue or pull request.

## Future Roadmap

- Streaming chunk assembly directly to storage without full-buffer concatenation for multi-GB files.
- Additional `StorageProvider` adapters (S3-compatible / MinIO).
- Optional SMTP email transport for production password recovery delivery.
- End-to-end Playwright UI tests in CI.

## License

This project is licensed under the [MIT License](./LICENSE).
