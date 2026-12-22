## MODIFIED Requirements

### Requirement: Required and optional fields

The form SHALL require source, name and phone. Source SHALL be one of hotline, sign on the property, walk-in, sale's personal Zalo, referral, or other. Email, budget (whole VND, 0 or more), interested properties (several allowed), and note SHALL be optional. Invalid input SHALL be reported next to the field before sending. Saving a staff-entered customer SHALL not enroll the customer in a newsletter or grant permission to send L9 customer follow-up email.

#### Scenario: Missing phone

- **WHEN** staff submit without a phone number
- **THEN** the form shows that the phone number is required and sends nothing

#### Scenario: Customer without email or budget

- **WHEN** staff fill only source, name and phone and submit
- **THEN** the customer is saved with empty email and budget

#### Scenario: Staff records a customer email

- **WHEN** staff enter an email address on the add customer form
- **THEN** the system SHALL store the address without enrolling the customer in a newsletter or granting L9 email permission
