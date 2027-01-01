import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

import { GxAirCopy } from '../../copy/gxAir';
import { SaveFileCopy } from '../../copy/savePhoneFile';
import { downloadFolderName, pickDownloadFolder, readDownloadFolder, savesToDownloads, useDownloadFolder } from '../../files/downloadFolder';
import { useSettingsStore } from '../../settings/store';
import { setTimeFormat, useTimeFormat } from '../../settingsSync/timeFormat';
import type { TimeFormat } from '../../time/clock';
import { SettingsSection } from './SectionBoundary';
import {
  Caption,
  LinkRow,
  PickerRow,
  type RowCardSpec,
  SettingsGroup,
  SettingsScreenLayout,
  ToggleRow,
} from './SettingsControls';
import { LANGUAGES, loadLanguageFile, t } from '../../i18n';
import { DOWNLOAD_FAILURE_SENTENCES, useLanguageFileStatus, type LanguageFileStatus } from '../../i18n/languageFile';

/** Each language in its own name, never translated. */
const LANGUAGE_OPTIONS = LANGUAGES.map(({ code, name }) => ({ value: code, label: name }));

const TIME_FORMAT_OPTIONS: { value: TimeFormat; label: string }[] = [
  { value: '12h', label: '1:30 PM' },
  { value: '24h', label: '13:30' },
];

/**
 * Settings › General: the language of the app's own words, how times are written, and Bots mode. It took the place of the Experience page, whose
 * levels are gone (CDXC:Experience 2026-12-27 in packages/settings-catalog/src/agents_in_terminal.rs); the switches a
 * level set are on Settings › Chat and Settings › Sessions, each as it was saved.
 */
export default function GeneralPage() {
  const settings = useSettingsStore((state) => state.settings);
  const patchSettings = useSettingsStore((state) => state.patchSettings);
  const setSetting = useSettingsStore((state) => state.setSetting);
  const timeFormat = useTimeFormat();
  const languageFile = useLanguageFileStatus();
  const [languageDetails, setLanguageDetails] = useState(false);

  return (
    <SettingsScreenLayout>
      {/*
        CDXC:Languages 2026-12-03 DECISION: the user picked "A Language row in Settings" (Q5830, "settings only"): the
        first row of Settings › General, as on the computer, with no prompt offering a language; English until one is
        picked (Q5831). Each language is listed in its own name.
      */}
      <SettingsSection name="settings:general:language">
        <SettingsGroup>
          <PickerRow
            label="Language"
            help="The language of Ghostex's own menus and settings. Chats and what agents write stay as they are."
            value={settings.language}
            options={LANGUAGE_OPTIONS}
            onChange={(next) => setSetting('language', next)}
            card={languageFileCard(languageFile, settings.language, languageDetails, () =>
              setLanguageDetails((open) => !open),
            )}
          />
        </SettingsGroup>
        <LanguageFileStatusLine status={languageFile} language={settings.language} />
      </SettingsSection>
      <SettingsSection name="settings:general:time-format">
        <SettingsGroup>
          <PickerRow
            label="Time format"
            help="How Ghostex and your agents write the time of day, on all your computers and your phone."
            value={timeFormat}
            options={TIME_FORMAT_OPTIONS}
            onChange={(next) => void setTimeFormat(next)}
          />
        </SettingsGroup>
      </SettingsSection>
      {Platform.OS === 'android' && !savesToDownloads() ? (
        <SettingsSection name="settings:general:downloads">
          <SettingsGroup>
            <DownloadFolderRow />
          </SettingsGroup>
        </SettingsSection>
      ) : null}
      <SettingsSection name="settings:general:gx-air">
        <SettingsGroup>
          <ToggleRow
            label="Bots mode (beta)"
            help={GxAirCopy.settingHelp}
            value={settings.gxAirEnabled}
            onValueChange={(next) => patchSettings({ gxAirEnabled: next, gxAirShown: false })}
          />
        </SettingsGroup>
      </SettingsSection>
    </SettingsScreenLayout>
  );
}

/** The folder Download saves into on Android; the iPhone's share sheet asks each time. */
function DownloadFolderRow() {
  const uri = useDownloadFolder((state) => state.uri);
  useEffect(() => void readDownloadFolder(), []);
  return (
    <LinkRow
      title={SaveFileCopy.folderRow}
      help={SaveFileCopy.folderHelp}
      value={uri === null ? SaveFileCopy.folderNone : downloadFolderName(uri)}
      choices
      onPress={() => void pickDownloadFolder()}
    />
  );
}

function languageName(code: string): string {
  return LANGUAGES.find((language) => language.code === code)?.name ?? code;
}

function sizeLabel(bytes: number): string {
  return bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.ceil(bytes / 1000))} KB`;
}

/**
 * Under the Language row while the picked language's file downloads (src/i18n/languageFile.ts); a failed download is
 * the row's own error card (`languageFileCard`).
 *
 * CDXC:Languages 2026-12-03 DECISION: the user picked "Language row while downloading: status line", and the phone
 * follows the computer: "Downloading Deutsch (220 KB)…", then on failure "Couldn't download Deutsch, so Ghostex stays
 * in English." with Try again. The failure is a notice card inside the Language row since 2026-12-09
 * (CDXC:Settings 2026-12-09 on `RowCard` in SettingsControls.tsx).
 */
function LanguageFileStatusLine({ status, language }: { status: LanguageFileStatus; language: string }) {
  if (status.phase !== 'downloading' || status.code !== language) return null;
  return (
    <Caption>
      {t('Downloading {language} ({size})…')
        .replace('{language}', languageName(status.code))
        .replace('{size}', sizeLabel(status.sizeBytes))}
    </Caption>
  );
}

/**
 * The Language row's error card after the picked language's file failed to download: what happened and why, Try again,
 * and the raw error behind Details (CDXC:Languages 2026-12-10 in src/i18n/languageFile.ts), as on the computer.
 */
function languageFileCard(
  status: LanguageFileStatus,
  language: string,
  detailsOpen: boolean,
  toggleDetails: () => void,
): RowCardSpec | null {
  if (status.phase !== 'failed' || status.code !== language) return null;
  const plain = `${t("Couldn't download {language}, so Ghostex stays in English.").replace(
    '{language}',
    languageName(status.code),
  )} ${t(DOWNLOAD_FAILURE_SENTENCES[status.reason])}`;
  const raw = status.error.trim();
  return {
    tone: 'error',
    title: t('Language download failed'),
    detail: detailsOpen && raw !== '' ? `${plain}\n\n${raw}` : plain,
    action: { label: 'Try again', onPress: loadLanguageFile },
    secondaryAction: raw === '' ? null : { label: detailsOpen ? 'Hide details' : 'Details', onPress: toggleDetails },
  };
}
