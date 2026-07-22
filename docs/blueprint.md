# Package Tracker — Bot specification

**Archetype:** custom

**Voice:** professional and concise — write every user-facing message, button label, error, and empty state in this voice.

A Telegram bot that accepts package tracking numbers and provides private, automated status updates via courier API integration. Users receive notifications only when shipment status changes, with on-demand status checks available at any time.

> This is the complete contract for the bot. Implement EVERY entry point, flow, feature, integration, and edge case below. The completeness review checks the bot against this document after each build pass.

## Primary audience

- customers
- telegram users

## Success criteria

- Users receive automated tracking updates in private chat when status changes
- On-demand status checks work via tracking number input
- Courier auto-detection resolves 90%+ of tracking numbers without user intervention

## Entry points

Every feature must be reachable from the bot's command/button surface (button-first; only /start and /help are slash commands).

- **/start** (command, actor: user, command: /start) — Open main menu with tracking instructions
- **Tracking number message** (message, actor: user, command: /tracking_number) — User sends tracking number (optionally with courier prefix) in chat

## Flows

### Initial tracking request
_Trigger:_ tracking_number

1. Parse tracking number and optional courier prefix
2. Auto-detect courier if not specified
3. Store tracking request with user ID
4. Fetch and display current status
5. Begin periodic polling for status changes

_Data touched:_ tracking_request, status_snapshot

### Status update push
_Trigger:_ courier_status_change

1. Detect status change via polling
2. Format update message
3. Send private notification to original user

_Data touched:_ status_snapshot

### On-demand status check
_Trigger:_ /check

1. Fetch latest status from courier API
2. Display current tracking status to user

_Data touched:_ status_snapshot

## Data entities

Durable data (must survive a restart) uses the toolkit's persistent store, never in-memory maps.

- **tracking_request** _(retention: persistent)_ — User-submitted tracking request metadata
  - fields: tracking_number, courier, telegram_user_id, created_at, last_status
- **status_snapshot** _(retention: persistent)_ — Timestamped tracking status from courier API
  - fields: timestamp, status_text, location, raw_response

## Integrations

- **Telegram** (required) — Bot API messaging
- **Courier APIs** (required) — Tracking status lookup
Call external APIs against their real contract (correct endpoints, ids, params); credentials from env. Do not fake responses.

## Owner controls

- Courier API integration management
- Polling frequency configuration
- Data retention policy enforcement

## Notifications

- Private status change notifications to submitting user only
- On-demand status check responses

## Permissions & privacy

- Only tracking-submitter receives notifications
- No cross-user data sharing
- Data retention limited to 30-90 days

## Edge cases

- Invalid tracking number handling
- Unsupported courier fallback
- Courier API rate limit handling
- Expired tracking request cleanup

## Required tests

- End-to-end tracking request flow with status updates
- Courier auto-detection accuracy test
- Private notification isolation test

## Assumptions

- Users will provide valid tracking numbers
- Major courier APIs will be integrated initially
- Polling frequency balances cost and user expectations
