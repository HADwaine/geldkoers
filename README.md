# GeldKoers — Home Assistant Add-on

**GeldKoers** is een volledig zelf-gehoste, Nederlandstalige **Home Assistant Add-on (met Ingress)** voor financieel overzicht, gepland inkomen, doelen en actieve maandelijkse sturing.

## Beveiliging & Alleen-lezen Bankkoppeling

- **Strikt alleen-lezen (PSD2 AISP via Enable Banking)**: GeldKoers gebruikt géén standaard bunq API-key (die altijd betaalrechten heeft), maar koppelt uitsluitend via Enable Banking PSD2 Account Information Services (`balances` & `transactions`). Op bank- en protocolniveau kunnen er **nooit** betalingen worden uitgevoerd.
- **Multi-bank**: Ondersteunt **bunq** én vrijwel alle andere Nederlandse/EU-banken (ING, Rabobank, ABN AMRO, ASN, SNS, Triodos, e.a.).
- **DEGIRO `Portfolio.csv`**: Veilige import van je beleggingsportefeuille zonder ooit je DEGIRO-wachtwoord of 2FA in te voeren.
- **mijnFlorius Hypotheek**: Automatische maandelijkse leningdelen-berekening (annuïtair, lineair, aflossingsvrij) met snelle ijking vanuit mijnFlorius.
- **100% Lokaal**: Alle financiële gegevens blijven in `/data/geldkoers.sqlite` op je eigen Home Assistant. De Enable Banking RSA private key staat geïsoleerd in `/data/secrets/enablebanking.pem` (`chmod 600`).

---

## Installatie in Home Assistant (HA OS / Supervised)

### Optie A — Lokaal installeren (`/addons/local`)
1. Kopieer de map `geldkoers/` naar `/addons/local/geldkoers` op je Home Assistant (via Samba, SSH of Studio Code Server).
2. Ga in Home Assistant naar **Instellingen → Add-ons → Add-on winkel → ⋮ (rechtsboven) → Controleren op updates**.
3. Scroll naar **Lokale add-ons**, klik op **GeldKoers** en klik op **Installeren**.
4. Schakel **Weergeven in zijbalk** in en start de add-on.

### Optie B — Via eigen GitHub repository
1. Push deze repository naar GitHub.
2. Ga in Home Assistant naar **Instellingen → Add-ons → Add-on winkel → ⋮ → Repositories** en voeg je GitHub URL toe.
3. Installeer **GeldKoers** en start de add-on.

---

## Enable Banking koppelen met je Home Assistant domein (zonder extra poorten)

1. Maak een gratis persoonlijk developer-account aan op [enablebanking.com](https://enablebanking.com) en maak een nieuwe applicatie aan (je downloadt daarbij een `.pem` private key en krijgt een `Application ID`).
2. Kopieer `ha-www/geldkoers-callback.html` naar `/config/www/geldkoers-callback.html` op je Home Assistant.
   - *(Optioneel: zelfs zonder dit bestand kun je elke HTTPS-URL op je Home Assistant domein gebruiken en de ontvangen URL handmatig in GeldKoers plakken.)*
3. Voeg in het Enable Banking Control Panel als **Redirect URL** toe:
   ```text
   https://jouw-ha-domein.nl/local/geldkoers-callback.html
   ```
4. Open **GeldKoers → Instellingen → Enable Banking**, vul je `Application ID` in en upload je `.pem` bestand.
5. Klik op **Bank koppelen**, kies **bunq** (of een andere bank), keur de **alleen-lezen** toegang goed in je bank-app — en de koppeling wordt automatisch afgerond.

---

## Lokaal ontwikkelen op Windows / Mac / Linux

```bash
cd geldkoers
npm install
npm test
npm run dev
```

De applicatie draait lokaal op `http://localhost:5173` (frontend) met de backend API op `http://localhost:8099`.
