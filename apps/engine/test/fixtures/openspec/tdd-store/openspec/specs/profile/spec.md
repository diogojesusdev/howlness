# profile Specification

## Purpose
The user's own profile.

## Requirements

### Requirement: Display name
The system SHALL let a user change their display name.

#### Scenario: Rename
- **WHEN** the user saves a new display name
- **THEN** the header shows the new name

### Requirement: Profile photo
The system SHALL let a user upload a profile photo up to 2 MB.

#### Scenario: Too large
- **WHEN** the file is larger than 2 MB
- **THEN** the upload is refused with "The photo must be 2 MB or smaller"
