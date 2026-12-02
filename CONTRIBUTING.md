# Contributing to Cloud File Storage System

Thank you for your interest in contributing! This project welcomes bug fixes, security improvements, storage provider adapters, documentation updates, and UI enhancements.

## Prerequisites

- **Node.js** `>= 22.0.0` (uses built-in `node:sqlite` and `node:test`)
- **npm** `>= 10.0.0`
- **Git**

## Development Setup

1. Fork the repository and clone your fork:
   ```bash
   git clone https://github.com/<your-username>/Cloud-File-Storage-System.git
   cd Cloud-File-Storage-System
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Copy `.env.example` to `.env` and adjust settings if needed:
   ```bash
   cp .env.example .env
   ```
4. Start the development server with auto-reload:
   ```bash
   npm run dev
   ```
5. Run linting and automated tests before making changes:
   ```bash
   npm run lint
   npm test
   ```

## Coding Standards

- Follow the repository ESLint configuration (`npm run lint`).
- Keep functions modular, single-purpose, and readable with shallow nesting.
- Never hardcode secrets, API keys, or personal credentials in source files.
- Use parameterized SQL statements for all SQLite queries and `resolveSafeStoragePath` for all filesystem operations.
- Escape dynamic user strings in frontend HTML (`escapeHtml` or `textContent`).

## Pull Request & Code Review Guidelines

1. Open an issue or comment on an existing issue before starting large architectural changes.
2. Create a focused feature/fix branch from `main`.
3. Add or update unit/integration tests covering your changes.
4. Ensure `npm run lint` and `npm test` both pass with zero failures.
5. Fill out the Pull Request template completely, noting any new environment variables or database migrations.
6. Reviews check for correctness, security (input validation, auth/ownership checks, XSS/path-traversal safety), test coverage, and documentation updates.

## Areas for Meaningful Contributions

- **Storage Adapters**: Implement additional `StorageProvider` backends (e.g., S3-compatible / MinIO, WebDAV, or GCS) following `server/storage/StorageProvider.js`.
- **Resumable / Streaming Chunk Assembly**: Stream chunks directly to disk without buffering the assembled file in memory.
- **SMTP Email Adapter**: Add optional SMTP delivery for password recovery tokens in production deployments.
- **Accessibility & Localization**: Keyboard navigation enhancements, ARIA audits, and i18n support in `public/js/`.
- **End-to-End Browser Tests**: Playwright or Puppeteer tests covering drag-and-drop uploads and share links.
