# F1 AR

Se tidigare Formel 1-race som en bordsmodell i AR på Meta Quest 3. Det är en WebXR-webbapp, så du öppnar den i Quest-webbläsaren och behöver inte installera något. Privat hobbyprojekt med data från [OpenF1](https://openf1.org) (ej officiell F1-data).

## Använda i headsetet

1. Öppna sajtens URL i Quest-webbläsaren och välj ett race.
2. Tryck på **Starta AR**. Modellen dyker upp ca 75 cm framför dig, strax under ögonhöjd, med panelerna till vänster och höger.
3. Spela upp med ▶ i vänsterpanelen. Peka med kontrollern och tryck avtryckaren, eller nyp med handen.

| Vad | Hur |
|---|---|
| Flytta modellen | Greppa den mörka bottenplattan (nyp med handen eller tryck in grip-knappen) och dra |
| Rotera och skala | Greppa plattan med båda händerna |
| Flytta en panel | Greppa den ljusa listen ovanför panelen |
| Välj förare (telemetri) | Peka och nyp på en rad i ställningen eller på en bil |
| Hoppa i tiden | Dra i tidslinjen, ⟲/⟳ = ±10 s, ‹ › = föregående/nästa varv |
| Hastighet | Knappen 1× växlar mellan 0,5×, 1×, 2×, 5×, 10× och 30× |
| Omgivning | **Omgivning** visar/döljer byggnader, läktare, skog och vatten runt banan |
| Storlek | **Bord** (0,8 m framför dig), **Golv** (4 m på golvet) eller **Enorm** (20 m, du står mitt i banan) |
| Placera var som helst | **Placera**, sikta på ett bord eller golvet (gul ring) och tryck avtryckaren eller nyp. Modellen förankras i rummet |
| Flytta panelerna till dig | **Panelerna hit** |
| Lås modellen | Hänglåset, så att du inte råkar flytta den |
| Avsluta AR | Utgångsknappen eller Meta-knappen |

Bilarna och banan har verkliga mått (bilen 5,6 m, banan 13 m bred). I bordsläget förstoras bilarna bara så mycket att de syns (minst 1,4 cm); i Golv och Enorm är de 1:1, så avstånden mellan bilarna stämmer. Välj en förare så visas avståndet i sekunder till bilen framför ovanför bilen.

På tidslinjen visar orange fält safety car/VSC och rött fält röd flagga. Kanterna på banan har sektorfärger och blir gula för gul flagga i en marshalsektor, orange vid SC/VSC och röda vid röd flagga.

## Lägga till ett race

```bash
npm install
npm run fetch-race -- --year 2025 --list        # lista säsongens race med rundnummer
npm run fetch-race -- --year 2025 --round 12    # hämta ett race (10–15 min)
```

Skriptet skriver till `public/data/<år>-<runda>-<bana>/` och lägger till racet i `public/data/index.json`. Råsvaren cachas i `.cache/`, så en omkörning går snabbt. Committa och pusha, så publicerar Vercel en ny version.

- OpenF1 har gratis historik från 2023. **Medan en F1-session körs live** spärras även gammal data för anrop utan API-nyckel; vänta tills sessionen är slut.
- Omgivningen (byggnader, läktare, skog, vatten) hämtas från OpenStreetMap via Overpass i slutet av `fetch-race`, eller separat: `npm run fetch-env -- --race <id>` / `--all`. OSM:s racerbana passas in mot vår mittlinje (rotation, förskjutning, spegling); medelfelet skrivs ut och över 15 m sparas ingen omgivning. För en bana som saknas i tabellen i `scripts/lib/osm.ts`, ge `--lat` och `--lon` (ungefärligt räcker).
- `--youtube <url>` sparar en exakt videolänk för racet. Utan den länkar appen till en sökning på F1:s YouTube-kanal.
- `--skip-telemetry` hoppar över fart/växel/gas/broms och halverar hämtningstiden.

## Utveckling

```bash
npm run demo-race   # skriver ett syntetiskt testrace (ingen nätverksåtkomst behövs)
npm run dev         # http://localhost:5173, Quest 3-emulatorn startar automatiskt på localhost
npm test            # enhetstester av pipeline och racetillstånd
npm run build       # typkontroll + produktionsbygge till dist/
npm run test:xr     # webbläsartest i Quest 3-emulatorn (kontroller, klick, storlek, placering, 2D-layout)
npm run xr-profiles # kopierar kontrollerprofilerna till public/xr-profiles/
```

| Del | Filer |
|---|---|
| Dataformat (delas av skript och app) | `shared/format.ts` |
| Hämtning från OpenF1 | `scripts/fetch-race.ts`, `scripts/lib/openf1.ts` |
| Bearbetning (omsampling, banbygge, flaggor) | `scripts/lib/build.ts`, `resample.ts`, `track.ts`, `timing.ts` |
| Racetillstånd vid tid *t* | `src/data/raceState.ts` |
| Uppspelningsklocka | `src/playback/clock.ts` |
| 3D-modell | `src/scene/` (`Track`, `Cars`, `carModel`, `Environment`, `RaceModel`, `Scene`) |
| Omgivning från OSM | `scripts/lib/osm.ts`, `scripts/lib/environment.ts`, `scripts/fetch-env.ts` |
| Paneler (uikit) | `src/ui/Dashboard.tsx` |

Kontrollernas profiler och modeller (`public/xr-profiles/`) levereras från sajten själv i stället för från jsDelivr: utan dem skapas inga kontroller i AR.

Byggnader och miljö: © OpenStreetMap contributors, under ODbL.

Paneltypsnittet (`src/fonts/inter-ext.json`) är Inter (SIL OFL) som MSDF med svenska och europeiska tecken, genererat med `tools/make-font.cjs`.

## Driftsättning

Vercel: importera repot, ramverket identifieras som Vite. Använd produktions-URL:en i headsetet; förhandsversioner kräver Vercel-inloggning som standard.
