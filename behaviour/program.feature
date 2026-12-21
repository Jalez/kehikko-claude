@world:program
Feature: Work with Claude Code

  @UC-CLAUDE-6
  Scenario: Start and resume the selected conversation
    Given a new Claude Code conversation
    When I start Auth
    Then the initial launch uses the Claude Code start arguments
    When I reopen the recorded conversation
    Then the launch selects its exact session

  @UC-CLAUDE-6
  Scenario: Prepare without changing the project
    Given a new Claude Code conversation
    When the host requests a read-only launch
    Then the launch uses the Claude Code read-only controls

  @UC-CLAUDE-7
  Scenario: Follow the turn through a request for help
    Given a new Claude Code conversation
    When Claude Code reports activity, a request and the end of the turn
    Then the conversation works, needs me and finishes in order

  @UC-CLAUDE-8
  Scenario: Use a supported space setting and fall back on older versions
    Given Claude Code advertises acceptEdits
    When a space requests acceptEdits
    Then the requested mode is passed
    When an older copy advertises no modes
    And a space requests acceptEdits
    Then the launch leaves the program default alone

  @UC-CLAUDE-10
  Scenario: Find a conversation by its first real prompt
    Given the record begins with internal context
    When I ask to fix login
    Then my words identify the conversation

  @UC-CLAUDE-9
  Scenario: Find the placement skill in Claude Code
    Given a local module address
    When the module lists its skills
    Then I can choose kehikot-here

  @UC-CLAUDE-10
  Scenario: Choose another conversation and control context
    Given the introduction is open beside a build conversation
    When I inspect the conversation menu
    Then I can switch, start or disconnect and inspect the notes
    And I can compact while clearing requires confirmation

  @UC-CLAUDE-11
  Scenario: Connect an unplaced conversation
    Given a new conversation, not connected yet
    When I inspect the footer
    Then the footer offers copy-here

  @UC-CLAUDE-11
  Scenario: Recover after the project moves
    Given the session ended, its folder renamed
    When I inspect the footer
    Then the footer offers restart-moved and dismiss-moved and resume

  @UC-CLAUDE-12
  Scenario: Inspect a failed installation and retry
    Given nothing connected, the program missing
    When I inspect the footer
    Then the footer offers install-log and try-again
