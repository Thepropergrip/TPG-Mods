# Testing and development priorities

Administrators manage both per-mod sections from Content or their Edit/Add links on the tester page. Each section can be created, edited or removed independently. A missing section is hidden from testers; administrators see its Add action. Existing Priority Testing wording stays unchanged until an administrator saves an edit.

Both editors provide paragraphs, headings, bold, italic, underline, undo/redo, removal of text formatting, numbered lists and ten bullet styles. The bullet styles include a right-facing Tolun AP viewed from above with deployed wings, and an upright MAM-L. Their transparent PNGs reuse the owner's existing rendered model images without changing the images. Standard bullets include solid/open dots, squares, dashes, checks, arrows, diamonds and stars. No-list removes a list. Pasting inserts plain text.

The 24 named colors are shared by title and selected-text controls. Default keeps the existing theme. Color buttons expose their names and selection to assistive technology. Body text is limited to 6,000 characters; titles to 160. Documents store validated text blocks and named formatting, never arbitrary HTML, CSS or image URLs. The same fixed document renderer escapes text in the browser. The server enforces administrator access, CSRF, per-mod scope, palette and list allowlists, and content size limits. Changes appear in action history.

On wide displays the main release card sits left, Priority Testing next, then Dev Priorities. At intermediate desktop widths both notes stack in a readable right column. On small screens they follow the main card and stack on mobile. The main navigation and public site are unchanged.

Apply `server/migrations/006-notices.sql` to the existing portal database before deploying. It creates the additive `portal_notices` table and does not rewrite existing content. Legacy testing title/text columns remain compatible with older admin clients. Limit-only settings updates preserve formatting. Rollback can restore the earlier source deployment without removing the additive table; original testing text remains readable there.

This independent portal feature does not change the updater EXE, helper protocol, downloads, artifacts, release notes, accounts, limits or installed mods. The separate kneeboard/updater release remains conditional on Microsoft clearance. Future rollback baselines must preserve these independently authorized portal features and the owner's subsequent edits.
