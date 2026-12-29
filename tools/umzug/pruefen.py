#!/usr/bin/env python3
"""Prüft im Emulator das Update von 1.6 auf die letzte GitHub-Version samt Umzugshinweis und Erinnerung."""
import re
import subprocess
import time
import xml.etree.ElementTree as ET

P = "app.boardwerk"


def adb(*a):
    r = subprocess.run(["adb", *a], capture_output=True, text=True, timeout=90)
    return (r.stdout + r.stderr).strip()


def sh(c):
    return adb("shell", c)


def nodes():
    sh("uiautomator dump /sdcard/u.xml")
    x = sh("cat /sdcard/u.xml")
    try:
        return [(n.get("text") or n.get("content-desc") or "", list(map(int, re.findall(r"\d+", n.get("bounds")))), n) for n in ET.fromstring(x[x.index("<?xml"):]).iter("node")]
    except Exception:
        return []


def find(t):
    ns = nodes()
    if any("isn't responding" in s for s, _, _ in ns):  # hängende Emulator-App (Pixel Launcher), nicht unsere
        print("Meldung:", [s for s, _, _ in ns if "isn't responding" in s])
        tap(next(b for s, b, _ in ns if s == "Close app"))
        ns = nodes()
    return next(((b, n) for s, b, n in ns if t in s and b[3] > b[1]), None)


def wait(t, secs=30):
    end = time.time() + secs
    while time.time() < end:
        r = find(t)
        if r:
            return r
        time.sleep(1)
    print(sh("logcat -d -b crash | tail -40"))
    print(sh(f"logcat -d | grep -E 'ANR in|am_|ActivityTaskManager|{P}' | tail -60"))
    shot("fehler")
    raise SystemExit(f"FEHLT: {t}\n" + "\n".join(s for s, _, _ in nodes() if s))


def tap(b):
    sh(f"input tap {(b[0] + b[2]) // 2} {(b[1] + b[3]) // 2}")
    time.sleep(1.5)


def scroll_to(t):
    for _ in range(12):
        r = find(t)
        if r and r[0][3] < 2250:
            return r
        sh("input swipe 540 1900 540 1300 400")
        time.sleep(1)
    shot("fehler")
    raise SystemExit("FEHLT nach Blättern: " + t)


def shot(n):
    with open(f"out/{n}.png", "wb") as f:
        subprocess.run(["adb", "exec-out", "screencap", "-p"], stdout=f, timeout=60)


def ok(t, c):
    print(("OK   " if c else "FEHLER ") + t)
    if not c:
        shot("fehler")
        raise SystemExit(1)


def alarm():
    # nur anstehende Wecker: eigene Zeile „tag=…“; der Verlauf gelöschter Wecker steht hinter „type=…“
    return sh(r"dumpsys alarm | grep -cE '^ *tag=\*walarm\*:app.boardwerk.UMZUG'") not in ("0", "")


def note():
    return "BoardWerk kommt in den Play Store" in sh("dumpsys notification --noredact")


adb("root")
time.sleep(4)
adb("wait-for-device")
sh("settings put global window_animation_scale 0")
sh("settings put global hide_error_dialogs 1")  # Absturzmeldungen fremder Emulator-Apps nicht über unsere App legen
print(adb("install", "-g", "alt.apk"))
sh(f"pm grant {P} android.permission.POST_NOTIFICATIONS")
sh(f"am start -n {P}/.MainActivity")
for _ in range(40):  # bis der alte Hinweis steht: Einführung durchtippen, nach vorn holen, falls Emulator-Start dazwischenkam
    if find("Adresse per E-Mail schicken"):
        break
    r = find("Weiter") or find("Los geht")
    if r:
        tap(r[0])
    elif P not in sh("dumpsys activity activities | grep topResumedActivity"):
        print("App nicht vorn, neu öffnen")
        sh(f"am start -n {P}/.MainActivity")
        time.sleep(3)
ok("1.3 läuft", "versionName=1.3\n" in sh(f"dumpsys package {P}") + "\n")
sh(f"am force-stop {P}")
sh(f"am start -n {P}/.MainActivity")
wait("Adresse per E-Mail schicken")
sh(f"am broadcast -n {P}/.Umzug -a app.boardwerk.UMZUG")
time.sleep(3)
ok("Vorher: Hinweis, Erinnerung und Benachrichtigung da", alarm() and note())
new = open("version.txt").read().strip()
print(adb("install", "-r", "-g", f"boardwerk-{new}-release.apk"))
ok("Update behält die Signatur", f"versionName={new}" in sh(f"dumpsys package {P}"))
print("Wecker direkt nach dem Update:", alarm())
sh(f"am start -n {P}/.MainActivity")
time.sleep(10)
shot("1-nach-update")
print([s for s, _, _ in nodes() if s])
ok("Kein Hinweis nach dem Update", not find("Adresse per E-Mail schicken"))
ok("Benachrichtigung ist weg", not note())
for _ in range(20):
    r = find("Weiter") or find("Los geht")
    if not r:
        break
    tap(r[0])
time.sleep(3)
shot("2-app")
ok("App läuft", P in sh("dumpsys activity activities | grep topResumedActivity"))
ok("Kein Hinweis nach den Neuigkeiten", not find("Adresse per E-Mail schicken"))
sh(f"am force-stop {P}")
sh(f"am start -n {P}/.MainActivity")
time.sleep(10)
shot("3-zweiter-start")
ok("Kein Hinweis beim zweiten Start", not find("Adresse per E-Mail schicken"))
ok("Empfänger ist entfernt", ".Umzug" not in sh(f"dumpsys package {P}"))
print("BESTANDEN")
