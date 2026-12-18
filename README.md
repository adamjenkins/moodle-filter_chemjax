# ChemJax Filter

A Moodle text filter that draws chemical structures written in ChemJax notation, `\cjx{...}`,
anywhere Moodle shows formatted text. Drawings are made in the reader's browser by ChemJax's own
drawing engine, as sharp vector images (SVG): no MathJax 2, no iframe and nothing loaded from
another site.

```
\cjx{*6(-=-=(-OH)-=)}                       phenol, ring shorthand
\cjx{CH_3 -CH (-[2]CH_3) -CH_2 -C (=[:60]O) -[:-60]O -H}
Ethanol, \( \cjx{CH_3 -CH_2 -OH} \), in a sentence.
```

## Features

- **Notation**: Kenichi Miura's chemfig-style notation, unchanged: bonds `-` `=` `~`, angles
  `[n]` (n × 45°), `[:a]` absolute and `[::a]` relative, bond length and the bonded atoms
  (`[angle,length,from,to]`), branches `( )`, rings closed by bonding back to an earlier atom,
  `\phantom{X}` and `\vphantom{X}`, subscripts, superscripts and charges. Every example of the
  original ChemJax documentation draws as before.
- **New notation**: ring shorthand `*6(-=-=-=)` (3 to 12 atoms), aromatic circle `**6(------)`, and
  stereo bonds: solid wedge `<` (towards the reader) and hashed wedge `<:` (away from the reader),
  with `>` and `>:` for the reverse direction.
- **Where it works**: bare `\cjx{...}` runs (several on one line separated by `\\`) and `\cjx`
  inside `$$...$$`, `\(...\)` and `\[...\]`. `\( \cjx{...} \)` sits inside a sentence; display
  forms are centred. Other TeX in the same region, such as an mhchem arrow
  `$$\cjx{...} \ce{->} \cjx{...}$$`, is handed to the site's own MathJax.
- **Drawn as you scroll (optional)**: with *Draw-on animation* on (off by default), each structure draws itself bond by bond when it comes into view. The enlarged view always draws itself.
  Readers whose device asks for reduced motion see it at once.
- **Follows the page**: drawings use the text colour, so they work in dark themes and coloured
  blocks, and print cleanly.
- **Accessible**: each drawing is an image (`role="img"`) labelled with its molecular formula,
  which the engine works out from the structure (implicit hydrogens included), and its source.
  It takes keyboard focus; its toolbar sits beside it, where screen readers can reach it.
- **Enlarge, copy, download**: buttons on hover or focus open a full-screen view (also by
  double-click or Enter), copy the ChemJax source, or download the drawing as an SVG file.
- **Robust**: text the filter cannot safely parse (very deep nesting, a regular expression limit)
  is left unchanged instead of breaking the page; notation that cannot be drawn shows its source
  with the reason. Notation longer than 4,000 characters or with more than 400 atoms is not
  drawn, so a mistaken or hostile formula cannot freeze the page.

## Requirements

- Moodle 5.0 to 5.3
- A browser with JavaScript

## Installation

1. Put the plugin in `filter/chemjax/` (under the `public/` docroot on Moodle 5.1 and later).
2. Run the Moodle upgrade.
3. Enable it at Site administration > Plugins > Filters > Manage filters. It is installed
   switched off, like other filters.

For authoring, install the companion editor plugin `tiny_chemjax`: a dialog with a live preview,
templates, a bond palette, live notation help and a compound lookup by name.

## Configuration

Site administration > Plugins > Filters > ChemJax:

- **Bond length**: the drawn bond length, 5 to 100 (default 20; 20 draws a bond about 1.6
  text heights long inline and 2.1 in display form).
- **Draw-on animation**: off by default. On, structures draw themselves bond by bond as they
  scroll into view. The enlarged view always draws itself; reduced motion is respected.

## Privacy

The filter stores no personal data and sends nothing to other sites.

## Upgrading from ChemJax 2.0.0

2.0.0 drew formulas with MathJax 2 (end of life) in an iframe, with the chemfig3, xypic and
mhchem MathJax 2 extensions. Those are gone, and so is the *MathJax 2 URL* setting (removed by the
upgrade). Existing `\cjx{...}` content needs no change.

## Credits

ChemJax was created by **Kenichi Miura** and **Takayuki Matsuki** of Tokyo Kasei University, with
a Moodle Association of Japan research grant (MAJ Best Innovation award, 2017 and 2018). The
notation and its rules are Miura's, from his chemfig3 extension for MathJax 2, which built on
**Martin Hensel**'s mhchem; **Isao Sonobe**'s xypic extension did the drawing. ChemJax's own
engine (`amd/src/engine.js`) is a new implementation of their notation for the browser of today,
written to carry their work forward.

Miura and Matsuki's work inspired this new version of the filter and its companion editor plugin,
[ChemJax for TinyMCE](https://github.com/adamjenkins/moodle-tiny_chemjax) (`tiny_chemjax`). Without
it, neither plugin would exist.

### In memory of Takayuki Matsuki

Takayuki Matsuki was for many years the president of the Moodle Association of Japan. He has since
passed away. This plugin is dedicated to him, with thanks for his leadership and for his
dedication and devotion to improving education through Moodle.

## License

GNU GPL v3 or later (http://www.gnu.org/copyleft/gpl.html).
