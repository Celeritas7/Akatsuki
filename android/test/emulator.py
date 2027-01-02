"""End-to-end test on a running emulator, with the debug build and a fake server. Usage: emulator.py app-debug.apk output-folder
It shows that the parts work together. It cannot show that a real phone keeps the app alive."""
import base64, io, json, pathlib, re, shutil, sqlite3, subprocess, sys, tempfile, threading, time

APK, OUT = sys.argv[1], pathlib.Path(sys.argv[2])
OUT.mkdir(parents=True, exist_ok=True)
PKG = "com.celeritas7.akatsuki.location.debug"
CLS = "com.celeritas7.akatsuki.location"
tmp = pathlib.Path(tempfile.mkdtemp())
server = None
here = pathlib.Path(__file__).parent

class Failed(Exception): pass

def adb(*a, check=True):
    r = subprocess.run(["adb", *a], capture_output=True, text=True, timeout=180)
    if check and r.returncode: raise SystemExit(f"adb {a} failed: {r.stdout}{r.stderr}")
    return r.stdout.strip()
def sh(cmd, check=True): return adb("shell", cmd, check=check)
def answer(code): (tmp / "code").write_text(str(code))
def server_on():
    global server
    server = subprocess.Popen([sys.executable, str(here / "fake_server.py"), str(tmp)]); time.sleep(1)
def server_off(): server.kill(); server.wait()
def network(on):
    """Airplane mode, and then a wait until Android really has, or has lost, its network."""
    def there():
        sh(f"cmd connectivity airplane-mode {'disable' if on else 'enable'}")
        lines = [l for l in sh("dumpsys connectivity", False).splitlines() if "Active default network" in l]
        assert lines, "dumpsys does not name the active network"
        return ("none" not in lines[0]) == on
    until(f"the network is {'on' if on else 'off'}", there)
def requests(): return [json.loads(l) for l in (tmp / "requests").read_text().splitlines()]
def ok(): return [r for r in requests() if r["code"] == 200]
def db(q):
    """Reads a copy of the app's database."""
    for _ in range(5):
        for ext in ("", "-wal", "-journal"):
            f = tmp / f"copy.db{ext}"
            r = subprocess.run(["adb", "exec-out", "run-as", PKG, "cat", f"databases/akatsuki-location.db{ext}"], capture_output=True)
            f.unlink(missing_ok=True)
            if r.stdout and b"No such file" not in r.stdout[:200]: f.write_bytes(r.stdout)
        try:
            c = sqlite3.connect(tmp / "copy.db"); rows = c.execute(q).fetchall(); c.close(); return rows
        except sqlite3.Error as e: last = e; time.sleep(1)
    raise SystemExit(f"cannot read the database: {last}")
def events(t): return db(f"select at, detail, since from events where type='{t}' order by id")
def tell(extras): sh(f"am broadcast -n {PKG}/{CLS}.DebugReceiver {extras}")
def until(what, f, secs=120):
    end = time.time() + secs
    while time.time() < end:
        if f(): print("ok   ", what, flush=True); return
        time.sleep(2)
    raise Failed(what)
def fix():
    """Android may answer with the position it gave seconds ago. The app skips that one, so ask again."""
    n = db("select count(*) from fixes")[0][0]
    asked = 0
    def stored():
        nonlocal asked
        if time.time() - asked > 15: tell("--ez fix true"); asked = time.time()
        return db("select count(*) from fixes")[0][0] > n
    until("a new fix is stored", stored)
def running(): return "isForeground=true" in sh(f"dumpsys activity services {PKG}")

# A made-up position in the sea, moving a little so that every fix is new.
stop = False
def drive():
    i = 0
    while not stop:
        i += 1
        subprocess.run(["adb", "emu", "geo", "fix", str(150 + i * 1e-5), "10.0", "5", "8"], capture_output=True)
        time.sleep(2)
threading.Thread(target=drive, daemon=True).start()

def shot(name):
    png = subprocess.run(["adb", "exec-out", "screencap", "-p"], capture_output=True).stdout
    (OUT / f"{name}.png").write_bytes(png)
    try:
        from PIL import Image
        im = Image.open(io.BytesIO(png)).convert("RGB"); im.thumbnail((400, 900)); b = io.BytesIO(); im.save(b, "JPEG", quality=60)
        t = base64.b64encode(b.getvalue()).decode()
        print(f"::group::picture {name}"); [print(f"IMG {name} {t[i:i + 3000]}") for i in range(0, len(t), 3000)]; print("::endgroup::")
    except ImportError: pass

failed = []
def section(name, f):
    """Every part runs, so that one run shows every problem."""
    print(f"== {name}", flush=True)
    try: f()
    except (Exception, SystemExit) as e:
        failed.append(name); print(f"FAILED {name}: {type(e).__name__} {e}", flush=True)
        keep = ("akatsuki", "AndroidRuntime", "ForegroundService", "LocationManagerService")
        # Put things back, so that one failure does not make the next parts fail too.
        answer(200); sh("cmd connectivity airplane-mode disable", False)
        if server and server.poll() is not None: server_on()
        for l in [l for l in sh("logcat -d -t 1500", False).splitlines() if any(k in l for k in keep)][-40:]: print("   |", l[:220])

def online():
    tell("--es endpoint http://127.0.0.1:8099/ping --es token test-token --ez recording true")
    until("the service runs in the background", running)
    until("a fix reaches the server", ok)
    r = ok()[0]; assert r["_type"] == "location" and r["token"] == "test-token" and isinstance(r["tst"], int) and {"lat", "lon", "acc"} <= set(r), r

def offline_then_online():
    server_off(); network(False); before = len(ok())
    for _ in range(3): fix()
    until("no network is logged", lambda: events("NO_NETWORK"))
    waiting = [int(t / 1000) for t, in db("select t from fixes where state='WAITING' order by t")]
    assert len(waiting) >= 3, waiting
    server_on(); network(True)
    until("everything waiting is sent", lambda: len(ok()) >= before + len(waiting), 240)
    got = [r["tst"] for r in ok()[before:]]; assert got[:len(waiting)] == waiting and got == sorted(got), (waiting, got)
    print("ok    oldest first, nothing lost")

def wrong_token():
    answer(401); n = len(requests()); fix()
    until("the wrong token is logged", lambda: events("WRONG_TOKEN"))
    fix(); time.sleep(40)
    assert len(requests()) == n + 1, "it kept trying after a 401"
    print("ok    stopped after one 401")
    answer(200); tell("--es token new-token"); fix()
    until("sending goes on with the new token", lambda: db("select count(*) from fixes where state='WAITING'")[0][0] == 0)
    assert ok()[-1]["token"] == "new-token"

def location_off_and_on():
    sh("cmd location set-location-enabled false")
    until("location off is logged", lambda: events("LOCATION_OFF"))
    sh("cmd location set-location-enabled true")
    until("location on is logged", lambda: events("LOCATION_ON"))

def deep_sleep():
    sh("dumpsys battery unplug; input keyevent KEYCODE_SLEEP; dumpsys deviceidle force-idle deep")
    until("Doze is logged", lambda: events("DOZE_ON")); n = len(ok()); fix()
    until("a fix is sent during Doze", lambda: len(ok()) > n)
    sh("dumpsys deviceidle unforce; dumpsys battery reset; input keyevent KEYCODE_WAKEUP")

def killed_by_the_system():
    pid = sh(f"pidof {PKG}"); sh(f"run-as {PKG} kill -9 {pid}")
    until("Android starts it again", lambda: running() and sh(f"pidof {PKG}", False) not in ("", pid), 180)
    until("the reason is logged", lambda: any("Android stopped the app" in d for _, d, _ in events("APP_DEAD")))
    print("      ", events("APP_DEAD")[-1][1])

def update_over_the_old_version():
    n = db("select count(*) from fixes")[0][0]; adb("install", "-r", APK)
    until("it starts again after an update", lambda: events("APP_UPDATED") and running(), 180)
    assert db("select count(*) from fixes")[0][0] >= n; tell("--ez fix true")
    until("the token still works", lambda: len(ok()) > 0 and db("select count(*) from fixes where state='WAITING'")[0][0] == 0)

def restart_of_the_phone():
    n = len(ok()); sh("svc power reboot", False); time.sleep(20)
    adb("wait-for-device"); until("the phone is up", lambda: sh("getprop sys.boot_completed", False) == "1", 240)
    adb("reverse", "tcp:8099", "tcp:8099")
    until("it starts again without opening the app", running, 240)
    until("the restart is logged", lambda: events("BOOT"))
    until("a fix is sent after the restart", lambda: len(ok()) > n, 180)
    sent = [r["tst"] for r in ok()]; assert sent == sorted(sent), "order"
    assert all("150.0" not in d for d, in db("select detail from events")), "a position in the log"

def out_of_all_places():
    """With a saved place far away the app is out: it must check about every minute by itself."""
    tell("--ez place true --ez fix true")
    until("the out timing starts", lambda: events("MODE")[-1][1] == "out")
    n = db("select count(*) from fixes")[0][0]; time.sleep(5)
    until("two more fixes come without asking", lambda: db("select count(*) from fixes")[0][0] >= n + 2, 200)

def ui():
    sh("uiautomator dump /sdcard/ui.xml", False)
    return sh("cat /sdcard/ui.xml", False)
def tap(text):
    m = re.search(rf'text="{text}"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', ui())
    assert m, f"{text} is not on the screen"
    x1, y1, x2, y2 = map(int, m.groups()); sh(f"input tap {(x1 + x2) // 2} {(y1 + y2) // 2}"); time.sleep(2)

def screens():
    main = f"am start -W -n {PKG}/{CLS}.ui.MainActivity"
    sh("input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard"); time.sleep(2)
    sh(main); time.sleep(4); shot("today")
    page = ui(); assert "Not recording" not in page and "Setup not finished" not in page, "a warning although all is allowed"
    for tab in ("Places", "Settings", "Log"): tap(tab); shot(tab)
    tap("Today")
    for name in ("SettingsActivity", "TokenActivity"):
        sh(f"su 0 am start -n {PKG}/{CLS}.ui.{name}", False); time.sleep(3); shot(name); sh("input keyevent KEYCODE_BACK"); time.sleep(1)
    sh("cmd statusbar expand-notifications"); time.sleep(2); shot("notification"); sh("cmd statusbar collapse")
    # Taking a permission away also ends the app.
    sh(f"pm revoke {PKG} android.permission.ACCESS_BACKGROUND_LOCATION"); time.sleep(2); sh(main); time.sleep(3)
    until("the missing permission is shown at the top", lambda: "Not recording" in ui(), 30); shot("not-recording")
    assert not sh("logcat -d -b crash", False).count(PKG), sh("logcat -d -b crash", False)

try:
    (tmp / "requests").write_text(""); answer(200); server_on()
    adb("install", "-r", APK)
    for p in ("ACCESS_FINE_LOCATION", "ACCESS_COARSE_LOCATION", "ACCESS_BACKGROUND_LOCATION", "POST_NOTIFICATIONS"): sh(f"pm grant {PKG} android.permission.{p}")
    sh(f"dumpsys deviceidle whitelist +{PKG}")
    sh("cmd location set-location-enabled true")
    adb("reverse", "tcp:8099", "tcp:8099")

    section("online", online)
    section("offline, then online", offline_then_online)
    section("wrong token", wrong_token)
    section("location off and on", location_off_and_on)
    section("deep sleep", deep_sleep)
    section("killed by the system", killed_by_the_system)
    section("update over the old version", update_over_the_old_version)
    section("restart of the phone", restart_of_the_phone)
    section("out of all places", out_of_all_places)
    section("screens", screens)
    if failed: raise SystemExit("FAILED: " + ", ".join(failed))
    print("ALL PASSED")
finally:
    stop = True
    if server: server.kill()
    try:
        for row in db("select datetime(at/1000,'unixepoch'), type, detail from events order by id"): print("log:", *row)
    except BaseException as e: print(e)
    (OUT / "logcat.txt").write_text(sh("logcat -d -t 4000", False)); (OUT / "service.txt").write_text(sh(f"dumpsys activity services {PKG}", False))
    shutil.rmtree(tmp)
