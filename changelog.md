# Changelog

## Unreleased

- **A new drawing engine.** ChemJax now draws with its own engine (`amd/src/engine.js`), as SVG
  in the page. MathJax 2, which has reached end of life, the iframe renderer, the chemfig3, xypic
  and mhchem MathJax 2 extensions, `thirdpartylibs.xml` and the *MathJax 2 URL* setting are
  removed (the upgrade deletes the setting). Nothing is loaded from a CDN. Existing notation draws
  as before: all eleven examples of the original ChemJax documentation were checked.
- New notation: ring shorthand `*n(...)`, aromatic circle `**n(...)`, and stereo bonds: solid
  `<`, hashed `<:` (and `>`, `>:`).
- The molecular formula is worked out from each drawing (Hill order, implicit hydrogens) and read
  out by screen readers with the source. Checked against PubChem's formula for 46 compounds.
- Optional draw-on animation: with the new *Draw-on animation* setting on (off by default), drawings draw themselves bond by bond as they scroll into view. The enlarged view always draws itself. Never with reduced motion.
- Buttons on each drawing: enlarge to a full-screen view (also double-click or Enter), copy the
  source, download as SVG.
- Other TeX in a `\cjx` region (for example an mhchem arrow) is passed to the site's MathJax.
- Drawings follow the text colour (dark mode) and print cleanly.
- Fixed: very deep `{}` nesting, or a PCRE backtrack or JIT stack limit, threw a TypeError and
  broke the page; the text is now left unchanged (with a developer debugging message). Tests
  `test_pathological_nesting_returns_text_unchanged` and `test_pcre_failure_returns_text_unchanged`
  failed on the old code with those TypeErrors and pass now.
- Fixed: a `$$...$$` region could be matched across HTML tags, wrapping markup in the formula
  placeholder, and `\cjx` inside an attribute value was replaced, breaking the tag. The filter now
  works only on the text between tags (tests `test_segments_do_not_cross_html_tags` and
  `test_cjx_inside_attribute_is_untouched`, which failed on the old code).
- The filter is now installed switched off, like other filters; enable it in Manage filters.
- *Length of bonds* accepts 5 to 100 only.
- Moodle 5.3 is now a supported version (`$plugin->supported = [500, 503]`).
- Plugin icon on the plugins overview page.

## 2.0.0 (2026-07-16)

**Rewrite for Moodle 5.x**

- Added support for Moodle 5.0–5.2 (removed support for earlier versions).
- Implemented self-contained ChemJax renderer using iframe isolation with MathJax 2.7.9.
- Chemistry formulas are now rendered via the `\cjx{...}` syntax in an isolated iframe, preventing conflicts with the site's own MathJax instance.
- Created companion `tiny_chemjax` TinyMCE editor plugin with live preview support.
- Simplified configuration: automatic filter enablement and streamlined settings (only MathJax URL and bond length).
- Consolidated extension set to stable variants: `chemfig3.js`, `xypic.js`, and `mhchem-3.2.0.js` (removed legacy variants).
- Improved compatibility and maintainability with modern Moodle coding standards.
