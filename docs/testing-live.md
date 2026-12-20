# Live testing on your own Aircall account

Everything in this repository is tested against a mock built from Aircall's public API reference. Before a release, run the smoke test against a real account: ideally a trial or test account, not your live customer lines.

## What you need

| Item | Why |
|---|---|
| An Aircall account or 7-day trial (Essentials/Professional features) | Trials include up to 3 numbers, 3 teams, 100 call minutes and **100 SMS segments**. |
| An API key: Dashboard > Integrations > API keys (Admin) | `AIRCALL_API_ID`, `AIRCALL_API_TOKEN`. |
| One number with SMS enabled | US numbers need A2P 10DLC registration before they can text, and **a trial can't request it**, so on a trial use a non-US SMS-capable number (for example UK). Aircall SMS is domestic only (US and Canada count as one). |
| Two users, one signed in to the **desktop** Aircall Workspace app | Start-call and dial only work in desktop Workspace (not mobile), for an available user assigned to the number. Calls on a trial are capped at **7 minutes**. |
| A phone you own, on the same country as the number | `SMOKE_TO`: receives the test call and SMS. Never use a customer's number. |
| Two tags created in the Dashboard | For `aircall_call_tag`. |
| Optional: the Conversations API | Ask Aircall Support to enable it to test `aircall_conversation_status_set`; otherwise the tool reports it as unavailable (expected). |
| Optional: WhatsApp | Needs the paid WhatsApp add-on and a Meta-verified business, so it usually isn't testable on a trial. Aircall documents these endpoints with OAuth; test with `AIRCALL_ACCESS_TOKEN` if the API key is refused. |

## Run it

```bash
npm run build
export AIRCALL_API_ID=... AIRCALL_API_TOKEN=...        # from your password manager; never commit
export AIRCALL_DEFAULT_NUMBER_ID=... AIRCALL_DEFAULT_USER_ID=...
export SMOKE_TO=+44...                                  # a phone you own

npm run smoke                     # every read tool + every preview; contacts nobody

# Then, deliberately:
export SMOKE_CALL_ID=...          # a test call on your account (e.g. one you made to the number)
export SMOKE_TAG="Callback done"  # an existing tag
SMOKE_COMMIT=1 npm run smoke      # dials SMOKE_TO (dial mode), texts it once, tags/notes/closes SMOKE_CALL_ID
```

The commit run uses up SMS segments and adds a permanent note to `SMOKE_CALL_ID` (notes can't be deleted; a call holds at most 5). Run it once per release, not in a loop.

## What to record in the launch checklist

- Date, plan (trial or paid) and which steps passed or were skipped (WhatsApp and Conversations are often skipped).
- Any Aircall error text that the server didn't explain well; add it to the Troubleshooting table in the README.
- Whether the v2 user endpoints answered, or the server fell back to v1.
