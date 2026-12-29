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
wait("Weiter", 40)
for _ in range(20):  # Einführung durchtippen, ein angebotenes Update schließen
    r = find("Weiter") or find("Los geht")
    if not r:
        break
    tap(r[0])
ok("1.2 läuft", "versionName=1.2\n" in sh(f"dumpsys package {P}") + "\n")
new = open("version.txt").read().strip()
print(adb("install", "-r", "-g", f"boardwerk-{new}-release.apk"))
ok("Update behält die Signatur", f"versionName={new}" in sh(f"dumpsys package {P}"))
sh(f"am force-stop {P}")
sh(f"am start -n {P}/.MainActivity")
wait("BoardWerk kommt in den Play Store")
wait("Adresse per E-Mail schicken")
shot("1-hinweis")
ok("Hinweis erscheint nach dem Update", True)
ok("Erinnerung ist gestellt", alarm())
print(sh("dumpsys alarm | grep -A3 'app.boardwerk.UMZUG' | head -12"))
sh(f"am broadcast -n {P}/.Umzug -a app.boardwerk.UMZUG")
time.sleep(3)
ok("Benachrichtigung erscheint", note())
sh("cmd statusbar expand-notifications")
time.sleep(2)
shot("2-benachrichtigung")
sh("cmd statusbar collapse")
time.sleep(1)
scroll_to("kommt hier ein Update")  # Überschriften liest uiautomator in Großbuchstaben
shot("3-weiter-unten")
sh("input keyevent 4")
time.sleep(1)
ok("Zurück schließt den Hinweis", not find("Adresse per E-Mail schicken"))
sh(f"am force-stop {P}")
sh(f"am start -n {P}/.MainActivity")
wait("Adresse per E-Mail schicken")
ok("Hinweis kommt beim nächsten Start wieder", True)
b = scroll_to("Per WhatsApp oder anders schicken")[0]
sh(f"input tap 965 {b[3] + 112}")  # Schalter „Adresse geschickt“ sitzt direkt darunter
time.sleep(1.5)
wait("erinnert dich nicht mehr")
shot("4-geschickt")
time.sleep(1)
ok("Erinnerung ist aus", not alarm())
ok("Benachrichtigung ist weg", not note())
sh(f"am force-stop {P}")
sh(f"am start -n {P}/.MainActivity")
time.sleep(9)
ok("Hinweis bleibt danach weg", not find("Adresse per E-Mail schicken"))
print("BESTANDEN")
