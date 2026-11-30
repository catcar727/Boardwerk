# BoardWerk

Eigene App für das Robway-Hoverboard – Bluetooth-LE-Verbindung, Live-Daten, Mitschnitt und Export der Original-App.

- Ruhepol-Design wie WetterWerk/Tourwerk/MuskelWerk/FunkStille (WebView-Oberfläche in app/src/main/assets)
- Einführung/Neuigkeiten als Vollbild beim Öffnen, untere Leiste: Board · Steuerung · Diagnose · Feedback · Einstellungen
- Robway-Protokoll (aus der Original-App 1.1.2): Dienst 18462810-4997-11eb-b378-0002a5d5c51b, Befehle an …2811, Meldungen von …2814. Text-Befehle (+VER?, +PM?, CODE=, GETDEVID, +VTPO, +VTLA, SN+, SC+) und Rahmen `AA <Befehl> <Wert> <Anzahl 0-Bits> BB`
- Update-Prüfung bei jedem Start (GitHub Releases)
- Versionshinweise in `notes.txt`, Version in `version.txt`; jeder Push auf `main` baut die APK und veröffentlicht sie als Release.
