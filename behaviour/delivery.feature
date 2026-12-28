@UC-CLAUDE-1
@world:program
Feature: A question wakes an idle parent once
  Scenario: Repeated notifications
    Given a child asks its idle parent a question
    When the host notifies the parent twice
    Then the parent submits one turn
  Scenario: The module restarts after claiming but before typing
    Given a child asks its idle parent a question
    When the claim response is lost and delivery restarts
    Then the uncertain claim is never typed again
  Scenario: Restart before typing with confirmed rejection
    Given a child asks its idle parent a question
    When the module rejects the claim before input and restarts
    Then the host releases the question for one submitted turn
