# Changelog

## Unreleased

- Fixed: every first render stalled about 15 seconds. The bundled mhchem extension announces
  itself as `[mhchem]/mhchem.js`, but was loaded as `[ChemJax]/mhchem-3.2.0.js`, so MathJax
  waited out its file-load timeout before drawing anything. The file is now shipped and loaded
  as `extensions/TeX/mhchem.js` (contents unchanged). Pages now draw in a few seconds.
- One shared renderer engine per page instead of one iframe and one MathJax 2 load per formula.
- Formulas are shown inline in the page: `\( \cjx{...} \)` sits inside a sentence; display
  forms (`$$`, `\[`, bare `\cjx{}`) stay centred blocks.
- Drawings follow the text colour, so they are visible in dark mode.
- A loading shimmer replaces the raw notation while drawing; if the engine cannot load, the
  notation stays visible, marked, after 25 seconds.
- Each drawing is an accessible image (`role="img"`, label "Chemical structure: ...") that can
  take keyboard focus, with a button to copy its ChemJax source.
- Drawings are cached for the browser session.
- Moodle 5.3 is now a supported version (`$plugin->supported = [500, 503]`).

## 2.0.0 (2026-07-16)

**Rewrite for Moodle 5.x**

- Added support for Moodle 5.0–5.2 (removed support for earlier versions).
- Implemented self-contained ChemJax renderer using iframe isolation with MathJax 2.7.9.
- Chemistry formulas are now rendered via the `\cjx{...}` syntax in an isolated iframe, preventing conflicts with the site's own MathJax instance.
- Created companion `tiny_chemjax` TinyMCE editor plugin with live preview support.
- Simplified configuration: automatic filter enablement and streamlined settings (only MathJax URL and bond length).
- Consolidated extension set to stable variants: `chemfig3.js`, `xypic.js`, and `mhchem-3.2.0.js` (removed legacy variants).
- Improved compatibility and maintainability with modern Moodle coding standards.
