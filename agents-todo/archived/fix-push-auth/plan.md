# fix-push-auth

Goal: landing pushes main to origin even when Git Credential Manager has no login but gh does, and a GH_TOKEN for another host is set.

Steps: on push failure, retry with gh as credential helper and GH_TOKEN/GITHUB_TOKEN/GH_HOST removed.

Done: a landing's push to origin succeeds in this environment.
