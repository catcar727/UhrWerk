# UhrWerk

Android-App, die APKs und Zifferblätter per WLAN-ADB (Kopplungscode) vom Handy direkt auf eine Galaxy Watch / Wear-OS-Uhr installiert – ohne PC.

- Koppeln über „Debugging über WLAN“ mit 6-stelligem Code, danach automatisches Verbinden (mDNS-Suche)
- APK auswählen oder per „Teilen“ an UhrWerk schicken und installieren
- Apps auf der Uhr anzeigen, öffnen, deinstallieren
- Uhr-Infos (Modell, Wear OS, Akku, Speicher) und Screenshots

Gebaut per GitHub Actions, neue Versionen erscheinen als Release. ADB-Verbindung über [libadb-android](https://github.com/MuntashirAkon/libadb-android) (Apache-2.0).

## Zifferblätter

Im Ordner `faces/` liegen die Zifferblätter (Watch Face Format) als APK und der Katalog `faces.json`. UhrWerk liest den Katalog beim Verbinden, vergleicht den `vc` (versionCode) mit der Version auf der Uhr und bietet Updates bzw. die Installation an. Für ein Update: neue APK in `faces/` legen und Eintrag in `faces.json` anpassen (`ver`, `vc`, `file`, `size`, `notes`).
