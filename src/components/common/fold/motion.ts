/**
 * How long and how things move that open and close: the rows of the project list (components/sessions/listFold/), the
 * Inbox with its sections and cards (FoldBox.tsx), and the arrows beside them.
 *
 * CDXC:Sessions 2027-01-02 DECISION: The user, of the project list: "I don't like that when I click on sessions or
 * terminals or parts these kind of like sections it's sometimes slow. It doesn't open and close very fast", and "it
 * doesn't animate at all. I would like it to animate." And of the Inbox: "Please make expanding and collapsing stuff
 * here in the inbox uh work better. It's currently just no animation ... it's very dry." So both answer the tap at once
 * and move the same way, for as long as the chat's folds do (chat/native/transcript/foldMotion.ts `FOLD_MS`).
 */

import { Easing } from 'react-native-reanimated';

export const FOLD_MOTION = { duration: 200, easing: Easing.out(Easing.cubic) };
