# ADR-0115: Replies and markdown artifacts show pictures from this machine

- **Status:** Accepted
- **Date:** 2026-12-30
- **Sources:** the user's request in the session that built it (2026-12-30)

## Context

Sessions rarely showed images. Markdown `![](…)` resolved against the app's own address, web images are blocked by
the window's CSP, `ui_screenshot` showed its picture only in its tool card with no link to reuse, and nothing told
agents they could put pictures in text.

## Decision

Replies and markdown artifacts load images from: a screenshot (`howlness:image/<id>`, named in the `ui_screenshot`
result), an image artifact (`howlness:artifact/<id>`), an image file on this machine (by path, relative to the
session's folder, then the scope's) and `data:` images. Web images stay blocked and show as a link. The engine serves
paths only for image types and never for network paths. GitHub text (comments, descriptions) keeps showing alt text.
Agents are told they can use pictures; a screenshot embedded in a reply or report is not published as its own artifact.

## Why / alternatives considered

The user asked for images to work in both places. Paths are not limited to the repo because agents keep scratch
screenshots outside it and the picture is only shown to the user. Network paths are refused because the page loads
images without a click and Windows would sign in to the remote host.

## Consequences

A report that names a scratch file loses the picture when the file goes; screenshot links stay. Loading web images
would need the user's decision (it tells the remote host that the message was read).
