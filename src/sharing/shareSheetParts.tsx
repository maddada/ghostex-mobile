/**
 * The pieces of the Share sheet (`ShareLinkSheet.tsx`): the places a page's link can lead, claude.ai's states, and the
 * ways without a link. The desktop's twin is share_link_popover/view.rs, with the user's decision.
 */

import type { ReactNode } from 'react';
import { useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { COMMAND_ICONS } from '../assets/tablerIcons.generated';
import { useWasmMaskedText } from '../broadcast/wasmMask';
import { Glyph, type GlyphName } from '../chat/native/composer/icons';
import { SharePageCopy } from '../copy';
import { AgentLogo } from '../screens/settings/agentsHub/parts';
import { useAppearance } from '../theme/useAppearance';
import type { ClaudeAccount, ClaudePage } from './claudePage';

export type Place = 'computer' | 'github' | 'claude';

/** The sheet's colours beside the theme's own. */
export function useSheetColors() {
  const appearance = useAppearance();
  const { light } = appearance;
  return {
    text: appearance.foreground,
    muted: appearance.muted,
    card: appearance.card,
    green: light ? '#168049' : '#34d399',
    amber: light ? '#b45309' : '#fbbf24',
    danger: light ? '#b91c1c' : '#f87171',
    panel: light ? 'rgba(0,0,0,0.04)' : 'rgba(255,255,255,0.055)',
    raised: light ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.08)',
    hairline: light ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.11)',
    primary: light ? '#5c5c5c' : '#e5e5e5',
    onPrimary: light ? '#ffffff' : '#171717',
  };
}

export function SheetButton({
  label,
  onPress,
  tone = 'plain',
  busy = false,
  grow = false,
}: {
  label: string;
  onPress: () => void;
  /** `quiet` has no fill, for what is rarely wanted. */
  tone?: 'primary' | 'plain' | 'quiet' | 'danger';
  busy?: boolean;
  grow?: boolean;
}) {
  const c = useSheetColors();
  const fill = { primary: c.primary, plain: c.raised, quiet: 'transparent', danger: `${c.danger}16` }[tone];
  const ink = { primary: c.onPrimary, plain: c.text, quiet: c.muted, danger: c.danger }[tone];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ busy, disabled: busy }}
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        grow && styles.grow,
        { backgroundColor: fill, opacity: busy || pressed ? 0.75 : 1 },
      ]}
    >
      {busy ? <ActivityIndicator size="small" color={ink} /> : null}
      <Text style={[styles.buttonText, { color: ink }]}>{label}</Text>
    </Pressable>
  );
}

export function SheetNote({ text, tone = 'muted' }: { text: string; tone?: 'muted' | 'amber' }) {
  const c = useSheetColors();
  return <Text style={[styles.note, { color: tone === 'amber' ? c.amber : c.muted }]}>{text}</Text>;
}

export function SheetLabel({ text }: { text: string }) {
  const c = useSheetColors();
  return <Text style={[styles.label, { color: c.muted }]}>{text}</Text>;
}

/** A short text in a box, with a title when something has to be done. */
export function SheetBox({ title, text, wrong = false }: { title?: string; text: string; wrong?: boolean }) {
  const c = useSheetColors();
  return (
    <View style={[styles.box, { backgroundColor: c.panel, borderColor: c.hairline }]}>
      {title === undefined ? null : <Text style={[styles.boxTitle, { color: c.text }]}>{title}</Text>}
      <Text style={[styles.note, { color: wrong ? c.danger : c.muted }]}>{text}</Text>
    </View>
  );
}

const Github = COMMAND_ICONS.brandGithub;

export function PlaceCards({
  places,
  picked,
  linked,
  onPick,
}: {
  places: readonly Place[];
  picked: Place;
  /** The places that have a link of this page. */
  linked: readonly Place[];
  onPick: (place: Place) => void;
}) {
  const c = useSheetColors();
  return (
    <View style={styles.section}>
      <SheetLabel text={SharePageCopy.where} />
      <View style={styles.row} accessibilityRole="radiogroup">
        {places.map((place) => {
          const on = place === picked;
          return (
            <Pressable
              key={place}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              onPress={() => onPick(place)}
              style={({ pressed }) => [
                styles.place,
                { borderColor: on ? c.text : c.hairline, backgroundColor: on || pressed ? c.raised : 'transparent' },
              ]}
            >
              <View style={styles.placeTop}>
                {place === 'claude' ? (
                  <AgentLogo icon="claude" size={18} />
                ) : place === 'github' && Github !== undefined ? (
                  <Github size={18} color={c.text} />
                ) : (
                  <Glyph name="device-desktop" size={18} color={c.text} />
                )}
                {linked.includes(place) ? <View style={[styles.dot, { backgroundColor: c.green }]} /> : null}
              </View>
              <Text numberOfLines={2} style={[styles.placeName, { color: c.text }]}>
                {SharePageCopy.place[place]}
              </Text>
              <Text numberOfLines={2} style={[styles.placeWhen, { color: c.muted }]}>
                {place === 'computer' ? SharePageCopy.whileOn : SharePageCopy.anyTime}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function AccountLine({ account, children }: { account: ClaudeAccount; children?: ReactNode }) {
  const c = useSheetColors();
  const name = useWasmMaskedText(account.name);
  return (
    <>
      <AgentLogo icon="claude" size={16} />
      <Text numberOfLines={1} style={[styles.accountName, { color: c.text }]}>
        {name}
      </Text>
      {account.plan ? <Text style={[styles.note, { color: c.muted }]}>{account.plan}</Text> : null}
      <View style={styles.grow} />
      {children}
    </>
  );
}

/** The Claude account the page goes to; a press shows the others under it. */
function AccountPicker({
  accounts,
  picked,
  onPick,
}: {
  accounts: readonly ClaudeAccount[];
  picked: string | undefined;
  onPick: (id: string) => void;
}) {
  const c = useSheetColors();
  const [open, setOpen] = useState(false);
  const chosen = accounts.find((account) => account.id === picked) ?? accounts[0];
  if (chosen === undefined) return null;
  const several = accounts.length > 1;
  return (
    <View style={styles.section}>
      <SheetLabel text={SharePageCopy.account} />
      <View style={[styles.panel, { backgroundColor: c.panel, borderColor: c.hairline }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          disabled={!several}
          onPress={() => setOpen((shown) => !shown)}
          style={styles.account}
        >
          <AccountLine account={chosen}>
            {several ? <Glyph name="chevron-down" size={16} color={c.muted} /> : null}
          </AccountLine>
        </Pressable>
        {open
          ? accounts
              .filter((account) => account.id !== chosen.id)
              .map((account) => (
                <Pressable
                  key={account.id}
                  accessibilityRole="button"
                  onPress={() => {
                    setOpen(false);
                    onPick(account.id);
                  }}
                  style={[styles.account, styles.accountUnder, { borderColor: c.hairline }]}
                >
                  <AccountLine account={account} />
                </Pressable>
              ))
          : null}
      </View>
    </View>
  );
}

const ended = (text: string): string => (/[.!?…]$/u.test(text.trim()) ? text.trim() : `${text.trim()}.`);

/** What claude.ai has to say about the page; `link` draws a link others can open. */
export function ClaudeBody({
  page,
  onCreate,
  onCancel,
  onLook,
  onCopy,
  onChat,
  copied,
  link,
}: {
  page: ClaudePage;
  onCreate: (accountId: string | undefined, anyway: boolean) => void;
  onCancel: () => void;
  onLook: () => void;
  onCopy: (url: string) => void;
  /** Does it in a chat instead; undefined where the computer can't. */
  onChat?: () => void;
  copied: boolean;
  link: (url: string, who: string) => ReactNode;
}) {
  const c = useSheetColors();
  const [picked, setPicked] = useState<string | null>(null);
  const maskedName = useWasmMaskedText(page.copy?.accountName ?? '');
  const accountId = picked ?? page.accountId ?? undefined;
  const accounts = <AccountPicker accounts={page.accounts} picked={accountId} onPick={setPicked} />;
  const copy = page.copy ?? null;
  const stays = copy === null ? null : SharePageCopy.earlierStays;
  // A newer version goes where the page is.
  const update = (): void => onCreate(copy?.accountId, false);
  if (!page.available) {
    return (
      <>
        <SheetNote text={SharePageCopy.fact.claude} />
        <SheetBox text={page.reason ?? SharePageCopy.needsClaude} />
      </>
    );
  }
  if (page.job?.state === 'making') {
    return (
      <>
        <View style={styles.making}>
          <ActivityIndicator size="small" color={c.text} />
          <Text style={[styles.makingText, { color: c.text }]}>{SharePageCopy.making}</Text>
        </View>
        <SheetNote text={SharePageCopy.makingWords} />
        <SheetButton label={SharePageCopy.cancel} onPress={onCancel} />
      </>
    );
  }
  if (page.job?.state === 'private') {
    return (
      <>
        <SheetBox title={SharePageCopy.privateTitle} text={`${ended(page.job.what)} ${stays ?? SharePageCopy.nothingYet}`} />
        <View style={styles.row}>
          <SheetButton grow label={SharePageCopy.anyway} onPress={() => onCreate(accountId, true)} />
          <SheetButton grow tone="primary" label={SharePageCopy.cancel} onPress={onCancel} />
        </View>
      </>
    );
  }
  if (page.job?.state === 'failed') {
    return (
      <>
        <SheetBox wrong text={`${ended(page.job.reason)} ${stays ?? SharePageCopy.nothingOnline}`} />
        {page.job.signIn ? <SheetNote text={SharePageCopy.signInThere} /> : null}
        {accounts}
        <View style={styles.row}>
          <SheetButton grow tone="primary" label={SharePageCopy.again} onPress={() => onCreate(accountId, false)} />
          {onChat === undefined ? null : <SheetButton tone="quiet" label={SharePageCopy.asChat} onPress={onChat} />}
        </View>
      </>
    );
  }
  if (copy === null) {
    return (
      <>
        <SheetNote text={SharePageCopy.fact.claude} />
        {accounts}
        <SheetButton tone="primary" label={SharePageCopy.create} onPress={() => onCreate(accountId, false)} />
      </>
    );
  }
  const openThere = (): void => void Linking.openURL(copy.url);
  // The link is that of the page this one is a newer version of.
  const older = copy.older === true ? <SheetNote text={SharePageCopy.earlierStays} /> : null;
  const who = { public: SharePageCopy.anyone, org: SharePageCopy.organization, users: SharePageCopy.people }[copy.access];
  if (who === undefined) {
    return (
      <>
        <SheetBox title={SharePageCopy.onlyYou} text={SharePageCopy.onlyYouWords} />
        {older}
        <SheetButton tone="primary" label={SharePageCopy.openClaude} onPress={openThere} />
        <View style={styles.row}>
          <SheetButton grow label={SharePageCopy.update} onPress={update} />
          <SheetButton
            grow
            label={page.looking === true ? SharePageCopy.checking : SharePageCopy.checkAgain}
            busy={page.looking === true}
            onPress={onLook}
          />
        </View>
        <SheetButton
          tone="quiet"
          label={copied ? SharePageCopy.linkCopied : SharePageCopy.copyAnyway}
          onPress={() => onCopy(copy.url)}
        />
      </>
    );
  }
  return (
    <>
      {link(copy.url, who)}
      {older}
      <View style={styles.row}>
        <SheetButton grow label={SharePageCopy.update} onPress={update} />
        <SheetButton grow tone="quiet" label={SharePageCopy.manage} onPress={openThere} />
      </View>
      <SheetNote text={SharePageCopy.inAccount(maskedName)} />
    </>
  );
}

/** The page as a file or for an agent, and the way back for answers given in a file. */
export function WithoutLink({
  copied,
  onWebPage,
  onReference,
  onImport,
}: {
  copied: boolean;
  onWebPage: () => void;
  onReference: () => void;
  onImport: () => void;
}) {
  const c = useSheetColors();
  const way = (icon: GlyphName, label: string, onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.button, styles.grow, { backgroundColor: c.raised, opacity: pressed ? 0.75 : 1 }]}
    >
      <Glyph name={icon} size={16} color={c.text} />
      <Text style={[styles.buttonText, { color: c.text }]}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={[styles.section, styles.without, { borderColor: c.hairline }]}>
      <SheetLabel text={SharePageCopy.without} />
      <View style={styles.row}>
        {way('file-down', SharePageCopy.webPage, onWebPage)}
        {way('robot', copied ? SharePageCopy.copied : SharePageCopy.forAgent, onReference)}
      </View>
      <SheetButton tone="quiet" label={SharePageCopy.importAnswers} onPress={onImport} />
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 8 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'stretch' },
  grow: { flex: 1 },
  button: {
    minHeight: 42,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  buttonText: { fontSize: 14, fontWeight: '600', textAlign: 'center', flexShrink: 1 },
  note: { fontSize: 13, lineHeight: 18 },
  label: { fontSize: 12.5, fontWeight: '500' },
  box: { padding: 12, borderRadius: 10, borderWidth: 1, gap: 3 },
  boxTitle: { fontSize: 14, fontWeight: '600' },
  place: { flex: 1, minWidth: 0, borderWidth: 1, borderRadius: 10, padding: 10, gap: 3 },
  placeTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 2 },
  placeName: { fontSize: 13, fontWeight: '600' },
  placeWhen: { fontSize: 12 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  panel: { borderRadius: 10, borderWidth: 1, overflow: 'hidden' },
  account: { minHeight: 44, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 9 },
  accountUnder: { borderTopWidth: 1 },
  accountName: { fontSize: 14, flexShrink: 1 },
  making: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  makingText: { fontSize: 14, fontWeight: '500' },
  without: { borderTopWidth: 1, paddingTop: 12, marginTop: 2 },
});
