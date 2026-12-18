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

  Scenario: A \cjx formula is drawn as an accessible SVG structure
    When I log in as "admin"
    And I am on "ChemJax" course homepage
    # The loader draws the formula in the page with the ChemJax engine (no MathJax, no iframe):
    # the output element with its SVG drawing is the completion signal.
    Then "//span[contains(@class, 'filter-chemjax-output')]//*[local-name()='svg']" "xpath_element" should exist
    And "//span[contains(@class, 'filter-chemjax-formula') and contains(@class, 'filter-chemjax-rendered')]" "xpath_element" should exist
    And "//span[contains(@class, 'filter-chemjax-output')]/span[@role='img' and contains(@aria-label, 'C2H6') and contains(@aria-label, 'CH_3 -CH_3')]" "xpath_element" should exist
    # The toolbar is beside the image, not inside it, so screen readers can reach its buttons.
    And "//span[contains(@class, 'filter-chemjax-output')]/span[contains(@class, 'filter-chemjax-tools')]//button" "xpath_element" should exist
    And "//span[@role='img']//button" "xpath_element" should not exist
    And "//iframe" "xpath_element" should not exist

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
    Then "//span[contains(@class, 'filter-chemjax-output')]" "xpath_element" should not exist
    # With the filter off, the raw "$$\cjx{...}$$" source is left as visible
    # text rather than being enhanced, so it must actually be readable, not
    # merely absent-of-drawing.
    And I should see "cjx{CH_3 -CH_3}"

  Scenario: A stray bracket in the notation fails safely instead of hanging the page
    Given the following "activities" exist:
      | activity | course | idnumber | name      | intro                                   |
      | label    | CJ101  | l2       | Bad label | <p>$$\cjx{CH_3]}$$ and $$\cjx{-[2]]}$$</p> |
    When I log in as "admin"
    And I am on "ChemJax" course homepage
    # The good formula still draws, and each bad one is marked failed with the reason; its source
    # stays in the page (the site's MathJax may typeset it).
    Then "//span[contains(@class, 'filter-chemjax-output')]//*[local-name()='svg']" "xpath_element" should exist
    And "//span[contains(@class, 'filter-chemjax-failed') and contains(@title, 'Unexpected ]')]" "xpath_element" should exist
