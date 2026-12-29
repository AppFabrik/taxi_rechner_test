# Taxi Pfeiffer – Taxirechner

## Struktur
- `index.html`: öffentlicher Taxirechner als GitHub-Pages-PWA.
- `admin.html`: internes Verwaltungsportal (kein Link in der öffentlichen Navigation).
- `supabase/functions/taxi-api/index.ts`: serverseitige TomTom- und Fahrpreis-API.
- `supabase/migrations/20261229000000_taxi_settings.sql`: Schema für Einstellungen, Admin-Freigaben, Rate-Limit und Änderungsprotokoll.

## Supabase
Projekt: `wvzhyhjkwbkfmurcqmyy` (Region Frankfurt / eu-central-1), Organisation Taxi Pfeiffer.

Die öffentliche Website verwendet ausschließlich den Publishable Key. Der TomTom-Schlüssel gehört ausschließlich als Supabase Function Secret `TOMTOM_API_KEY` in die Edge-Function-Umgebung. Niemals einen TomTom- oder Service-Role-Schlüssel in HTML, JavaScript oder GitHub eintragen.

Die Edge Function `taxi-api` ist öffentlich aufrufbar, prüft den Origin, validiert Eingaben und begrenzt Aufrufe über `consume_taxi_request`. Sie liefert nur die für die Website erforderlichen Adress-, Routen- und Preisdaten zurück. Die Tarifberechnung und der Betriebshof bleiben serverseitig.

**Schlüsselwechsel erforderlich:** Ein älterer TomTom-Schlüssel befindet sich noch im unveränderten GitHub-Branch `main` und in der Git-Historie. Er ist als offengelegt zu behandeln. Einen neuen TomTom-Schlüssel erzeugen und als Supabase Function Secret `TOMTOM_API_KEY` hinterlegen. Den alten Schlüssel erst widerrufen, wenn die Live-Version auf die serverseitige Proxy-Version umgestellt wurde; dafür ist die ausdrückliche Freigabe zur Änderung von `main` erforderlich. Den neuen Schlüssel niemals im Chat oder Repository ablegen.

## Verwaltungsportal
`admin.html` nutzt Supabase Auth. Ein angemeldetes Konto erhält keinerlei Verwaltungsrechte, solange seine User-ID nicht ausdrücklich in `public.taxi_admins` eingetragen ist. Einstellungen sind durch RLS geschützt. Änderungen werden in `taxi_settings_audit` protokolliert.

Ersteinrichtung:
1. Admin-Benutzer in Supabase Auth anlegen.
2. Nach bestätigter Anmeldung den Benutzer einmalig freischalten. In der SQL-Konsole kann dazu die E-Mail-Adresse eingesetzt werden:
   ```sql
   insert into public.taxi_admins(user_id)
   select id from auth.users where lower(email)=lower('ADMIN_EMAIL')
   on conflict (user_id) do nothing;
   ```
3. Das Verwaltungsportal über `/admin.html` aufrufen.

## Wichtige Tarifregel
Anfahrtskosten dürfen nur berechnet werden, wenn Start UND Ziel außerhalb der gesamten Einheitsgemeinde Blankenburg (Harz) liegen. Dazu gehören Blankenburg, Börnecke, Cattenstedt, Derenburg, Heimburg, Hüttenrode, Timmenrode und Wienrode. Unbekannte Ortszugehörigkeit bedeutet immer: keine Anfahrtskosten. Diese Regel ist serverseitig implementiert und darf nicht durch einen zweiten Berechnungspfad umgangen werden.

## Tarifstatus
Die Werte der Grundgebühr, Wartezeit und Zuschläge sind bis zum Abgleich mit der aktuellen amtlichen Lesefassung als vorläufig markiert. Nicht ohne Prüfung als amtlich bestätigt kennzeichnen. Großraumfahrten zeigen weiterhin „Preis bitte anfragen“.
