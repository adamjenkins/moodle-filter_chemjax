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
 * Unit tests for the ChemJax text filter.
 *
 * @package    filter_chemjax
 * @category   test
 * @copyright  2026 Adam Jenkins <adam@wisecat.net>
 * @license    http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 * @covers \filter_chemjax\text_filter
 */
final class text_filter_test extends \advanced_testcase {
    /**
     * Run the ChemJax filter over a snippet of HTML.
     *
     * @param string $html
     * @return string
     */
    protected function filter(string $html): string {
        $filter = new \filter_chemjax\text_filter(\context_system::instance(), []);
        return $filter->filter($html);
    }

    public function test_text_without_cjx_is_untouched(): void {
        $html = '<p>Water is H2O and $$x^2 + y^2$$ stays MathJax-4 business.</p>';
        $this->assertSame($html, $this->filter($html));
    }

    public function test_display_math_segment_is_wrapped(): void {
        $out = $this->filter('<p>$$\cjx{CH_3 -CH_3}$$</p>');
        $this->assertStringContainsString('class="filter-chemjax-formula"', $out);
        $this->assertStringContainsString('data-chemjax="' . base64_encode('$$\cjx{CH_3 -CH_3}$$') . '"', $out);
        $this->assertStringContainsString('>$$\cjx{CH_3 -CH_3}$$</span>', $out); // Fallback text kept.
    }

    public function test_inline_and_bracket_delimiters(): void {
        $out = $this->filter('\(\cjx{OH}\) and \[\cjx{NH_2}\]');
        $this->assertSame(2, substr_count($out, 'filter-chemjax-formula'));
    }

    public function test_bare_cjx_with_nested_braces(): void {
        $src = '\cjx{CH_3 -CH (#[2]CH_3) -\phantom{X}}';
        $out = $this->filter("<p>$src</p>");
        $this->assertStringContainsString('data-chemjax="' . base64_encode($src) . '"', $out);
    }

    public function test_backslash_separated_run_is_one_placeholder(): void {
        $out = $this->filter('<p>\cjx{CH3 -CH} \\\\ \cjx{-CH_2 -OH}</p>');
        $this->assertSame(1, substr_count($out, 'filter-chemjax-formula'));
    }

    public function test_pre_and_code_blocks_are_skipped(): void {
        $html = '<pre>\cjx{CH_3}</pre><code>$$\cjx{X}$$</code>';
        $this->assertSame($html, $this->filter($html));
    }

    public function test_entities_are_decoded_in_payload(): void {
        $out = $this->filter('$$\cjx{a &lt; b}$$');
        $this->assertStringContainsString('data-chemjax="' . base64_encode('$$\cjx{a < b}$$') . '"', $out);
    }

    public function test_ordinary_math_next_to_chemjax_is_untouched(): void {
        $out = $this->filter('<p>$$e=mc^2$$ then $$\cjx{CH_4}$$</p>');
        $this->assertStringContainsString('$$e=mc^2$$ then <span', $out);
        $this->assertSame(1, substr_count($out, 'filter-chemjax-formula'));
    }

    public function test_nested_braces_depth_two(): void {
        $src = '\cjx{A{B{C}D}E}';
        $out = $this->filter("<p>$src</p>");
        $this->assertStringContainsString('data-chemjax="' . base64_encode($src) . '"', $out);
    }

    public function test_cjx_at_string_start_and_end(): void {
        $src = '\cjx{H_2O}';
        $out = $this->filter($src);
        $this->assertStringContainsString('data-chemjax="' . base64_encode($src) . '"', $out);
        $this->assertSame(1, substr_count($out, 'filter-chemjax-formula'));
    }

    public function test_script_and_textarea_blocks_are_skipped(): void {
        $html = '<script>\cjx{X}</script><textarea>$$\cjx{Y}$$</textarea>';
        $this->assertSame($html, $this->filter($html));
    }

    public function test_placeholder_is_not_reprocessed_on_second_pass(): void {
        $once = $this->filter('<p>$$\cjx{CH_4}$$</p>');
        $twice = $this->filter($once);
        $this->assertSame($once, $twice);
        $this->assertSame(1, substr_count($twice, 'filter-chemjax-formula'));
    }

    public function test_multiple_segments_in_one_text(): void {
        $out = $this->filter('<p>$$\cjx{A}$$ text \(\cjx{B}\) more \cjx{C}</p>');
        $this->assertSame(3, substr_count($out, 'filter-chemjax-formula'));
    }

    /**
     * Deeply nested braces exhaust PCRE's JIT stack: the text comes back unchanged, no TypeError.
     */
    public function test_pathological_nesting_returns_text_unchanged(): void {
        $html = '<p>\cjx' . str_repeat('{', 50000) . str_repeat('}', 50000) . '</p>';
        $this->assertSame($html, $this->filter($html));
        $this->assertDebuggingCalled();
    }

    /**
     * Any PCRE failure (here forced with a tiny backtrack limit) leaves the text unchanged.
     */
    public function test_pcre_failure_returns_text_unchanged(): void {
        $jit = ini_get('pcre.jit');
        $limit = ini_get('pcre.backtrack_limit');
        ini_set('pcre.jit', '0');
        ini_set('pcre.backtrack_limit', '5');
        try {
            $html = '<p>$$\cjx{CH_3 -CH_3}$$ and <code>x</code> \(\cjx{OH}\)</p>';
            $out = $this->filter($html);
        } finally {
            ini_set('pcre.jit', $jit);
            ini_set('pcre.backtrack_limit', $limit);
        }
        $this->assertSame($html, $out);
        $this->assertDebuggingCalled();
    }

    /**
     * A $$ in one paragraph and a \cjx in the next must not become one span across the tags.
     */
    public function test_segments_do_not_cross_html_tags(): void {
        $out = $this->filter('<p>$$ a</p><p>\cjx{X} b $$</p>');
        $this->assertStringStartsWith('<p>$$ a</p><p><span', $out);
        $this->assertStringContainsString('data-chemjax="' . base64_encode('\cjx{X}') . '"', $out);
    }

    /**
     * Notation inside an attribute value is left alone instead of breaking the tag.
     */
    public function test_cjx_inside_attribute_is_untouched(): void {
        $html = '<a href="#" title="\cjx{X}">link</a>';
        $this->assertSame($html, $this->filter($html));
    }

    /**
     * Math segments are taken in order: a formula between two ordinary $$...$$ blocks is not
     * wrapped with the closing $$ of one and the opening $$ of the next.
     */
    public function test_cjx_between_two_math_blocks(): void {
        $out = $this->filter('<p>$$x$$ \\cjx{A} $$y$$</p>');
        $this->assertStringStartsWith('<p>$$x$$ <span', $out);
        $this->assertStringContainsString('data-chemjax="' . base64_encode('\\cjx{A}') . '"', $out);
        $this->assertStringEndsWith('</span> $$y$$</p>', $out);
    }

    /**
     * The draw-on animation is off unless the admin turns it on, and the page's loader is told which.
     */
    public function test_setup_passes_animation_setting(): void {
        $this->resetAfterTest();
        $loadercall = function (): string {
            $page = new \moodle_page();
            $page->set_context(\context_system::instance());
            $page->set_url('/');
            (new \filter_chemjax\text_filter(\context_system::instance(), []))->setup($page, \context_system::instance());
            return $page->requires->get_end_code();
        };
        $this->assertStringContainsString('"animate":false', $loadercall());
        set_config('animate', 1, 'filter_chemjax');
        $this->assertStringContainsString('"animate":true', $loadercall());
    }
}
