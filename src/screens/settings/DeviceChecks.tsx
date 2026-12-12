import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { checkExistingDeviceLink } from '../../chat/rust/machine-link';
import { linkStatusColor } from '../../components/sessions/ConnectionsSheet';
import type { ConnectionEntry } from '../../components/sessions/useConnectionEntries';
import { isDemoMachine } from '../../demo/identity';
import { tailscaleOnPhone } from '../../machines/easyConnectRoute';
import { useAppearance } from '../../theme/useAppearance';
import { Caption, LinkRow, SectionHeader, useSettingsStyles } from './SettingsControls';

type Device = Record<string, unknown>;
type Report = { summary: string; devices: Device[]; warnings?: string[] };

function field(device: Device, key: string, fallback = 'Unknown') {
  const value = device[key];
  return typeof value === 'string' && value.trim() ? value : fallback;
}

function DeviceRow({ device, stale }: { device: Device; stale: boolean }) {
  const [open, setOpen] = useState(false);
  const appearance = useAppearance();
  const styles = useSettingsStyles();
  const get = (key: string, fallback?: string) => field(device, key, fallback);
  const state = get('state');
  const color =
    stale || (state !== 'failed' && state !== 'live')
      ? undefined
      : linkStatusColor(state === 'live' ? 'connected' : 'failed', appearance);
  const lines = [
    `Tailscale ${get('tailscale')} ${get('address', '')}`.trim(),
    `Easy Connect ${get('easyConnect')} · SSH ${get('ssh')}`,
    `Last seen ${get('lastSeen')}`,
    get('fix', ''),
  ];
  const detail = get('detail', '');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      onPress={() => setOpen(!open)}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
    >
      <View style={styles.linkText}>
        <Text style={styles.linkTitle}>
          {get('name')} · {get('platform')}
        </Text>
        <Text style={[styles.linkDescription, color ? { color } : null]}>
          {stale ? 'Stale' : state} · Agent access {get('agents')}
        </Text>
        <Text style={styles.linkDescription}>{lines.filter(Boolean).join('\n')}</Text>
        {open ? (
          <Text style={styles.linkDescription}>
            {get('route')}
            {device.kind === 'computer' ? ` · ${get('id')}` : ''}
            {detail ? `\n${detail}` : ''}
          </Text>
        ) : null}
      </View>
      <Text style={styles.linkDescription}>{open ? '−' : '+'}</Text>
    </Pressable>
  );
}

// Native status reads can stall before the HTTP request has a chance to
// start. One late computer must not keep the whole sheet in Checking.
async function withinCheckDeadline<T>(read: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      read,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), 18_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function readReport(entry: ConnectionEntry): Promise<Report> {
  if (entry.status !== 'connected' && entry.status !== 'slow') {
    return { summary: 'No active route. Open the computer above to check its connection.', devices: [] };
  }
  try {
    const answer = await withinCheckDeadline(checkExistingDeviceLink(entry.machine.id));
    if (answer?.error?.message === 'Checks already running. Try again shortly.') {
      return { summary: answer.error.message, devices: [] };
    }
    if (answer && answer.error === null) {
      const result = answer.result as Record<string, unknown> | null;
      if (result?.schemaVersion === 1 && Array.isArray(result.devices)) {
        return {
          summary: `From ${entry.name} · ${field(result, 'checkedAt')}`,
          devices: result.devices.filter((d) => d && typeof d === 'object'),
          warnings: Array.isArray(result.warnings) ? result.warnings.filter((s) => typeof s === 'string') : [],
        };
      }
    }
  } catch {
    // A missing report must not clear results from other computers or reconnect this one.
  }
  return { summary: 'No report. Check the connection and Ghostex version on this computer.', devices: [] };
}

export function DeviceChecks({ entries }: { entries: ConnectionEntry[] }) {
  const styles = useSettingsStyles();
  const [reports, setReports] = useState<Map<string, Report>>(new Map());
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [phone, setPhone] = useState<string | null>(null);
  useEffect(() => {
    if (!reports.size) return;
    const timeout = setTimeout(() => setStale(true), 300_000);
    return () => clearTimeout(timeout);
  }, [reports]);
  const computers = entries.filter(({ machine }) => !isDemoMachine(machine));
  if (!computers.length) return null;

  const check = async () => {
    if (busy) return;
    setBusy(true);
    setReports(new Map());
    setStale(false);
    try {
      const [tailscale, results] = await Promise.all([
        withinCheckDeadline(tailscaleOnPhone()).catch(() => null),
        Promise.all(computers.map(async (entry) => [entry.machine.id, await readReport(entry)] as const)),
      ]);
      setPhone(tailscale == null ? 'Unknown' : tailscale ? 'Up' : 'Down');
      setReports(new Map(results));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <SectionHeader title="Device checks" />
      <LinkRow
        title={busy ? 'Checking…' : reports.size ? 'Recheck all' : 'Check all'}
        description="Ask connected computers about their outgoing links. No chats are changed."
        onPress={() => void check()}
      />
      {stale ? <Caption>Over five minutes old. Recheck to see current access.</Caption> : null}
      {phone && !busy ? (
        <Caption>This phone · Tailscale {phone} · Incoming agent access does not apply.</Caption>
      ) : null}
      {computers.map(({ machine, name }) => {
        const report = reports.get(machine.id);
        if (!report) return null;
        return (
          <View key={machine.id} style={{ gap: 8, marginVertical: 10 }}>
            <Text style={styles.linkTitle}>{report.devices.length ? report.summary : name}</Text>
            {!report.devices.length ? <Caption>{report.summary}</Caption> : null}
            {report.devices.map((device) => (
              <DeviceRow key={field(device, 'id')} device={device} stale={stale} />
            ))}
            {report.warnings?.map((line) => (
              <Caption key={line}>{line}</Caption>
            ))}
          </View>
        );
      })}
      {reports.size ? (
        <Caption>
          Unknown means no current measurement. Channel live confirms read access to the session list and a temporary
          diagnostic exchange. Older computers may need an update for these checks. No model starts.
        </Caption>
      ) : null}
    </>
  );
}
