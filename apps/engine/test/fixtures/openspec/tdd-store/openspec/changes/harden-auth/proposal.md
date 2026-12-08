# harden-auth: Harden authentication

## Why
Password resets go through support, and "Logout" is called "Sign out" everywhere else.

## What Changes
- Add a password reset.
- Lock the account after five wrong passwords.
- Rename Logout to Sign out.
- Drop the fixed 30-minute timeout (replaced by sliding sessions elsewhere).

## Affected Repositories
- fixture-app (single repo)
