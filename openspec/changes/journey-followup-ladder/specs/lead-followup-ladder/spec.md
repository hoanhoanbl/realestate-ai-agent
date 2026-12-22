# Spec Delta

## Purpose

Makes sure a lead that nobody is acting on is reminded in steps, escalated to the manager, and finally closed, instead of sitting open forever. The automation proposes the next action; a person approves anything sent to the customer.

## ADDED Requirements

### Requirement: Unreached leads are reminded at fixed steps
The system SHALL remind the assigned sale about a `CONSULTING` or `NEW` lead that is not marked as reached, 1, 3 and 7 days after the lead was assigned. Only the latest due step SHALL be sent; a step already past is not sent late. Each step SHALL be sent at most once per assignment. A lead with no assignee SHALL be reminded to the manager instead. The existing 2-working-hour response alert stays as the day-0 step.

#### Scenario: Day 1 without contact
- **WHEN** a lead was assigned 1 day ago and is not marked as reached
- **THEN** the assigned sale gets one day-1 reminder

#### Scenario: Reached before the step
- **WHEN** the sale marks the lead as reached on day 2
- **THEN** the day-3 and day-7 reminders are never sent

#### Scenario: Reassigned lead
- **WHEN** the manager moves the lead to another sale
- **THEN** the steps count from the new assignment time and go to the new sale

#### Scenario: Customer already has a confirmed viewing
- **WHEN** a web booking was approved on day 0 and the lead is `CONFIRMED` on day 1, never marked as reached
- **THEN** no day-1 reminder is sent

#### Scenario: Customer came to the viewing
- **WHEN** the sale records "attended" on day 2
- **THEN** the lead is marked as reached and the day-3 and day-7 reminders are never sent

### Requirement: A reach step needs the lead to be eligible at the step's time
A reach step SHALL be sent only if, at the step's time, the lead had already been in `CONSULTING` or `NEW` since its creation, its assignment, its reopening or its last return to one of these statuses. A step whose time fell while the lead was in another status SHALL NOT be sent later.

#### Scenario: Viewing cancelled before day 3
- **WHEN** a lead assigned on day 0 is `CONFIRMED` on day 1, the customer cancels on day 2 and the lead returns to `CONSULTING` without being reached
- **THEN** the day-3 and day-7 reminders are sent as usual and the day-1 reminder is not sent late

#### Scenario: Unreached lead reopened after being lost
- **WHEN** a lead that was never reached was closed `LOST`, and the customer contacts the company again so the lead is reopened in `CONSULTING`
- **THEN** the steps count from the reopening, and no step from before the closing is sent

### Requirement: Quiet leads are reminded after 7 days
The system SHALL remind the assigned sale about a `CONSULTING` or `VIEWED` lead that has had no activity for 7 days. Activity is any note, contact mark or attempt, status change, assignment change, customer feedback, or new booking; automated entries do not count. Any activity restarts the quiet period. The system SHALL NOT send this reminder while the lead has an open feedback follow-up task (not completed), because that task already has its own deadline, reminder and manager alert.

#### Scenario: Silent after a viewing
- **WHEN** a `VIEWED` lead has had no activity for 7 days, whatever its HOT, WARM or COLD level and whether or not the customer consented to marketing
- **THEN** the assigned sale gets a quiet-lead reminder

#### Scenario: Note resets the clock
- **WHEN** the sale adds a note on day 5 of silence
- **THEN** no reminder is sent on day 7 of the old period and a new 7-day period starts at the note

#### Scenario: Sale scheduled a later call in the feedback follow-up
- **WHEN** a sale records "needs more time" on a feedback task with the next call in 21 days, and nothing else happens on the lead
- **THEN** no quiet-lead reminder is sent while that task is open
- **AND** when the task's own deadline passes, the feedback follow-up reminds the sale and then the manager as it does today

### Requirement: Quiet reminders do not overlap the reach steps
The quiet-lead reminder SHALL apply to leads marked as reached. It SHALL apply to a lead not marked as reached only when its day-7 reach step fell before the lead became eligible again, so no reach step can be sent any more. A lead SHALL NOT get both a reach step and a quiet reminder for the same silence.

#### Scenario: Unreached lead on day 7
- **WHEN** a `CONSULTING` lead assigned 7 days ago has had no activity since and was never marked as reached
- **THEN** the sale gets the day-7 reach reminder only
- **AND** no quiet-lead reminder is sent for it

#### Scenario: Unreached lead cancels after the reach steps are over
- **WHEN** a lead assigned on day 0 is `CONFIRMED` from day 1, the customer cancels on day 10, the lead returns to `CONSULTING` without being reached, and nothing else happens
- **THEN** no reach step is sent
- **AND** the sale gets a quiet-lead reminder on day 17
- **AND** the lead is closed as stale on day 24, not before

### Requirement: Quiet leads are closed as stale after 14 days
The system SHALL close a `CONSULTING` or `VIEWED` lead as `LOST` with reason stale when it has had no activity for 14 days, whether or not it was marked as reached, and SHALL tell the manager. The manager alert SHALL be sent even if the run stopped right after the lead was closed. It SHALL NOT close a lead that has an open viewing, a contract, or an open feedback follow-up task (not completed). It SHALL NOT email the customer about the closing.

#### Scenario: Nobody handled the lead
- **WHEN** a `VIEWED` lead reaches 14 days without activity
- **THEN** the lead becomes `LOST` with reason stale
- **AND** the manager gets one alert naming the lead and the assigned sale

#### Scenario: Lead with a deposit contract
- **WHEN** a lead has been quiet for 14 days but has a contract that is not rejected or expired
- **THEN** the lead is not closed

#### Scenario: Lead waiting for a scheduled call
- **WHEN** a lead has been quiet for 14 days but has an open feedback follow-up task with the next call on day 21
- **THEN** the lead is not closed
- **AND** once that task is completed, the quiet period starts again from that moment

#### Scenario: Reopened
- **WHEN** staff reopen a lead closed as stale
- **THEN** the quiet period starts again from the reopening

#### Scenario: Run stopped after closing
- **WHEN** a run closes a lead as stale and stops before alerting the manager
- **THEN** a later run finds the closed lead and sends the manager alert once
- **AND** the lead is not closed a second time and its history has one closing entry

### Requirement: Each reminder carries an AI suggestion
For each due reminder the system SHALL ask the AI for a structured suggestion: the next action (call, send email, offer a new viewing, or wait), a short reason, and an email draft for the customer. The draft SHALL be checked before use and SHALL be dropped if it promises a price or discount, states a fact not in the lead data, or is empty or too long. If the AI fails or the draft is dropped, the reminder SHALL still be sent without a draft.

#### Scenario: Valid suggestion
- **WHEN** the AI returns "call" with a reason and a clean draft
- **THEN** the sale's reminder shows the action, the reason and the draft

#### Scenario: Draft promises a discount
- **WHEN** the AI draft contains a price promise
- **THEN** the draft is dropped
- **AND** the sale still gets the reminder with the action and reason only

#### Scenario: AI unavailable
- **WHEN** the AI call fails after its retries
- **THEN** the sale gets a plain reminder with no suggestion and the failure is recorded

### Requirement: The customer is emailed only after the sale approves
The system SHALL send a ladder email to the customer only when the assigned sale approves it from the reminder, and only if the customer has an email and granted dedicated L9 customer follow-up email permission for their current email address (aligned with `harden-core-n8n-workflows`; legacy marketing consent does not grant this permission). The sale SHALL be able to edit the draft before approving. An approval link SHALL work once, only while the lead is still open, the step is the current one, and the underlying REACH/QUIET basis remains valid.
#### Scenario: Sale approves an edited draft
- **WHEN** the sale opens the link, changes the text and approves
- **THEN** the customer receives the edited text
- **AND** the lead history records who approved and what was sent

#### Scenario: No consent
- **WHEN** the customer has not granted L9 customer follow-up email permission for their current email address (even if they had legacy marketing consent)
- **THEN** the reminder offers no send option and the sale is told to contact the customer directly

#### Scenario: Link used twice or lead closed
- **WHEN** the link is opened again after sending, or after the lead became `LOST`
- **THEN** nothing is sent and the page says it was already handled or is no longer valid

### Requirement: An approved email is sent once and the suggestion is kept
The reminder SHALL count as done once the sale is notified. Sending the approved email SHALL be tracked as its own piece of work, so approving the same reminder more than once sends one email. Marking the reminder done SHALL NOT erase the stored AI suggestion.

#### Scenario: Sale confirms twice at the same time
- **WHEN** the sale presses "Gửi cho khách" in two tabs at almost the same moment
- **THEN** the customer receives one email
- **AND** the other tab says it was already handled

#### Scenario: Suggestion kept after the reminder is done
- **WHEN** the reminder has been sent and its work marked done
- **THEN** the AI suggestion and draft are still stored and still shown on the approval page

### Requirement: A step is never repeated and failures are recorded
The system SHALL NOT send the same step for the same lead and quiet period twice, even if the flow runs again or overlaps. When sending a reminder fails, the system SHALL retry up to three times, then record a failure in the lead history and report it to the error workflow.

#### Scenario: Flow runs twice in the same hour
- **WHEN** two runs both find the same due step
- **THEN** only one reminder is sent

#### Scenario: Notification channel fails
- **WHEN** all three attempts to notify the sale fail
- **THEN** the lead history shows a failed ladder step
- **AND** the error workflow is triggered

### Requirement: Silent customers are handled only by the ladder
The viewing follow-up flow SHALL NOT remind the sale or enrol the customer in Mautic because the customer stayed silent after a viewing. This applies to HOT, WARM and COLD leads. Reminders, feedback requests and attendance checks for viewings are unchanged.

#### Scenario: Warm customer, no consent
- **WHEN** a WARM customer has not replied for 3 days after the feedback request
- **THEN** nothing is sent to Mautic and no nudge is sent by the viewing flow
- **AND** the ladder handles the lead at 7 days
