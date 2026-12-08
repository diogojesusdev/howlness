# auth Specification

## Purpose
How users sign in and out.

## Requirements

### Requirement: Login
The system SHALL let a user sign in with an email and a password.

#### Scenario: Valid credentials
- **WHEN** the user submits a known email and the right password
- **THEN** a session is created and the user lands on the dashboard

#### Scenario: Wrong password
- **WHEN** the password is wrong
- **THEN** the user sees "Email or password is wrong" and no session is created

### Requirement: Logout
The system SHALL end the session when the user logs out.

#### Scenario: Logout
- **WHEN** the user clicks Log out
- **THEN** the session cookie is cleared

### Requirement: Session timeout
The system SHALL end idle sessions after 30 minutes.

#### Scenario: Idle
- **WHEN** no request arrives for 30 minutes
- **THEN** the next request is redirected to the login page
