# Security Specification (Phase 0)

## 1. Data Invariants
1. Private user PII (`/users/{userId}`) is strictly readable and writable only by the authenticated owner (`request.auth.uid == userId`).
2. A customer (`/workspaces/{workspaceId}/customers/{customerId}`) cannot be created without an existing parent sheet (`/workspaces/{workspaceId}/sheets/{sheetId}`) and valid workspace membership (`/workspaces/{workspaceId}/members/{request.auth.uid}`).
3. `createdByUid` and `createdAt` on sheets, customers, and activity logs are immutable after creation; `updatedByUid` on customer writes must always equal `request.auth.uid`.
4. `activityLogs` are append-only (`allow update, delete: if false`) so team audit records cannot be forged or erased.
5. `workspaces/{workspaceId}/members/{memberId}` stores only non-PII display attributes (`displayName`, `position`, `avatar`) and can only be written by the member whose `uid == request.auth.uid`.

## 2. Adversarial Test Payloads ("Dirty Dozen")
1. **Unauthenticated read/write**: `auth = null` attempting `get` or `create` on `/workspaces/smes-main-branch/customers/c1` -> `PERMISSION_DENIED`.
2. **Unverified email write**: `auth = { uid: 'u1', token: { email_verified: false } }` creating a customer -> `PERMISSION_DENIED`.
3. **Cross-user PII read**: `u2` attempting `get` on `/users/u1` -> `PERMISSION_DENIED`.
4. **Private user listing**: `u1` attempting `list` on `/users` -> `PERMISSION_DENIED`.
5. **Identity spoofing on customer create**: `u1` creating a customer with `createdByUid: 'u2'` or `updatedByUid: 'u2'` -> `PERMISSION_DENIED`.
6. **Shadow/ghost field injection**: `u1` creating or updating a customer with extra field `isAdmin: true` -> `PERMISSION_DENIED`.
7. **Orphan customer creation**: `u1` creating a customer referencing non-existent `sheetId: 'missing-sheet'` -> `PERMISSION_DENIED`.
8. **Immutable creator overwrite**: `u2` updating a customer and attempting to alter `createdByUid` or `createdAt` -> `PERMISSION_DENIED`.
9. **Client timestamp forgery**: `u1` sending `createdAt` different from `request.time` -> `PERMISSION_DENIED`.
10. **Path ID poisoning**: `u1` creating customer with invalid document ID `'../../bad id'` or >128 chars -> `PERMISSION_DENIED`.
11. **Oversized string DoS**: `u1` sending 300KB `name` or `notes` string -> `PERMISSION_DENIED`.
12. **Audit log tampering**: `u1` attempting `update` or `delete` on `/workspaces/smes-main-branch/activityLogs/log1` -> `PERMISSION_DENIED`.
