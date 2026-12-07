# HIDDENLEAKS 24/7 — startpakket

Dit project is een **starter** voor een online dashboard + Discord-meldingen.

## Wat het doet
- Controleert elke 5 minuten de ingestelde openbare Fortnite cosmetics-feed.
- De eerste scan maakt een nulmeting; die eerste scan verstuurt geen meldingen.
- Nieuwe items daarna verschijnen op het dashboard en worden naar Discord gestuurd.
- Het dashboard toont `NO LEAKS FOUND` wanneer er niets nieuws in deze feed staat.

## Belangrijke beperking
Dit is geen volledige Fortnite-dataminer. Het leest geen gamebestanden, versleutelde content of privébronnen. Het detecteert alleen nieuwe items die via de ingestelde openbare API-feed zichtbaar worden. API-formaten en beschikbaarheid kunnen veranderen.

## Online zetten
1. Gebruik een Node.js-host die een webserver langdurig laat draaien en een persistent bestandssysteem ondersteunt.
2. Upload de bestanden uit deze map.
3. Stel in de hosting-instellingen een geheime environment variable in:
   - `DISCORD_WEBHOOK_URL` = jouw Discord webhook-URL
   - `FORTNITE_API_URL` = laat leeg voor de standaardfeed, of stel een andere toegestane openbare feed in.
4. Voor echt 24/7 draaien: kies een always-on betaald web-serviceplan en voeg een persistent disk toe met mount path `/var/data`; stel ook `DATA_DIR=/var/data` in als environment variable. Dit kan kosten met zich meebrengen; laat een ouder/verzorger dit controleren.
5. Start met `npm start`.
6. Open de URL van je gehoste app. De server voert de scans uit; je hoeft de website niet open te houden.

## Discord-webhook veilig houden
Maak een webhook in de instellingen van je eigen Discord-kanaal en bewaar de URL uitsluitend als secret/environment variable bij je hosting. Plak de webhook nooit in deze chat, screenshots, openbare code of GitHub. Als de URL ooit uitlekt, verwijder die webhook en maak een nieuwe.

## Gedrag
- Discord krijgt meldingen bij nieuwe items; het dashboard toont ook de status `NO LEAKS FOUND`.
- De eerste scan is een baseline. Daarna worden nieuwe items gemeld.
- Bij een API- of netwerkfout toont het dashboard `Error`; dat betekent niet dat er geen leaks zijn.
- Voor betrouwbare werking moet de hosting de app continu laten draaien en `baseline.json` bewaren tussen herstarts.
