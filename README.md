# BoardWerk

Eigene App für das Robway-Hoverboard – Bluetooth-LE-Verbindung, Live-Daten, Mitschnitt und Export der Original-App.

- Ruhepol-Design wie WetterWerk/Tourwerk/MuskelWerk/FunkStille (WebView-Oberfläche in app/src/main/assets)
- Einführung/Neuigkeiten als Vollbild beim Öffnen, untere Leiste: Board · Mitschnitt · Export · Feedback · Einstellungen
- 1.0 ist **nur lesend**: Es werden keine Befehle ans Board gesendet (nur Benachrichtigungen abonniert)
- Update-Prüfung bei jedem Start (GitHub Releases)
- Versionshinweise in `notes.txt`, Version in `version.txt`; jeder Push auf `main` baut die APK und veröffentlicht sie als Release.
