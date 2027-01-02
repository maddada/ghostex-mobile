#!/usr/bin/env python3
"""Offline Inbox controls on the existing cloned iPhone. Use turn3.py [main] [repair]."""
import hashlib, json, os, plistlib, shutil, signal, subprocess, sys, time

D = os.path.dirname(os.path.realpath(__file__))
ID = 'com.maddada.ghostex.ios'
BUNDLES = {'main': 'e8ce2f6a74293fdf0c9886cad9b0125c130098d49970c809daba2e6eb0b8badf', 'repair': '59dc10757569655dc90592d14153223ada2fc2316f4fc527fffe1abb8cb92338'}
LIMIT = 14 * 60

began = time.time()
SET = D + '/devices'
RUN = D + '/run-' + time.strftime('%H%M%S')
SOCK = D + '/i' + time.strftime('%H%M%S')
env = dict(os.environ, DEVELOPER_DIR='/Applications/Xcode.app/Contents/Developer', LANG='en_US.UTF-8',
           PATH='/opt/homebrew/bin:' + os.path.expanduser('~/.local/bin') + ':/usr/bin:/bin:/usr/sbin:/sbin')
device = None
companion = None
app_pid = None
results = []
shots = 0


class Stop(Exception):
    pass


def say(text):
    print('== %s %s' % (time.strftime('%I:%M:%S %p'), text), flush=True)


def run(command, limit=60, check=True):
    done = subprocess.run(command, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=limit)
    if check and done.returncode != 0:
        raise Stop('%s: %s' % (' '.join(command[:5]), done.stderr.decode('utf8', 'replace').strip()[-300:]))
    return done.stdout.decode('utf8', 'replace')


def sim(*args, **more):
    return run(['xcrun', 'simctl', '--set', SET] + list(args), **more)


def ui(*args):
    try:
        return run(['idb', '--companion', SOCK, 'ui'] + list(args), limit=25, check=False)
    except subprocess.TimeoutExpired:
        return ''


def shot(name):
    global shots
    shots += 1
    path = '%s/%02d-%s.png' % (RUN, shots, name)
    sim('io', device, 'screenshot', path, check=False)
    return path


def look():
    """Visible labels and their centres."""
    try:
        seen = json.loads(ui('describe-all') or '[]')
    except ValueError:
        return {}
    found = {}
    for item in seen:
        label = item.get('AXLabel') or ''
        # An alert of iOS has such a button. Nobody answers it: the run ends.
        if item.get('type') == 'Button' and label in ('Allow', "Don\u2019t Allow", "Don't Allow", 'Allow Once'):
            shot('question')
            raise Stop('iOS asks something, it stays unanswered')
        if label and item.get("frame"):
            f = item['frame']
            found.setdefault(label, (int(f['x'] + f['width'] / 2), int(f['y'] + f['height'] / 2)))
    return found


def until(test, seconds):
    end = time.time() + seconds
    while True:
        found = look()
        if test(found):
            return found
        if time.time() > end:
            return None
        time.sleep(0.5)


def start(begin, size, control=0, vanish=0):
    global app_pid
    sim('terminate', device, ID, check=False)
    started = sim('launch', device, ID, '-probeFrom', str(begin), '-probeSize', str(size), '-probeControl', str(control),
                  '-probeVanish', str(vanish))
    app_pid = int(started.strip().split(': ')[-1])


def gone():
    """Whether the app itself has ended. An app in the simulator is a process of the Mac."""
    try:
        os.kill(app_pid, 0)
        return False
    except ProcessLookupError:
        return True


def timeleft():
    return LIMIT - (time.time() - began)


def install(variant):
    app = '%s/app-%s/Ghostex.app' % (D, variant)
    shutil.copyfile('%s/%s3.js' % (D, variant), app + '/main.jsbundle')
    plist = app + '/Expo.plist'
    with open(plist, 'rb') as f:
        values = plistlib.load(f)
    values['EXUpdatesEnabled'] = False
    with open(plist, 'wb') as f:
        plistlib.dump(values, f)
    run(['codesign', '--force', '--sign', '-', '--preserve-metadata=entitlements', app])
    sim('install', device, app, limit=120)


def control_run(variant):
    routes = [
        ('Chat card', 'Blue'),
        ('Reader card', 'Snooze', 'Indefinite'),
        ('Chat card', 'More for Pings', 'Dismiss all'),
        ('Chat card', 'hold', 'Discard'),
        ('Chat card', 'hold', 'Snooze', 'Snooze until you bring it back'),
        ('Chat card', 'More for Pings', 'Snooze all', 'Snooze until you bring it back'),
        ('Chat card', 'swipe', 'Snooze until you bring it back'),
        ('Reader card', 'Blue'),
    ]
    def launch():
        start(0, 1)
        if not until(lambda f: variant + ' 0 ready' in f and 'taps 0' in f, 35):
            raise Stop('startup failed %s %s' % (list(look())[:15], shot('startup')))
    def press(label, hold=False, swipe=False):
        where = until(lambda f: label in f, 5)
        if not where:
            return False
        x, y = where[label]
        if swipe:
            x = max(48, min(x, 170))
            ui('swipe', str(x), str(y), str(x+155), str(y), '--duration', '0.4')
        else:
            ui('tap', str(x), str(y), '--duration', '0.75' if hold else '0.1')
        time.sleep(0.55)
        return True
    launch()
    step = 0
    for route in routes:
        if timeleft() < 55:
            raise Stop('time low at ' + str(route))
        name = variant + ' ' + ' > '.join(route)
        step += 1
        for action in route:
            if not press('Sample' if action in ('hold','swipe') else action, action == 'hold', action == 'swipe'):
                break
        else:
            if until(lambda f: '%s %d done' % (variant, step) in f, 2):
                found = look()
                counts = {k:int(label.split()[1]) for k in ('tab','taps') for label in found if label.startswith(k + ' ')}
                if len(counts) == 2:
                    hits = []
                    for key in ('tab','taps','tab','taps'):
                        before = counts[key]
                        if not press('%s %d' % (key,before)):
                            hits.append('missing')
                            break
                        now = look()
                        if '%s %d' % (key,before+1) in now:
                            hits.append('yes')
                            counts[key] += 1
                        else:
                            hits.append('NO')
                    results.append(name + ' tab/taps/tab/taps ' + ' '.join(hits))
                    say(results[-1])
                    if hits == ['yes']*4:
                        continue
                    shot("lost")
                    if "yes" in hits and not gone():
                        continue
        results.append(name + ' incomplete, ' + ('crash' if gone() else str(list(look())[:20])) + ' ' + shot('incomplete'))
        say(results[-1])
        launch()
        step = 0


def finish():
    say('ending')
    if device:
        sim('terminate', device, ID, check=False)
    if companion:
        companion.terminate()
    if device:
        sim('shutdown', device, check=False)


def main():
    global device, companion
    signal.signal(signal.SIGTERM, lambda *_: sys.exit('stopped from outside'))
    signal.signal(signal.SIGINT, lambda *_: sys.exit('stopped from outside'))
    os.makedirs(RUN)
    os.makedirs(SET, exist_ok=True)
    steps = sys.argv[1:] or ['main', 'repair']
    if not all(step in BUNDLES for step in steps):
        raise Stop('unknown variant')
    ok = False
    try:
        if shutil.disk_usage(D).free < 25 * 1000 ** 3:
            raise Stop('under 25 GB free')
        for variant, right in BUNDLES.items():
            with open('%s/%s3.js' % (D, variant), 'rb') as f:
                if hashlib.sha256(f.read()).hexdigest() != right:
                    raise Stop('%s3.js is not the file that was sent' % variant)
        if not all(os.path.isdir(D + '/app-' + name + '/Ghostex.app') for name in steps):
            raise Stop('missing test copy')
        say('a simulator of its own')
        with open(D + '/udid') as f:
            device = f.read().strip()
        if not device or not os.path.isdir(os.path.join(SET, device)) or len(device) != 36 or any(c not in '0123456789ABCDEF-' for c in device.upper()):
            device = None
            raise Stop('invalid or missing cloned device')
        sim('boot', device)
        sim('bootstatus', device, limit=240)
        with open(RUN + '/idb.log', 'wb') as log:
            companion = subprocess.Popen(['idb_companion', '--udid', device, '--device-set-path', SET, '--only', 'simulator',
                                          '--grpc-domain-sock', SOCK], env=env, stdout=log, stderr=log)
        for _ in range(40):
            if os.path.exists(SOCK):
                break
            time.sleep(0.5)
        else:
            raise Stop('idb made no socket')
        for variant in steps:
            install(variant)
            control_run(variant)
        ok = True
    except (Stop, subprocess.TimeoutExpired) as stop:
        results.append('STOP: %s' % stop)
    finally:
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        finish()
        for line in results:
            say('RESULT ' + line)
        say('END after %d s, %s, pictures and logs in %s' % (time.time() - began, 'complete' if ok else 'not complete', RUN))
    sys.exit(0 if ok else 1)


main()
