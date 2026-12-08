# Design: harden-auth

## Decisions
- Reset tokens are random 32-byte values stored hashed.
- Lockout counter lives on the user row.
