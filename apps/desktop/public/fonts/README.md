# Bundled fonts

- **Inter Variable** is the general UI and text-field font.
- **Source Sans 3 Variable** is the conversation font: prompts, the composer,
  responses, Markdown headings and agent questions. Code and compact controls
  keep the existing monospace stack.

Source Sans 3's Latin and Latin Extended variable WOFF2 files, in normal and
italic styles, come from `@fontsource-variable/source-sans-3` version **5.2.8**:
https://www.jsdelivr.com/package/npm/@fontsource-variable/source-sans-3

Both families are redistributed under the SIL Open Font License 1.1; see the
adjacent license files. The CSS loads these assets locally, so the desktop app
does not depend on a font CDN or an installed system font.
