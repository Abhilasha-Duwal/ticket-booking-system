/**
 * Development-only placeholder identity.
 *
 * This is NOT authentication. The backend trusts the `x-user-id` header and
 * only validates its length, so any client can send any identity. Replace this
 * constant with a real authenticated identity before any production use.
 */
export const CURRENT_USER_ID = 'demo-user'
