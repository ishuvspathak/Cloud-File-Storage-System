# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.0.0] - 2026-12-02

### Added
- Node.js + Express backend server with SQLite persistence (`node:sqlite`) and automated schema migrations.
- Pluggable `StorageProvider` architecture supporting self-hosted `LocalStorageProvider` and optional server-side `SupabaseStorageProvider`.
- Full user authentication (`scrypt` password hashing, revocable sessions, profile updates, password change, token-based password recovery, RBAC `user`/`admin` roles, account deletion).
- File and folder management: multi-file drag-and-drop uploads with progress bars, chunked large-file upload API, folder hierarchy with breadcrumbs, rename/move, search, category filter, sorting, pagination, and inline previews.
- Advanced storage features: multi-version file history and restoration, recycle bin with restore and empty-trash quota reclamation, per-user storage quotas, SHA-256 duplicate detection, and storage analytics with audit trail.
- Secure file sharing: token links with read-only (`view`) or `download` permissions, optional `scrypt` password protection, expiration timestamps, max access limits, access tracking, and revocation.
- Security hardening: `helmet` CSP/headers, strict CORS, rate limiting, CSRF protection for cookie sessions, path-traversal guards, magic-byte inspection, and safe `Content-Disposition` enforcement.
- Unit and integration test suite (`node:test` + `supertest`), ESLint configuration, Docker + Docker Compose configuration, GitHub Actions CI, and open-source community documentation.

### Removed
- Removed hardcoded client-side Supabase keys and unrelated academic/demo placeholders from the legacy static prototype.
