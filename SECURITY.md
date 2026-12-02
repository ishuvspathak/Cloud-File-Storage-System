# Security Policy

## Supported Versions

| Version | Supported |
| --- | --- |
| `2.x` | Yes |
| `1.x` (static prototype) | No — please upgrade to `2.x` |

## Reporting a Vulnerability

If you discover a security vulnerability in **Cloud File Storage System**, please report it responsibly rather than opening a public issue:

1. Use **GitHub Private Vulnerability Reporting** on the repository (`Security` -> `Advisories` -> `Report a vulnerability`) if enabled.
2. Include:
   - Affected endpoint, file, or configuration
   - Step-by-step reproduction details or proof of concept
   - Potential security impact and any suggested remediation

Maintainers aim to acknowledge reports within 48 hours and coordinate a fix and disclosure timeline with the reporter.

## Security Architecture Highlights

- **Password & Share Hashing**: `scrypt` with per-secret 16-byte random salts and `crypto.timingSafeEqual`.
- **Session Management**: Server-side revocable sessions stored as SHA-256 token hashes in SQLite, delivered via `HttpOnly`, `SameSite=Lax` cookies (and optional `Bearer` headers) with CSRF protection on cookie-authenticated mutating routes.
- **Storage Isolation**: Uploaded objects are written under opaque UUID keys (`users/<userId>/<fileId>/v<n>_<uuid>`), never raw user filenames, and validated with `resolveSafeStoragePath()` against traversal escapes.
- **Malicious Upload Defense**: Extension allowlist/denylist, executable magic-byte signature detection (`MZ`, `ELF`, `Mach-O`), size limits, and forced `Content-Disposition: attachment` + `X-Content-Type-Options: nosniff` for active web formats (`.html`, `.svg`, `.js`, `.xml`).
- **No Frontend Secrets**: Optional Supabase credentials are restricted strictly to server-side environment variables.
