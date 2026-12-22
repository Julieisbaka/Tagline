# Importer

Importer is a core extension for importing DOCX, text-based PDF, and Markdown files into `.tagdoc`
documents and exporting HTML. Enable it under Settings > Extensions and use **Import document**
or **Export**. Imports do not modify source files.

It runs in the extension sandbox and uses `files` for user-selected files, `editor` to
read the active document, `vault:read` and `vault:write` for vault-wide import and
note creation, and `ui` for its dialog.

Use **Choose Markdown from vault** in the import dialog to preview and add eligible
Markdown documents from the open vault. The originals and existing references remain
unchanged; files that cannot be imported are reported in the preview.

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
