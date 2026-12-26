## MODIFIED Requirements

### Requirement: Bot saves a contact after the customer confirms

The bot SHALL save a customer's contact as a lead only after it has collected a name and a phone number, repeated them back, and received a clear confirmation in the customer's latest message. This step SHALL collect only the name and phone number and SHALL neither enroll the customer in marketing nor grant L9 customer follow-up email permission.

#### Scenario: Customer asks to be called

- **WHEN** a customer writes "gọi lại cho tôi nhé", gives name "Bình" and phone "0901 234 567", and confirms the bot's summary
- **THEN** a lead exists for that phone with source `telegram` and no L9 customer follow-up email permission granted by the bot
- **AND** the bot tells the customer that staff will contact them

#### Scenario: Customer has not confirmed

- **WHEN** the customer gave a name and phone but has not answered the bot's confirmation question
- **THEN** no lead is created
