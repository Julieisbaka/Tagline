# Importer

Importer is a core extension for importing DOCX, text-based PDF, and Markdown files into `.tagdoc`
documents and exporting HTML. Enable it under Settings > Extensions and use **Import document**
or **Export**. Import does not modify the source file.

It runs in the extension sandbox and uses `files` for user-selected files, `editor` to
read the active document, `vault:read` and `vault:write` for vault conversion and
note creation, and `ui` for its dialog.

**Import Markdown vault documents** stages a vault-wide conversion, asks for
confirmation, keeps a sibling backup and saves exact originals and a report under
`.tagline/extensions/importer/`. Unsupported files remain unchanged.

DOCX supports paragraphs, headings, common inline formatting, hyperlinks, lists, and
tables. Tracked changes use the accepted state. Footnotes and endnotes are appended as
ordinary text. Images, comments, headers, footers, and page layout are not retained.
PDF support extracts text in file reading order, not formatting or page layout.
Scanned/image-only PDFs need external OCR. Password-protected PDFs are not supported.
Always review warnings and verify quotations against the original.

Inputs are limited to 20 MB. DOCX XML expansion is limited to 32 MB; PDF imports allow
up to 1,000 pages and 1,000,000 text characters. The normal extension result-size and
execution-time limits also apply.

Run `node scripts/build-extensions.cjs` to build its self-contained worker bundle.
