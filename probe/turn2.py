#!/usr/bin/env python3
"""turn2.py [variant[:from[-to]] ...]   W1750's iPhone Simulator test on the Mac16. Python 3.9, nothing to install.

Takes a COPY of the Release simulator build of G3dn8 (never changes the original), puts the test page's JavaScript in
(main2.js, then repair2.js), turns the over-the-air updates off in the copy and signs it ad hoc. Starts it in a simulator of its
own, in this folder's own device set, without a Simulator window. idb taps the test page's two buttons. The page opens and
removes made-up sheets in 90 combinations; after each batch a tap has to count up, or taps are dead.
It pairs with nothing, opens no port, answers no question of iOS or macOS, deletes nothing. SIGTERM ends what it started.
Default: see main(). To go on after a stop: turn2.py repair:36-44 repair:54-62
Against turn.py: a step can name its last case, and an app that has gone (a crash) is told apart from one whose taps are dead.
"""
import hashlib, json, os, plistlib, shutil, signal, subprocess, sys, time

D = '/Users/madda/.local/share/agent-work/ghostex/mac16-14.3.0-tests/g3y6i-phone'
SOURCE = os.path.dirname(D) + '/g3dn8-phone/dd/Build/Products/Release-iphonesimulator/Ghostex.app'
ID = 'com.maddada.ghostex.ios'
BUNDLES = {'main': '70568e3ee6a0a4b5c8c821e710570285c676ec3317afffd70149ca88a0214bde', 'repair': 'fadbeb2db9d78e2fe86a7858ac691aad26370518ad290fefabf31c73d8dc9b08'}
TYPE = 'com.apple.CoreSimulator.SimDeviceType.iPhone-17'
RUNTIME = 'com.apple.CoreSimulator.SimRuntime.iOS-27-1'
LIMIT = 14 * 60
BATCH = 12

began = time.time()
SET = D + '/devices'
RUN = D + '/run-' + time.strftime('%H%M%S')
SOCK = D + '/i' + time.strftime('%H%M%S')
env = dict(os.environ, DEVELOPER_DIR='/Applications/Xcode.app/Contents/Developer', LANG='en_US.UTF-8',
           PATH='/opt/homebrew/bin:/Users/madda/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin')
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
    """The page's buttons that can be seen: first word of the label to (x, y, words)."""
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
        words = label.split(' ')
        if words[0] in ('next', 'taps', 'vanish') and len(words) > 1 and words[1].isdigit():
            f = item['frame']
            found.setdefault(words[0], (int(f['x'] + f['width'] / 2), int(f['y'] + f['height'] / 2), words))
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


def verdict():
    return 'APP CRASHED' if gone() else 'TAPS DEAD'


def alive(places):
    """Taps where "taps" stands and says whether the page counted it. The place is known from before, so a window over it doesn't matter."""
    x, y, _ = places['taps']
    before = look().get('taps')
    ui('tap', str(x), str(y))
    time.sleep(0.8)
    after = look().get('taps')
    return bool(before and after and int(after[2][1]) == int(before[2][1]) + 1)


def page(variant, begin, size):
    start(begin, size)
    places = until(lambda f: 'next' in f and 'taps' in f, 40)
    if places is None:
        raise Stop('%s: the test page does not come up, see %s' % (variant, shot('no-page')))
    words = places['next'][2]
    if words[4] != variant or int(words[1]) != begin:
        raise Stop('%s: another page is up: %s' % (variant, ' '.join(words)))
    if not alive(places):
        raise Stop('%s: a fresh page takes no taps, so the test proves nothing, see %s' % (variant, shot('fresh')))
    return places


def batch(places, size):
    """Runs the next batch. True when the page still takes taps after it."""
    x, y, words = places['next']
    ui('tap', str(x), str(y))
    goal = min(int(words[1]) + size, int(words[2]))
    done = until(lambda f: 'next' in f and f['next'][2][1] == str(goal) and f['next'][2][3] == 'idle', 20 + size * 6)
    # Up to three tries: one tap can get lost on a busy Mac, a window that is stuck stays.
    return done is not None and any(alive(places) for _ in range(3))


def timeleft():
    return LIMIT - (time.time() - began)


def install(variant):
    app = '%s/app-%s/Ghostex.app' % (D, variant)
    if not os.path.exists(app):
        shutil.copytree(SOURCE, app, symlinks=True)
    shutil.copyfile('%s/%s2.js' % (D, variant), app + '/main.jsbundle')
    plist = app + '/Expo.plist'
    with open(plist, 'rb') as f:
        values = plistlib.load(f)
    values['EXUpdatesEnabled'] = False
    with open(plist, 'wb') as f:
        plistlib.dump(values, f)
    run(['codesign', '--force', '--sign', '-', '--preserve-metadata=entitlements', app])
    sim('install', device, app, limit=120)


def control():
    """The check of the check: an empty window left over the page has to be called dead."""
    places = page('main', 0, BATCH)
    start(0, BATCH, control=1)
    time.sleep(8)
    dead = not any(alive(places) for _ in range(3))
    shot('control')
    if not dead:
        raise Stop('the control failed: taps count although a window lies over the page')
    say('control: an empty window over the page is recognised as dead')


def vanish():
    """A finger is on a button as it goes away. Then six single taps: which of them count? Compared with six taps without it."""
    for kind in (0, 1, 2):
        start(0, 1, vanish=kind)
        places = until(lambda f: 'taps' in f and (kind == 0 or 'vanish' in f), 40)
        if places is None:
            raise Stop('vanish: the test page does not come up, see %s' % shot('no-page'))
        if kind:
            x, y, _ = places['vanish']
            ui('tap', str(x), str(y), '--duration', '0.7')
            time.sleep(1)
            if 'vanish' in look():
                raise Stop('vanish %d: the button is still there, see %s' % (kind, shot('vanish')))
        counted = ['yes' if alive(places) else 'NO' for _ in range(6)]
        results.append('vanish %d (%s): the six taps after it counted: %s%s' % (
            kind, ('no button', 'ordinary button', 'button that keeps its touch')[kind], ' '.join(counted), ', APP CRASHED' if gone() else ''))
        say(results[-1])


def variant_run(variant, begin, last):
    size = min(BATCH, last + 1 - begin) if last is not None else BATCH
    places = page(variant, begin, size)
    total = int(places['next'][2][2])
    if last is not None:
        total = min(total, last + 1)
    dead = []
    at = begin
    while at < total:
        if timeleft() < BATCH * 5 + 30:
            results.append('%s: NOT FINISHED, go on with %s:%d-%d; dead so far: %s' % (variant, variant, at, total - 1, dead or 'none'))
            return
        end = min(at + BATCH, total)
        if end - at != size:
            size = end - at
            places = page(variant, at, size)
        if batch(places, size):
            say('%s: cases %d to %d ran, taps work' % (variant, at, end - 1))
            places = until(lambda f: 'next' in f and 'taps' in f, 5) or places
        else:
            say('%s: %s in cases %d to %d, %s' % (variant, verdict(), at, end - 1, shot('dead-%s-%d' % (variant, at))))
            for one in range(at, end):
                if timeleft() < 60:
                    break
                if not batch(page(variant, one, 1), 1):
                    what = verdict()
                    dead.append('%d %s' % (one, what))
                    say('%s: %s with case %d alone, %s' % (variant, what, one, shot('dead-%s-case-%d' % (variant, one))))
            if not any(str(one) == item.split(' ')[0] for one in range(at, end) for item in dead):
                dead.append('%d-%d together only' % (at, end - 1))
            if end < total:
                size = min(BATCH, total - end)
                places = page(variant, end, size)
        at = end
    results.append('%s: all cases %d to %d ran, dead: %s' % (variant, begin, total - 1, dead or 'none'))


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
    steps = sys.argv[1:] or ['control', 'vanish', 'main:54-62', 'main:72-89', 'repair:0-44', 'repair:54-62', 'repair:72-89', 'repair:45-47']
    ok = False
    try:
        if shutil.disk_usage(D).free < 25 * 1000 ** 3:
            raise Stop('under 25 GB free')
        for variant, right in BUNDLES.items():
            with open('%s/%s2.js' % (D, variant), 'rb') as f:
                if hashlib.sha256(f.read()).hexdigest() != right:
                    raise Stop('%s2.js is not the file that was sent' % variant)
        if not os.path.exists(SOURCE + '/main.jsbundle'):
            raise Stop('no build to copy')
        say('a simulator of its own')
        if not os.path.exists(D + '/udid'):
            made = sim('create', 'g3y6i-phone', TYPE, RUNTIME).strip()
            with open(D + '/udid', 'w') as f:
                f.write(made)
        with open(D + '/udid') as f:
            device = f.read().strip()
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
        installed = None
        for step in steps:
            name, _, cases = step.partition(':')
            begin, _, last = cases.partition('-')
            variant = 'main' if name in ('control', 'vanish') else name
            if installed != variant:
                say('the copy with %s.js' % variant)
                install(variant)
                installed = variant
            if name == 'control':
                control()
            elif name == 'vanish':
                vanish()
            else:
                variant_run(variant, int(begin or 0), int(last) if last else None)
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
