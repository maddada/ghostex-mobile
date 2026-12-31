/**
 * The corner of every pill in the strip above the chat box (`PillsStrip.tsx`).
 *
 * CDXC:SessionChat 2026-12-30 DECISION:
 * User, of the where pill "and for all the other pills": "we want to make them more squarish so they match the border radius of the actual chat box around them". The box's own radius would still be fully round on a pill this low. Of 8, 6 and 4 on real pictures the user picked 8 (Q3824). Supersedes the fully round pills of the strip; pills inside messages and round buttons stay round.
 * SEE-ALSO: apps/desktop/src/app/native_chat/chat_pills.rs `PILL_RADIUS`.
 */
export const PILL_RADIUS = 8;
