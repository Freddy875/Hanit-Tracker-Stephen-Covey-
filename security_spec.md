# Security Specification — Mis hábitos

## 1. Data Invariants
1. Every user document `/users/{userId}` can only be read by its owner (`request.auth.uid == userId`) or a verified admin (`isAdmin()`).
2. On user registration, `plan` MUST be `'free'`, `tokensDailyUsed == 0`, `tokensWeeklyUsed == 0`, `telegramConnected == false`, `msTodoConnected == false`. Users can NEVER update `plan`, `premiumUntil`, `tokensDailyUsed`, `tokensWeeklyUsed`, `telegramConnected`, or `msTodoConnected` from the client.
3. Every subcollection doc (`/users/{userId}/habits/{habitId}` and `/users/{userId}/entries/{entryId}`) enforces parent ownership (`userId == request.auth.uid`), parent user existence (`exists(/databases/$(database)/documents/users/$(userId))`), strict key allowlists, type/length checks, and immutable `userId`/`createdAt`.
4. `/communityHabits/{communityHabitId}` stores zero PII (no email, photo, notes, or entries). New community habits are moderated and created via the server (`/api/community/publish`). Authors may only edit or hide their own non-Covey habits; admins may hide/unhide any community habit.
5. `/payments/{paymentId}` can only be created by the authenticated owner with `status == 'pending'`, `amountMxn == 89`, `concept == 'Mis hábitos'`, and `rejectionReason == ''`. Users can NEVER approve/reject their own payment or read other users' payments. Once `status` leaves `'pending'` (`approved` or `rejected`), it is terminal.
6. `/feedback/{feedbackId}` can only be created by the authenticated owner and read by the owner or admin.
7. Server-only collections (`telegramLinks`, `telegramConnections`, `telegramProcessedUpdates`, `msTodoTokens`, `admins`) deny all direct client access (`allow read, write: if false;`).

## 2. The "Dirty Dozen" Attack Payloads (All Must Fail with PERMISSION_DENIED)
1. **Self-Upgrade Plan on Create**: Creating `/users/{uid}` with `{ plan: "premium" }`.
2. **Self-Upgrade Plan on Update**: Updating `/users/{uid}` to set `{ plan: "premium", premiumUntil: "2099-01-01" }`.
3. **Token Counter Reset**: Updating `/users/{uid}` to set `{ tokensDailyUsed: 0 }`.
4. **Cross-User PII Read**: Authenticated user A calling `get` on `/users/{userB}`.
5. **Cross-User Habit Write**: User A creating `/users/{userB}/habits/h1`.
6. **Shadow Field Injection**: Updating `/users/{uid}/habits/h1` with extra field `{ isAdmin: true }`.
7. **ID Poisoning**: Creating a habit doc with a 200-char invalid ID containing spaces/slashes.
8. **Self-Approving Payment**: User creating `/payments/p1` with `{ status: "approved" }` or updating their pending payment to `status: "approved"`.
9. **Other User Payment Scraping**: User A listing `/payments` without matching `userId == request.auth.uid`.
10. **Unverified Admin Email Spoof**: Accessing admin resources with matching email string when `email_verified == false`.
11. **Direct Server Collection Access**: Reading or writing `/msTodoTokens/{uid}` or `/telegramConnections/12345` from the browser SDK.
12. **Timestamp Forgery**: Creating an entry with client-forged `createdAt` not equal to `request.time`.
