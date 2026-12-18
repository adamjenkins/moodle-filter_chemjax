<?php
// This file is part of Moodle - http://moodle.org/
//
// Moodle is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// Moodle is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with Moodle.  If not, see <http://www.gnu.org/licenses/>.

namespace filter_chemjax;

/**
 * ChemJax text filter.
 *
 * Replaces ChemJax segments (math-delimited blocks containing \cjx, and bare
 * \cjx{...} runs) with placeholder spans that keep the source readable. The
 * filter_chemjax/loader AMD module (required from setup()) draws each one with the
 * ChemJax engine (filter_chemjax/engine) as SVG in the page. Content inside <pre>,
 * <code>, <script>, <textarea>, tag attributes and already-processed placeholder
 * spans is left alone.
 *
 * @package    filter_chemjax
 * @copyright  2017 Kenichi Miura (miura-k@tokyo-kasei.ac.jp)
 * @copyright  2026 Adam Jenkins <adam@wisecat.net>
 * @license    http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
class text_filter extends \core_filters\text_filter {
    /** @var int Default bond length (mirrored in settings.php). */
    public const DEFAULT_BONDLEN = 20;

    #[\Override]
    public function setup($page, $context) {
        if (!$page->requires->should_create_one_time_item_now('filter_chemjax-loader')) {
            return;
        }
        $page->requires->js_call_amd('filter_chemjax/loader', 'init', [[
            'bondlen' => self::bondlen(),
            'animate' => (bool) get_config('filter_chemjax', 'animate'),
        ]]);
    }

    /**
     * The configured bond length (5-100, default 20).
     *
     * @return int
     */
    public static function bondlen(): int {
        $len = (int) get_config('filter_chemjax', 'bondlen');
        return ($len >= 5 && $len <= 100) ? $len : self::DEFAULT_BONDLEN;
    }

    #[\Override]
    public function filter($text, array $options = []) {
        if (!is_string($text) || $text === '' || strpos($text, '\\cjx') === false) {
            return $text;
        }
        // Any regular-expression failure (PCRE backtrack or JIT stack limit on hostile or
        // huge input) leaves the whole text as it was: a formula shown as source is better
        // than a page that does not load.
        $result = $this->filter_blocks($text);
        if ($result === null) {
            debugging('filter_chemjax: ' . preg_last_error_msg() . '; text left unfiltered.', DEBUG_DEVELOPER);
            return $text;
        }
        return $result;
    }

    /**
     * Skip <pre>/<code>/<script>/<textarea> blocks and filter the rest.
     *
     * @param string $text
     * @return string|null null if a regular expression failed
     */
    protected function filter_blocks(string $text): ?string {
        // Both groups always participate (the backreference \2 needs the tag name), so
        // preg_split yields [text, block, tagname, text, ...]: step by 3.
        $parts = preg_split(
            '~(<(pre|code|script|textarea)\b.*?</\2\s*>)~is',
            $text,
            -1,
            PREG_SPLIT_DELIM_CAPTURE
        );
        if ($parts === false) {
            return null;
        }
        $result = '';
        for ($i = 0; $i < count($parts); $i += 3) {
            $segment = $this->filter_text_segment($parts[$i]);
            if ($segment === null) {
                return null;
            }
            $result .= $segment . ($parts[$i + 1] ?? '');
        }
        return $result;
    }

    /**
     * Filter HTML outside pre/code/script/textarea, leaving already-made placeholder spans
     * (from an earlier pass) and everything inside tags alone.
     *
     * A separate single-group split is used for the placeholders because mixing
     * alternatives with different numbers of capture groups makes preg_split's
     * PREG_SPLIT_DELIM_CAPTURE output shape inconsistent.
     *
     * @param string $text HTML without pre/code/script/textarea blocks.
     * @return string|null null if a regular expression failed
     */
    protected function filter_text_segment(string $text): ?string {
        if (strpos($text, '\\cjx') === false) {
            return $text;
        }
        $parts = preg_split(
            '~(<span\b[^>]*\bdata-chemjax="[^"]*"[^>]*>.*?</span>)~is',
            $text,
            -1,
            PREG_SPLIT_DELIM_CAPTURE
        );
        if ($parts === false) {
            return null;
        }
        $result = '';
        foreach ($parts as $i => $part) {
            if ($i % 2 === 1) {
                $result .= $part;
                continue;
            }
            // Only the text between tags is filtered: a segment never spans a tag, and
            // notation inside an attribute value (title="\cjx{X}") is left as it is.
            $pieces = preg_split('~(<[^>]*>)~', $part, -1, PREG_SPLIT_DELIM_CAPTURE);
            if ($pieces === false) {
                return null;
            }
            foreach ($pieces as $j => $piece) {
                if ($j % 2 === 1) {
                    $result .= $piece;
                    continue;
                }
                $filtered = $this->filter_region($piece);
                if ($filtered === null) {
                    return null;
                }
                $result .= $filtered;
            }
        }
        return $result;
    }

    /**
     * Wrap every ChemJax segment in a run of text (no tags) in a placeholder span.
     *
     * @param string $text text between two tags
     * @return string|null null if the regular expression failed
     */
    protected function filter_region(string $text): ?string {
        if (strpos($text, '\\cjx') === false) {
            return $text;
        }

        // A ChemJax call followed by a balanced-brace argument. The argument is its own
        // group with a *relative* recursion (?-1): this fragment is embedded twice below
        // (bare, and inside the run repeater), and (?-1) always recurses into the copy it
        // is part of, whatever the number of copies.
        $cjx = '\\\\cjx(\{(?:[^{}]++|(?-1))*\})';
        // Calls separated by a TeX line break (a literal double backslash) are one run.
        $sep = '(?:\s*\\\\\\\\\s*)';
        $run = $cjx . '(?:' . $sep . $cjx . ')*';

        // Math segments are read left to right, each from its opening delimiter to the next
        // closing one: a display-math segment, an inline-math segment, a bracket-delimited
        // segment, or else a bare run. A math segment without a ChemJax call is passed over as
        // it is, so its closing delimiter can never be taken for the opening of the next.
        $pattern = '~'
            . '\$\$.*?\$\$'
            . '|\\\\\(.*?\\\\\)'
            . '|\\\\\[.*?\\\\\]'
            . '|' . $run
            . '~s';

        return preg_replace_callback($pattern, function (array $m): string {
            $source = $m[0];
            if (strpos($source, '\\cjx') === false) {
                return $source;
            }
            $tex = html_entity_decode($source, ENT_QUOTES | ENT_HTML5, 'UTF-8');
            return \html_writer::tag('span', $source, [
                'class' => 'filter-chemjax-formula',
                'data-chemjax' => base64_encode($tex),
            ]);
        }, $text);
    }
}
