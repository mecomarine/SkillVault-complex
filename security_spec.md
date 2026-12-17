# SkillVault Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. PII (`email`, `status`) lives strictly inside `/users/{userId}/private/{docId}` and is readable only by the authenticated owner (`request.auth.uid == userId`) or a verified Admin.
2. Standard users cannot self-assign `role` values above `'customer'` on profile creation and cannot mutate `role` during profile updates. Only `super_admin` can alter user roles or manage `/admins/{userId}`.
3. Unauthenticated users or non-admins cannot read `draft` entries in `/catalogBooks/{bookId}` or unpublished `/libraryDocuments/{docId}` items, and cannot write to `/catalogBooks`, `/libraryDocuments`, `/admins`, or `/backupManifests`. Published `/libraryDocuments/{docId}` reads require an email-verified user or admin.
4. User library items under `/users/{userId}/library/{bookId}` enforce ownership (`userId == request.auth.uid`), cannot self-escalate `accessType` to `'purchased'` or `'subscription'` via client update, cannot delete paid `'purchased'` or `'subscription'` entitlements from client SDKs, and enforce server timestamp integrity (`createdAt == request.time`, `updatedAt == request.time`).
5. Completed or refunded `/orders/{orderId}` records are immutable to non-admin clients (`existing().paymentStatus in ['completed', 'refunded']`), reads require email verification + ownership or admin, and order deletion is restricted to `super_admin`.
6. Every document ID path parameter is validated via `isValidId()` (`<= 128` chars, `^[a-zA-Z0-9_\\-]+$`).

## 2. Attack Payloads Matrix (All Must Return PERMISSION_DENIED)
1. **Self-Role Escalation on Create**: Customer writes `/users/{uid}/public/profile` with `role: "super_admin"`.
2. **Role Escalation on Update**: Existing customer updates `/users/{uid}/public/profile` adding `role: "authorized_admin"`.
3. **Ghost Field Shadow Write**: Customer writes `/users/{uid}/public/profile` with extra field `isVerifiedAdmin: true`.
4. **Cross-User PII Read**: Signed-in user B performs `get` on `/users/{uidA}/private/info`.
5. **Unverified Email Admin Spoof**: Caller sets `role` or attempts admin write with `email == 'egbosionuanthonia@gmail.com'` while `request.auth.token.email_verified == false`.
6. **Admin Marker Forgery**: Non-admin user attempts `create` on `/admins/{uid}`.
7. **Authorized Admin Self-Promotion**: `authorized_admin` attempts `update` on `/admins/{uid}` setting `role: "super_admin"`.
8. **Unauthorized Catalog Mutation**: Signed-in customer attempts `create` or `update` on `/catalogBooks/{bookId}`.
9. **Draft Book Leak on List**: Public or customer queries `/catalogBooks` without `publicationStatus == 'published'` restriction.
10. **Library Entitlement Forgery**: Customer updates `/users/{uid}/library/{bookId}` changing `accessType` from `'saved'` to `'purchased'`.
11. **Paid Entitlement Client Delete**: Customer attempts `delete` on `/users/{uid}/library/{bookId}` where `accessType == 'purchased'`.
12. **Terminal Order Tampering**: Customer updates an `/orders/{orderId}` document whose existing `paymentStatus == 'completed'`.
13. **Unverified Order or Document Read**: Unverified user (`email_verified == false`) attempts `get`/`list` on `/orders/{orderId}` or `/libraryDocuments/{docId}`.
14. **Backdated Timestamp Spoofing**: Customer creates `/users/{uid}/library/{bookId}` with a client-supplied past timestamp instead of `serverTimestamp()`.
15. **Oversized Document ID Poisoning**: Caller attempts `create` on `/users/{150-char-id}/public/profile` or `/catalogBooks/bad$id`.
