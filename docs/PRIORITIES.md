# Testing and development priorities

Administrators can create multiple independent sections in each per-mod column from Content or the dashboard's Add links. Each card has its own title, formatted text, Edit and Remove actions. Adding or removing one card preserves the others. Existing testing/development content stays in place as the first card. An empty column is hidden from testers; administrators see its Add action.

Both editors provide paragraphs, headings, bold, italic, underline, undo/redo, removal of text formatting, numbered lists and ten bullet styles. The bullet styles include a right-facing Tolun AP viewed from above with deployed wings, and an upright MAM-L. Their transparent PNGs reuse the owner's existing rendered model images without changing the images. Standard bullets include solid/open dots, squares, dashes, checks, arrows, diamonds and stars. No-list removes a list. Pasting inserts plain text.

Title marker offers the same ten bullet styles, including Tolun AP and upright MAM-L, or No marker. It previews beside the title input and persists independently for each card.

The 48 named colors are shared by title and selected-text controls: 24 Standard colors and 24 Earth tones in separate labeled palettes. Neutrals progress from dark to light, followed by colors arranged by hue. Default keeps the existing theme. Color buttons expose their names and selection to assistive technology. Body text is limited to 6,000 characters per card; titles to 160. Documents store validated text blocks and named formatting, never arbitrary HTML, CSS or image URLs. The same fixed document renderer escapes text in the browser. The server enforces administrator access, CSRF, per-mod scope, palette and list allowlists, and content size limits. Changes appear in action history.

On wide displays the main release card sits left, Priority Testing next, then Dev Priorities. At intermediate desktop widths both notes stack in a readable right column. On small screens they follow the main card and stack on mobile. The main navigation and public site are unchanged.

Apply `server/migrations/006-notices.sql`, then `007-notice-cards.sql`, before deploying. Migration 007 adds the title marker column and an additional-cards table without copying, deleting or rewriting existing content. Legacy testing title/text and original notice rows stay compatible with older admin clients. Limit-only settings updates preserve formatting. Rollback can restore the earlier source deployment without removing additive tables; original testing/development content remains readable there, and extra cards remain stored.

This independent portal feature does not change the updater EXE, helper protocol, downloads, artifacts, release notes, accounts, limits or installed mods. The separate kneeboard/updater release remains conditional on Microsoft clearance. Future rollback baselines must preserve these independently authorized portal features and the owner's subsequent edits.
