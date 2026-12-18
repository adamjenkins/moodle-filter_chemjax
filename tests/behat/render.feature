@filter @filter_chemjax @javascript
Feature: ChemJax formulas are rendered on course pages
  In order to show chemical structural formulas
  As a teacher
  I need content containing \cjx notation to be rendered by the ChemJax filter

  Background:
    Given the following "courses" exist:
      | fullname | shortname | format |
      | ChemJax  | CJ101     | topics |
    And the following "activities" exist:
      | activity | course | idnumber | name        | intro                        |
      | label    | CJ101  | l1       | ChemJax lab | <p>$$\cjx{CH_3 -CH_3}$$</p> |
    And the "chemjax" filter is "on"

  Scenario: A \cjx formula is drawn inline by the shared engine
    When I log in as "admin"
    And I am on "ChemJax" course homepage
    # The loader adds the "filter-chemjax-output" element only after the shared engine
    # iframe has typeset the formula and posted the result back, so its presence is the
    # real completion signal. Since 2.1 a first render takes a few seconds: until then
    # mhchem was loaded under a name it did not announce and MathJax waited out its 15 s
    # file-load timeout on every cold render. The 10 s bound below fails on that stall.
    Then "//span[contains(@class, 'filter-chemjax-output')]" "xpath_element" should exist
    And "//span[contains(@class, 'filter-chemjax-formula') and contains(@class, 'filter-chemjax-rendered')]" "xpath_element" should exist
    And "//iframe[contains(@class, 'filter-chemjax-engine')]" "xpath_element" should exist
    And "//span[contains(@class, 'filter-chemjax-output') and @role='img' and contains(@aria-label, 'CH_3 -CH_3')]" "xpath_element" should exist

  Scenario: The filter leaves a readable fallback when disabled
    Given the "chemjax" filter is "off"
    # The site also has the core MathJax filter active for other content; it
    # scans the DOM client-side and would otherwise typeset our raw "$$...$$"
    # source itself (client-side, independently of chemjax), removing the very
    # literal text this scenario needs to assert on. Disable it here so the
    # assertion below is about chemjax's own fallback, not a race against an
    # unrelated filter.
    And the "mathjaxloader" filter is "off"
    When I log in as "admin"
    And I am on "ChemJax" course homepage
    Then "//iframe[contains(@class, 'filter-chemjax-engine')]" "xpath_element" should not exist
    # With the filter off, the raw "$$\cjx{...}$$" source is left as visible
    # text rather than being enhanced, so it must actually be readable, not
    # merely absent-of-iframe.
    And I should see "cjx{CH_3 -CH_3}"
