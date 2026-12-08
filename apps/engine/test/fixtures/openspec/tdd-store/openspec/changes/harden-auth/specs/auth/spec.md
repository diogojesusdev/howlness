## ADDED Requirements

### Requirement: Password reset
The system SHALL email a single-use reset link valid for 30 minutes.

#### Scenario: Reset requested
- **WHEN** a user asks for a reset for a known email
- **THEN** one email with a link is sent

## MODIFIED Requirements

### Requirement: Login
The system SHALL let a user sign in with an email and a password, and SHALL lock the account after five wrong passwords in a row.

#### Scenario: Valid credentials
- **WHEN** the user submits a known email and the right password
- **THEN** a session is created and the user lands on the dashboard

#### Scenario: Lockout
- **WHEN** the fifth wrong password in a row is submitted
- **THEN** the account is locked for 15 minutes

## REMOVED Requirements

### Requirement: Session timeout
**Reason**: Replaced by sliding sessions in the platform.
**Migration**: None.

## RENAMED Requirements
- FROM: `### Requirement: Logout`
- TO: `### Requirement: Sign out`
