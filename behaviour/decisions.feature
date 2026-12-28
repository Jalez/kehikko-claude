Feature: Keep each decision until the person addresses it

  @UC-CLAUDE-13
  Scenario: Two identical questions survive an unrelated task and a wake
    Given Claude has asked the same question twice
    When I start another task and a report wakes the session
    Then both questions still need me
    When I answer the first question from the Inbox
    Then only the second question needs me after restart
    When I reply to the second question by code in chat
    Then both answers are recorded against their own questions
    And neither question reopens when its closure notice expires

  @UC-CLAUDE-13
  Scenario: Only the person can retire an earlier question
    Given Claude has asked the same question twice
    When I confirm the second question replaces the first and cancel the second
    Then the record shows the replacement and cancellation

  @UC-CLAUDE-13
  Scenario: A question sent through the agent door keeps its choices
    Given Claude has asked the same question twice
    When I answer a third question by choosing a saved Inbox option after restart
    Then both questions still need me

  @UC-CLAUDE-13
  Scenario: A legacy question keeps its choices when a new one arrives
    Given Claude has a saved question from before question ids
    When Claude asks another question after restart
    Then both have stable addresses and the original choices survive a disk reload
