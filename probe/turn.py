#!/usr/bin/env python3
"""turn.py   W1659's iPhone Simulator look on the Mac16: a question's answer field and Send stay over the keyboard. Python 3.9.

Puts the test page's JavaScript (probe.js) into the copy of the app that lies in this folder (app/Ghostex.app), turns the
over-the-air updates off in it and signs it ad hoc. Starts it in the simulator named in the file udid, in this
folder's own device set, without a Simulator window. idb taps the page's answer field and types a made-up answer, in three modes:
upright, low (the room of a phone on its side) and, as the check of the check, upright without the lift, where the field has to be covered.
It pairs with nothing, opens no port, answers no question of iOS or macOS, deletes nothing. SIGTERM ends what it started.
"""
import hashlib, json, os, plistlib, shutil, signal, subprocess, sys, time

D = '/Users/madda/.local/share/agent-work/ghostex/mac16-14.3.0-tests/g4fyy-phone'
APP = D + '/app/Ghostex.app'
ID = 'com.maddada.ghostex.ios'
PAGE = 'bc020716e7fac0dcbdaec49e58eeb75c0d2d4b325f221465654fc531780c9c37'
LIMIT = 14 * 60
ANSWER = 'Lemon cake by the door and the plum tart behind it, then the carrot cake on the high stand, and please keep the wedding sampler in the cool room'

began = time.time()
SET = D + '/devices'
RUN = D + '/run-' + time.strftime('%H%M%S')
SOCK = D + '/i' + time.strftime('%H%M%S')
env = dict(os.environ, DEVELOPER_DIR='/Applications/Xcode.app/Contents/Developer', LANG='en_US.UTF-8',
           PATH='/opt/homebrew/bin:/Users/madda/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin')
device = None
companion = None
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
    if os.path.exists(RUN + '/seen.json'):
        shutil.copyfile(RUN + '/seen.json', path[:-3] + 'json')
    return path


def look():
    """What the page shows: its state line as a dict, and the frames of the answer field, Send and the page's own button."""
    try:
        seen = json.loads(ui('describe-all') or '[]')
    except ValueError:
        return {}
    found = {}
    with open(RUN + '/seen.json', 'w') as f:
        json.dump(seen, f, indent=1)
    for item in seen:
        label = item.get('AXLabel') or ''
        # An alert of iOS has such a button. Nobody answers it: the run ends.
        if item.get('type') == 'Button' and label in ('Allow', "Don\u2019t Allow", "Don't Allow", 'Allow Once'):
            shot('question')
            raise Stop('iOS asks something, it stays unanswered')
        f = item.get('frame') or {}
        words = label.split(' ')
        if words[0] == 'state' and len(words) == 9:
            found['state'] = dict(zip(words[1::2], words[2::2]))
        elif label in ('down', 'Cancel') or label.startswith(('Your answer', 'Send answer')):
            found[label[:11]] = (f['x'], f['y'], f['width'], f['height'], str(item.get('AXValue') or ''))
    return found


def until(test, seconds):
    end = time.time() + seconds
    while True:
        found = look()
        if 'state' in found and test(found):
            return found
        if time.time() > end or timeleft() < 30:
            return None
        time.sleep(0.5)


def now():
    found = until(lambda f: 'Your answer' in f, 8)
    if found is None:
        raise Stop('the page shows no answer field any more, see %s' % shot('no-field'))
    return found


def timeleft():
    return LIMIT - (time.time() - began)


def tap(frame):
    ui('tap', str(int(frame[0] + frame[2] / 2)), str(int(frame[1] + frame[3] / 2)))


def over_keyboard(found):
    """Whether the answer field and Send both stand wholly over the keyboard."""
    top = int(found['state']['keyboard'])
    field = found.get('Your answer')
    buttons = [found.get('Cancel'), found.get('Send answer')]
    return (top > 0 and field is not None and field[3] > 0
            and all(f is not None and f[3] > 0 and field[1] + field[3] <= f[1] + 1
                    and f[1] + f[3] <= top + 1 for f in buttons))


def note(name, good, found):
    def part(key):
        f = found.get(key)
        return 'not seen' if f is None else '%d to %d' % (f[1], f[1] + f[3])
    results.append('%s %s: %s; field %s, Cancel %s, Send %s' % ('GOOD' if good else 'BAD', name,
                   ' '.join('%s %s' % pair for pair in found['state'].items()), part('Your answer'), part('Cancel'), part('Send answer')))
    say(results[-1])


def install():
    app = APP
    shutil.copyfile(D + '/probe.js', app + '/main.jsbundle')
    plist = app + '/Expo.plist'
    with open(plist, 'rb') as f:
        values = plistlib.load(f)
    values['EXUpdatesEnabled'] = False
    with open(plist, 'wb') as f:
        plistlib.dump(values, f)
    run(['codesign', '--force', '--sign', '-', '--preserve-metadata=entitlements', app])
    sim('install', device, app, limit=120)


def mode_run(mode, name):
    sim('terminate', device, ID, check=False)
    sim('launch', device, ID, '-probeMode', str(mode))
    found = until(lambda f: f['state']['mode'] == str(mode) and 'Your answer' in f and 'down' in f, 60)
    if found is None:
        raise Stop('%s: the test page does not come up, see %s' % (name, shot('no-page')))
    time.sleep(1)
    shot(name + '-1-rest')
    tap(found['Your answer'])
    if until(lambda f: f['state']['keyboard'] != '0', 15) is None:
        raise Stop('%s: no keyboard on the screen, so nothing is shown by this, see %s' % (name, shot('no-keyboard')))
    time.sleep(1.5)
    found = look() if mode == 2 else now()
    shot(name + '-2-keyboard')
    if mode == 2:
        top = int(found['state']['keyboard'])
        field = found.get('Your answer')
        if field is None:
            results.append('CHECK PICTURE: without the lift there is no accessible field above the keyboard')
        else:
            note('counter-check: without the lift the field is covered', top > 0 and field[1] + field[3] > top, found)
        return
    note(name + ', keyboard up', over_keyboard(found) and found['state']['inbox'] == ('gone' if mode == 1 else 'shown'), found)
    ui('text', ANSWER)
    time.sleep(1.5)
    found = now()
    shot(name + '-3-typed')
    if found['state']['keyboard'] == '0':
        results.append('UNCLEAR %s: typing from outside put the keyboard away, the long answer is not shown over it' % name)
        return
    note(name + ', long answer typed', over_keyboard(found) and 'cool room' in found['Your answer'][4], found)
    tap(found['down'])
    down = until(lambda f: f['state']['keyboard'] == '0', 10)
    time.sleep(1)
    found = now()
    shot(name + '-4-down')
    note(name + ', keyboard down again', down is not None and 'cool room' in (found.get('Your answer') or ('',) * 5)[4]
         and (mode == 1 or found['state']['inbox'] == 'shown'), found)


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
    ok = False
    try:
        if shutil.disk_usage(D).free < 25 * 1000 ** 3:
            raise Stop('under 25 GB free')
        with open(D + '/probe.js', 'rb') as f:
            if hashlib.sha256(f.read()).hexdigest() != PAGE:
                raise Stop('probe.js is not the file that was sent')
        if not os.path.exists(APP + '/main.jsbundle'):
            raise Stop('the copy of the app is not there')
        if not os.path.exists(D + '/udid'):
            raise Stop('no file udid with the simulator to take')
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
        say('the copy with probe.js')
        install()
        for mode, name in ((0, 'upright'), (1, 'low'), (2, 'nolift')):
            if timeleft() < 120:
                raise Stop('no time left for ' + name)
            mode_run(mode, name)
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
