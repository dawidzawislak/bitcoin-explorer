# Bitcoin Flow Explorer — Instrukcja instalacji i obsługi

**Bitcoin Flow Explorer** to aplikacja działająca w przeglądarce, która pozwala śledzić przepływ Bitcoinów między adresami i transakcjami. Na grafie oddziela **twarde fakty z sieci Bitcoin** (transakcje, kwoty) od **podpowiedzi analitycznych** (grupowanie adresów w klastry portfeli, etykiety giełd i mikserów, szacunki przepływu).

## Spis treści

1. [Instalacja (jednorazowo)](#1-instalacja-jednorazowo)
2. [Uruchamianie i wyłączanie](#2-uruchamianie-i-wyłączanie)
3. [Układ ekranu](#3-układ-ekranu)
   - [3.1 Jak czytać graf](#31-jak-czytać-graf)
4. [Scenariusze pracy](#4-scenariusze-pracy)
   - [4.1 Dodanie adresu i odczyt jego danych](#41-dodanie-adresu-i-odczyt-jego-danych)
   - [4.2 Menu kontekstowe adresu](#42-menu-kontekstowe-adresu)
   - [4.3 Lista transakcji i szczegóły transakcji](#43-lista-transakcji-i-szczegóły-transakcji)
   - [4.4 Ręczna eksploracja grafu](#44-ręczna-eksploracja-grafu)
   - [4.5 Automatyczne śledzenie przepływu (Trace)](#45-automatyczne-śledzenie-przepływu-trace)
   - [4.6 Praca ze ścieżkami — pokazywanie tylko wybranych ścieżek](#46-praca-ze-ścieżkami--pokazywanie-tylko-wybranych-ścieżek)
   - [4.6a Przykład do odtworzenia krok po kroku](#46a-przykład-do-odtworzenia-krok-po-kroku)
   - [4.7 Szukanie ścieżki między dwoma adresami](#47-szukanie-ścieżki-między-dwoma-adresami)
   - [4.8 Klastry portfeli](#48-klastry-portfeli)
   - [4.9 Podmioty (giełdy, miksery…) i filtr kategorii](#49-podmioty-giełdy-miksery-i-filtr-kategorii)
   - [4.10 Własne etykiety i weryfikacja](#410-własne-etykiety-i-weryfikacja)
   - [4.11 Widok grafu, wyszukiwanie i układ](#411-widok-grafu-wyszukiwanie-i-układ)
   - [4.12 Zapisywanie pracy: sesja, projekty i migawki](#412-zapisywanie-pracy-sesja-projekty-i-migawki)
   - [4.13 Eksport i import](#413-eksport-i-import)
   - [4.14 Stan źródeł danych (Providers)](#414-stan-źródeł-danych-providers)
5. [Jak czytać wyniki — ważne zastrzeżenia](#5-jak-czytać-wyniki--ważne-zastrzeżenia)
6. [Rozwiązywanie problemów](#6-rozwiązywanie-problemów)

---

## 1. Instalacja (jednorazowo)

### 1.1 Potrzebne programy

1. **Node.js** (wersja 20 lub nowsza, najlepiej LTS) — pobierz ze strony [nodejs.org](https://nodejs.org/) i zainstaluj, klikając **Dalej / Next**.
2. **pnpm** (menedżer paczek) — otwórz terminal (Windows: Start → wpisz `PowerShell`; macOS: `Cmd + Spacja` → `Terminal`) i wpisz:
   ```bash
   npm install -g pnpm
   ```
   Potem **zamknij i otwórz ponownie** okno terminala.
3. **Docker Desktop** — ze strony [docker.com](https://www.docker.com/products/docker-desktop/). Uruchamia bazę danych (PostgreSQL) i pamięć podręczną (Redis), dzięki którym działają projekty, migawki i zapamiętywanie etykiet.

   W środowisku macOS/Linux można zamiast Docker Desktop używać **Podman Desktop** albo samo Podman:
   `podman machine start` uruchamia maszynę wirtualną, a `podman compose up -d --wait`
   uruchamia PostgreSQL i Redis z pliku `compose.yaml`.

> **Sprawdzenie:** `node -v` oraz `pnpm -v` powinny wypisać numery wersji.
>
> **Windows — błąd „pnpm.ps1 cannot be loaded… is not digitally signed”:** zamiast `pnpm` wpisuj `pnpm.cmd` (np. `pnpm.cmd dev`) albo użyj Wiersza poleceń (cmd) / Git Bash. Możesz też jednorazowo zezwolić na lokalne skrypty: `Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned`.

### 1.2 Instalacja aplikacji

W terminalu przejdź do folderu projektu (wpisz `cd `, przeciągnij folder do okna terminala, Enter), a następnie:

```bash
pnpm install
```

### 1.3 Plik z ustawieniami `.env.local`

W repozytorium jest tylko szablon `.env.example`. Twój własny plik `.env.local` tworzysz lokalnie: nie trafia on do repozytorium (jest w `.gitignore`), więc możesz w nim trzymać własne klucze API.

Skopiuj szablon:

* **Windows (PowerShell):** `Copy-Item .env.example .env.local`
* **macOS / Linux:** `cp .env.example .env.local`

Otwórz `.env.local` w edytorze tekstu i ustaw poniższe wartości (źródła **Esplora** i **WalletExplorer** są darmowe i nie wymagają rejestracji):

```env
USE_MOCK_PROVIDERS=false
ESPLORA_ENABLED=true
WALLETEXPLORER_ENABLED=true
PROVIDER_PRIORITY_CHAIN=esplora,walletexplorer
PROVIDER_PRIORITY_ATTRIBUTION=walletexplorer

DATABASE_URL=postgres://bfe:bfe@localhost:5433/bfe
REDIS_URL=redis://localhost:6380
```

*Opcjonalnie — płatny klucz **Tokenview** (szybsze pobieranie długich historii adresów): `TOKENVIEW_ENABLED=true`, `TOKENVIEW_API_KEY=twoj_klucz` i `PROVIDER_PRIORITY_CHAIN=tokenview,esplora,walletexplorer`. Bez klucza wszystko działa — dane idą z Esplory.*

### 1.4 Przygotowanie bazy danych

Upewnij się, że **Docker Desktop jest uruchomiony**, a potem:

```bash
pnpm infra:up      # uruchamia PostgreSQL i Redis
pnpm db:migrate    # tworzy tabele (tylko za pierwszym razem)
```

Użytkownicy Podman uruchamiają usługi bezpośrednio przez Podman:

```bash
podman machine start
pnpm infra:podman:up
pnpm db:migrate
```

---

## 2. Uruchamianie i wyłączanie

**Za każdym razem:**

1. Uruchom **Docker Desktop**, albo dla Podman wykonaj `podman machine start`.
2. W terminalu, w folderze projektu:
   ```bash
   pnpm infra:up       # Docker
   # lub: pnpm infra:podman:up  # Podman
   pnpm dev
   ```
3. Gdy w terminalu pojawi się `Ready` i adres `http://localhost:3000`, otwórz ten adres w przeglądarce. **Nie zamykaj okna terminala** — w nim działa aplikacja.

![Poprawnie działający terminal z logami aplikacji](<./assets/przykładowe_logi.png>)

**Wyłączanie:** w terminalu `Ctrl + C`, a następnie `pnpm infra:down` (wyłącza bazę danych).

---

## 3. Układ ekranu

![Ekran aplikacji z ponumerowanymi obszarami](<./assets/ekran_ogolny.png>)

* **① Górny pasek:** nazwa aplikacji i etykieta **`LIVE`** (prawdziwe dane z sieci), stan zapisu (*Draft saved locally* / *Autosaved to project*), menu **projektów** (*No project* = żaden projekt nie jest otwarty), przyciski **Export** i **Import**.
* **② Lewy panel** — dwie zakładki:
  * **View:** dodawanie adresu (**ADD ADDRESS**), wyszukiwarka (**SEARCH GRAPH**), przełącznik widoku (**VIEW**), kolorowanie klastrów (**CLUSTERS**), lista podmiotów (**ENTITIES**) i filtr kategorii (**SHOW CATEGORIES**). Na dole przycisk **Clear graph** czyści całą planszę.
  * **Exploration:** filtry ręcznej eksploracji, szybkie przyciski **In / Out / Both** i uruchamianie automatycznego śledzenia (**New trace…**).
* **③ Graf:** adresy i transakcje (opis elementów — [3.1](#31-jak-czytać-graf)). W prawym górnym rogu minimapa, w prawym dolnym przyciski: przybliż **+**, oddal **−**, dopasuj cały graf do ekranu **⛶**, zablokuj przesuwanie węzłów **🔒**. Na dole przycisk **Auto layout**.
* **④ Dolny panel** — zakładki: **Address**, **Transactions**, **Transaction**, **Cluster**, **Exploration**, **Trace**, **Providers**. Na zrzucie otwarta jest zakładka *Address* dla zaznaczonego adresu.

Każda informacja ma podpis źródła, np. `esplora@blockstream.info · reported · cached · fallback · 4m ago`:

| Fragment | Znaczenie |
| --- | --- |
| `esplora@blockstream.info` | z jakiego serwisu pochodzą dane |
| `reported` | dane podane przez serwis (fakt z blockchaina); `inferred` — wyliczone przez aplikację; `user` — wpisane przez analityka |
| `cached` | dane z pamięci podręcznej, a nie z nowego zapytania |
| `fallback` | pierwsze źródło nie odpowiedziało i użyto zapasowego |
| `4m ago` | kiedy dane zostały pobrane |

### 3.1 Jak czytać graf

![Fragment grafu: adres, transakcje, giełda (STOP) i cel (TARGET)](<./assets/sledzenie_tylko_sciezki.png>)

Graf układa się **od lewej do prawej zgodnie z kierunkiem przepływu**. Na powyższym fragmencie:

* **Węzeł adresu** (np. `19jYgvt4XX…cMFD2DV5` po lewej) — skrócony adres, saldo (`0.00000000 BTC`) i kolorowa kropka z identyfikatorem klastra (`cluster 00003…`). **Kolor lewej krawędzi i kropki** to kolor klastra — adresy w tym samym kolorze należą prawdopodobnie do jednego właściciela.
* **Węzeł transakcji** (ikona ⇆, np. `05f30cc889…268186`) — skrócony identyfikator transakcji, liczba wejść i wyjść (`6 in · 13 out`), liczba potwierdzeń (`297216 conf`) i informacja, ile adresów tej transakcji nie zostało narysowanych (`+10 not on graph` — pełną listę zobaczysz w zakładce *Transaction*).
* **Czerwona linia** (adres → transakcja) — **wejście**: adres wydał środki w tej transakcji; liczba na linii to kwota wejścia (np. `0.00251160 BTC`).
* **Zielona linia** (transakcja → adres) — **wyjście**: adres otrzymał środki z tej transakcji (np. `0.20534388 BTC`).
* **Podmiot** (np. `Huobi.com-2`) — ikona kategorii (🏛 giełda), nazwa i znacznik **`UNVERIFIED`** (rozpoznanie nie zostało jeszcze potwierdzone przez analityka). `not loaded` oznacza, że saldo tego adresu nie było jeszcze pobierane.
* **Znaczniki śledzenia:** **`SOURCE`** — adres startowy, **`TARGET`** — adres docelowy, **`STOP`** — w tym miejscu śledzenie się zatrzymało (adres należy do kategorii z listy *Stop exploring at*).
* **Żółte obramowanie** węzłów — węzły należące do podświetlonej ścieżki.

---

## 4. Scenariusze pracy

### 4.1 Dodanie adresu i odczyt jego danych

1. W lewym panelu (zakładka **View**) wklej adres w pole **ADD ADDRESS** (adresy zaczynające się od `bc1…`, `1…` lub `3…`) i kliknij **`+`**.
   * Niepoprawny adres (literówka, zła suma kontrolna, adres sieci testowej) zostanie odrzucony od razu z komunikatem błędu.
2. Na planszy pojawi się węzeł adresu. Kliknij go — w dolnym panelu otworzy się zakładka **Address**:

   ![Zakładka Address](<./assets/adres_szczegoly.png>)

   * **lewa kolumna — dane z blockchaina:** pełny adres (ikona ↗ otwiera go w zewnętrznym eksploratorze), **Balance** (saldo), **Total received / Total sent** (łączne wpływy / wypływy), **Unconfirmed Δ** (zmiana salda z niepotwierdzonych transakcji), **Transactions** (liczba transakcji), **First seen / Last seen** (pierwsza / ostatnia aktywność; `–` gdy źródło tego nie podaje), a pod spodem podpis źródła danych,
   * **środkowa kolumna — Clusters:** do jakiego klastra portfela należy adres (*Unlabelled cluster* = klaster bez nazwy), kto go wyznaczył (`provider-reported`), identyfikator klastra, heurystyka i pewność (np. `confidence 70%`),
   * **prawa kolumna — Labels:** etykiety dostawcy i własne oraz formularz dodawania etykiety (patrz [4.10](#410-własne-etykiety-i-weryfikacja)).

### 4.2 Menu kontekstowe adresu

![Menu kontekstowe adresu](<./assets/menu_kontekstowe.png>)

Kliknij **prawym przyciskiem myszy** na adres na grafie:

| Pozycja | Co robi |
| --- | --- |
| **Explore incoming / outgoing / both directions** | dorysowuje transakcje przychodzące / wychodzące / obie, z użyciem filtrów z zakładki *Exploration* |
| **Explore with filters…** | jak wyżej, ale z jednorazowymi filtrami (daty, kwoty, potwierdzenia, limit) |
| **Show cluster addresses** | pokazuje w dolnym panelu inne adresy z tego samego klastra portfela |
| **Trace from this address…** | otwiera okno automatycznego śledzenia z tym adresem jako źródłem |
| **Find path to another address…** | szuka połączenia z innym adresem obecnym na grafie |
| **Show address details / List transactions** | otwiera zakładkę *Address* / *Transactions* |
| **Open external blockchain explorer** | otwiera adres w zewnętrznym serwisie |
| **Remove from graph** | usuwa węzeł z planszy |

Na **transakcji** menu ma pozycje: *Show transaction details*, *Open external blockchain explorer*, *Remove from graph*.

### 4.3 Lista transakcji i szczegóły transakcji

![Lista transakcji wybranego adresu](<./assets/transactions.png>)

* Zakładka **Transactions** pokazuje historię zaznaczonego adresu: czas (UTC), `Txid`, status (liczba potwierdzeń lub `mempool`), zmianę salda dla adresu (`Net for address`) i liczbę wejść/wyjść (`In/Out`).
* **`+ On graph`** dodaje wybraną transakcję do grafu.
* Kliknięcie transakcji (węzła na grafie, linii lub wiersza w liście) otwiera zakładkę **Transaction**:

  ![Zakładka Transaction](<./assets/transakcja_szczegoly.png>)

  * u góry: pełny identyfikator transakcji (ikona ↗ — zewnętrzny eksplorator), blok i liczba potwierdzeń (`block 686684 · 292611 conf`), data (UTC) i opłata (`fee`),
  * **Inputs** — adresy, które wydały środki (numer wejścia `#0`, adres, kwota),
  * **Outputs** — adresy, które otrzymały środki,
  * adresy, których nie ma jeszcze na grafie, można do niego dodać przyciskiem przy wierszu. Wyjścia specjalne są opisane: `coinbase (newly minted)` — nowo wydobyte monety, `non-standard / OP_RETURN` — wyjście bez adresu.

### 4.4 Ręczna eksploracja grafu

![Panel eksploracji](<./assets/exploration.png>)

W lewym panelu, zakładka **Exploration → Manual exploration**, ustawiasz domyślne filtry dla przycisków *Explore…*:

* **Time range** — gotowe zakresy lub *Custom range* z datami **From / To (UTC)**,
* **Min BTC / Max BTC** — zakres kwoty liczony **dla każdego kontrahenta osobno**: ile dany adres otrzymał (wychodzące) lub wniósł (przychodzące) w danej transakcji,
* **Min confirmations** — tylko transakcje z co najmniej tyloma potwierdzeniami,
* **Max transactions** — ile transakcji maksymalnie dorysować za jednym razem (do 200),
* **Include mempool (unconfirmed)** — czy uwzględniać niepotwierdzone transakcje,
* **Don't add known entities** — nie dorysowuj adresów giełd, serwisów itp.

Dla zaznaczonego adresu (*Focused*) kliknij **In**, **Out** lub **Both**. Eksploracja **dokłada** węzły — nic, co już jest na grafie, nie znika. Historia wykonanych eksploracji (z filtrami i liczbą dopasowanych transakcji) jest w zakładce **Exploration** dolnego panelu; tam też zobaczysz komunikat, jeśli historia adresu była dłuższa niż limit (`limit reached — more history exists`).

### 4.5 Automatyczne śledzenie przepływu (Trace)

Automatyczne śledzenie przeszukuje graf poziomami (najpierw sąsiedzi źródła, potem ich sąsiedzi itd.), zatrzymuje się na wybranych kategoriach podmiotów i zwraca **ścieżki** od źródła do celu lub do miejsca zatrzymania.

**Jak uruchomić:** prawy przycisk na adresie → **Trace from this address…**, albo lewy panel → **Exploration → New trace…**.

![Okno automatycznego śledzenia z zalecanymi ustawieniami](<./assets/sledzenie_ustawienia.png>)

| Pole | Znaczenie |
| --- | --- |
| **Source addresses** | adresy startowe, jeden w linii (do 20) |
| **Destination addresses** *(opcjonalnie)* | adresy docelowe, do których szukamy ścieżki (do 50) |
| **Stop at destination addresses** | *wł.* — na celu śledzenie się kończy; *wył.* — cel jest zgłaszany, ale śledzenie idzie dalej, przez niego i za niego |
| **Outgoing / Incoming / Both** | kierunek: dokąd poszły środki / skąd przyszły / oba |
| **Counterparty strategy** | *All counterparties* — wszyscy kontrahenci (pełny wynik, szybko się rozrasta); *Largest counterparty only* — tylko największy kontrahent w każdej transakcji („podążaj za pieniędzmi”) |
| **Stop exploring at** | kategorie, na których gałąź się zatrzymuje: Exchange, Service, Mining pool, Known wallet, Mixer, Gambling, Marketplace, Other entity (domyślnie giełdy i miksery) |
| **Max depth** | maksymalna liczba kroków od źródła (1–8) |
| **Time limit (s)** | maksymalny czas działania (do 900 s) |
| **Max addresses / Max transactions / Max tx per address** | limity rozmiaru wyniku (do 1000 / 5000 / 200) |
| **Time range, Min/Max BTC, Min confirmations, Include mempool** | te same filtry co w ręcznej eksploracji |

#### Zalecane ustawienia do analizy

| Ustawienie | Wartość |
| --- | --- |
| Kierunek | **Both** (in i out) |
| Min BTC | **0.01** |
| Time range | **Custom range** — daty zdarzenia (np. od dnia incydentu do kilku tygodni po nim) |
| Stop exploring at | **wszystkie kategorie** |
| Stop at destination addresses | **wyłączone** (brak blokady na celu) |
| Max depth | **6** — nie schodzić głębiej |
| Limity | **wyższe niż domyślne**, np. Max addresses 500, Max transactions 2000, Max tx per address 100, Time limit 600 s |

> Pełny przykład z tymi ustawieniami, do odtworzenia krok po kroku, znajdziesz w [4.6a](#46a-przykład-do-odtworzenia-krok-po-kroku).

Kliknij **Start trace**. Otworzy się zakładka **Trace** dolnego panelu z paskiem postępu:

![Postęp śledzenia](<./assets/sledzenie_postep.png>)

Pasek pokazuje: aktualny poziom (`depth 3`), ile adresów przetworzono (`10 processed`) i znaleziono (`13 discovered`), ile transakcji pobrano (`8 tx`), czas oraz adres, który jest właśnie sprawdzany. **Cancel** przerywa śledzenie — dostaniesz częściowy wynik.

#### Wynik śledzenia

Po zakończeniu pojawi się komunikat *Trace finished*, a w zakładce **Trace** — wynik. Przykład poniżej to śledzenie z zalecanymi ustawieniami (z adresu okupu Colonial Pipeline, z adresem docelowym):

![Wynik śledzenia](<./assets/sledzenie_wyniki.png>)

Od góry:

1. **Powód zakończenia i statystyki** — tu: *Address limit reached (results truncated)* — osiągnięto limit 500 adresów; `500 addresses (34 expanded)` — 500 adresów znaleziono, z czego 34 rozwinięto (pozostałe leżały na ostatnim, 6. poziomie, więc i tak nie byłyby rozwijane); `61 tx`, `depth 6`, czas `7.8s` i źródło danych. Żółty kolor oznacza wynik częściowy (ucięty przez limit). Inne możliwe powody: *Completed* (sprawdzono wszystko w limitach), *Reached maximum depth*, *Transaction limit reached*, *Time limit reached*, *All targets found*, *Cancelled*.
2. **Highlight all paths** — podświetla na grafie wszystkie znalezione ścieżki.
3. Przełącznik **Only show addresses on paths** — opisany w [4.6](#46-praca-ze-ścieżkami--pokazywanie-tylko-wybranych-ścieżek).
4. Komunikaty dodatkowe — tu: `1031 counterparty edges not followed` — tyle powiązań pominięto, bo kwota była poniżej *Min BTC*. Może też pojawić się ostrzeżenie, że **nie udało się sprawdzić etykiet** części adresów — wtedy jakaś giełda lub mikser mogły zostać przeoczone (powtórz śledzenie za chwilę).
5. **Stopped at entities (1)** — podmioty, na których zatrzymały się gałęzie: tu giełda `Huobi.com-2` (kategoria *Exchange*) na 6. poziomie, pod adresem `1KsKsVrJ…LtRmgx`.
6. **Targets** — adresy docelowe: `found` (znaleziony) albo `not found within limits` (nie znaleziony w ramach limitów).
7. **Paths (2)** — lista ścieżek. Każda ma typ (`target` — do celu, albo kategorię podmiotu, np. `exchange`), początek → koniec, liczbę kroków (`4 hops`) i **szacunek przepływu** (*Estimated … ≈ 0.00001436 BTC*) albo informację, że szacunku nie da się policzyć (*No value estimate…*). Zobacz [5](#5-jak-czytać-wyniki--ważne-zastrzeżenia).

### 4.6 Praca ze ścieżkami — pokazywanie tylko wybranych ścieżek

Po śledzeniu graf bywa duży — w przykładzie powyżej to 500 adresów. Aby zostawić tylko to, co istotne:

**1. Wszystkie ścieżki (źródło → cel oraz źródło → stop)**

W zakładce **Trace** włącz przełącznik **Only show addresses on paths (source → target / stop)**. Obok przełącznika widać, ile adresów zostanie ukrytych (tu: `hides 493 traced addresses off-path`). Na grafie zostają tylko adresy i transakcje leżące na ścieżkach, a u góry grafu pojawia się pasek:

![Pasek trybu „tylko ścieżki”](<./assets/pasek_tylko_sciezki.png>)

`13 nodes` — tyle węzłów zostało na grafie. Fragment tak ograniczonego grafu wygląda jak na obrazku w [3.1](#31-jak-czytać-graf): widać na nim rozgałęzienie do giełdy (**STOP**) i do adresu docelowego (**TARGET**).

**2. Jedna konkretna ścieżka**

Przy wybranej ścieżce (na liście *Paths*) albo przy celu lub podmiocie kliknij **View** / **View path**. Rozwinie się opis ścieżki krok po kroku — to najdokładniejszy sposób, żeby ją przeczytać:

![Ścieżka krok po kroku](<./assets/sciezka_szczegoly.png>)

* adresy są ponumerowane **w kolejności przepływu środków** (od `0`), z oznaczeniami `TARGET` / `SOURCE` / `STOP`. Dlatego przy ścieżce znalezionej „wstecz” (kierunek przychodzący) adres startowy (`SOURCE`) jest na **końcu** listy — jak na przykładzie: środki płynęły od adresu docelowego `15JFh88…` do adresu startowego `bc1qq2eu…`,
* pod każdym adresem: transakcja prowadząca do następnego adresu (`↓ tx 915fb4f0a0…75bd62`) oraz kwoty — `in` — ile ten adres wniósł do transakcji, `paid to next` — ile z tej transakcji trafiło do następnego adresu, a w nawiasie liczba wejść i wyjść,
* na dole szacunek przepływu (*Estimated arriving…*) i dwa przyciski:
  * **Highlight & zoom** — podświetla ścieżkę i przybliża do niej graf,
  * **Show only this path** — na grafie zostaje **wyłącznie ta jedna ścieżka**; u góry grafu pojawia się pasek:

    ![Pasek trybu „jedna ścieżka”](<./assets/pasek_jedna_sciezka.png>)

    Początek tej ścieżki na grafie (adres docelowy → transakcja → kolejny adres):

    ![Fragment pojedynczej ścieżki na grafie](<./assets/sledzenie_jedna_sciezka.png>)

    Dłuższe ścieżki nie mieszczą się na ekranie w czytelnym powiększeniu — przesuwaj graf myszą (przeciągnij tło) i przybliżaj kółkiem myszy, albo czytaj ścieżkę z listy kroków powyżej.

**3. Powrót do pełnego grafu**

Kliknij **Show all** na pasku u góry grafu albo wyłącz przełącznik *Only show addresses on paths*. Przycisk **Clear highlight** w lewym panelu zdejmuje żółte podświetlenie.

### 4.6a Przykład do odtworzenia krok po kroku

Wszystkie zrzuty ze śledzenia w tej instrukcji pochodzą z poniższego przykładu. Możesz go powtórzyć u siebie — adresy wystarczy skopiować (przycisk kopiowania pojawia się po najechaniu myszą na pole z adresem).

**Sprawa:** atak ransomware na **Colonial Pipeline** (maj 2021). Okup wynosił 75 BTC. Część środków (63,7 BTC) trafiła po kilku przelewach na adres, z którego w czerwcu 2021 przejęło je FBI.

| Rola | Adres |
| --- | --- |
| **Adres startowy** — tu trafiło 63,7 BTC (przejęte przez FBI) | `bc1qq2euq8pw950klpjcawuy4uj39ym43hs6cfsegq` |
| **Adres docelowy** — tu wpłacono okup (75 BTC) | `15JFh88FcE4WL6qeMLgX5VEAFCbRXjc9fr` |

Adres startowy:

```text
bc1qq2euq8pw950klpjcawuy4uj39ym43hs6cfsegq
```

Adres docelowy:

```text
15JFh88FcE4WL6qeMLgX5VEAFCbRXjc9fr
```

**Krok 1 — dodaj adres startowy.** W lewym panelu (zakładka **View**) wklej adres startowy w pole **ADD ADDRESS** i kliknij **`+`**. Na grafie pojawi się węzeł `bc1qq2euq8…s6cfsegq`, a w zakładce **Address** saldo i `Transactions: 4` (jak na zrzucie w [4.1](#41-dodanie-adresu-i-odczyt-jego-danych)).

**Krok 2 — otwórz okno śledzenia.** Kliknij węzeł **prawym przyciskiem myszy** i wybierz **Trace from this address…**. Pole *Source addresses* jest już wypełnione adresem startowym.

**Krok 3 — wypełnij okno dokładnie tak** (porównaj ze zrzutem w [4.5](#45-automatyczne-śledzenie-przepływu-trace)):

| Pole | Co zrobić |
| --- | --- |
| **Destination addresses** | wklej adres docelowy |
| **Stop at destination addresses** | przełącznik ma być **wyłączony** (szary; opis zaczyna się od *Off:*) |
| **Outgoing / Incoming / Both** | kliknij **Both** |
| **Counterparty strategy** | zostaw *All counterparties (complete, can fan out quickly)* |
| **Stop exploring at** | klikaj kategorie, aż **wszystkie 8** będą miały czerwone obramowanie: Exchange, Service, Mining pool, Known wallet, Mixer, Gambling, Marketplace, Other entity |
| **Max depth** | `6` |
| **Time limit (s)** | `600` |
| **Max addresses** | `500` |
| **Max transactions** | `2000` |
| **Max tx per address** | `100` |
| **Time range** | wybierz **Custom range** |
| **From (UTC)** | 1 maja 2021 (`01.05.2021`) |
| **To (UTC)** | 30 czerwca 2021 (`30.06.2021`) |
| **Min BTC** | `0.01` |
| **Max BTC**, **Min confirmations** | zostaw puste |
| **Include mempool (unconfirmed)** | zostaw zaznaczone |

> Format daty zależy od ustawień przeglądarki — możesz też kliknąć ikonę kalendarza w polu i wybrać datę.

**Krok 4 — uruchom.** Kliknij **Start trace**. Pierwsze uruchomienie trwa zwykle od kilkudziesięciu sekund do kilku minut (dane są pobierane z internetu); kolejne są dużo szybsze, bo dane są już w pamięci podręcznej.

**Krok 5 — sprawdź wynik.** W zakładce **Trace** powinieneś zobaczyć (jak na zrzucie *Wynik śledzenia* w [4.5](#45-automatyczne-śledzenie-przepływu-trace)):

* *Address limit reached (results truncated)* · `500 addresses` · `depth 6`,
* **Stopped at entities (1):** `Huobi.com-2` · Exchange · depth 6,
* **Targets:** `found 15JFh88F…Xjc9fr`,
* **Paths (2):** ścieżka `target` (`4 hops`) i ścieżka `exchange` do Huobi (`6 hops`).

> Liczby pomocnicze (czas trwania, liczba rozwiniętych adresów, liczba pominiętych powiązań) mogą się nieznacznie różnić — zależą od odpowiedzi serwisów z danymi. Znalezione ścieżki, cel i giełda powinny być takie same.

**Krok 6 — zostaw na grafie tylko ścieżki.** Włącz przełącznik **Only show addresses on paths (source → target / stop)**. Na pasku u góry grafu pojawi się `Showing only trace paths (source → target / stop) · 13 nodes`. Przybliż graf kółkiem myszy w okolicy rozgałęzienia — zobaczysz giełdę `Huobi.com-2` z oznaczeniem **STOP** i adres docelowy z oznaczeniem **TARGET** (jak na zrzucie w [3.1](#31-jak-czytać-graf)).

**Krok 7 — przeczytaj ścieżkę do celu.** Na liście **Paths** przy ścieżce oznaczonej `target` kliknij **View**. Rozwinie się lista 5 adresów (`0` – `4`): od `15JFh88FcE…Xjc9fr` (TARGET) do `bc1qq2euq8…cfsegq` (SOURCE), z kwotami w każdym kroku (jak na zrzucie *Ścieżka krok po kroku* w [4.6](#46-praca-ze-ścieżkami--pokazywanie-tylko-wybranych-ścieżek)). Widać na niej drogę środków w kolejnych krokach: 75 BTC → 63,749 BTC → 63,7 BTC → adres przejęty przez FBI. **Zwróć uwagę na krok `0`:** adres docelowy wniósł do transakcji 75 BTC, ale do następnego adresu trafiło z niej tylko `0.00001693 BTC` — to przykład zastrzeżenia o filtrze *Min BTC* z [5](#5-jak-czytać-wyniki--ważne-zastrzeżenia). Dlatego zawsze czytaj kolumnę `paid to next`.

**Krok 8 — pokaż tylko tę jedną ścieżkę.** Kliknij **Show only this path**. Na grafie zostanie 9 węzłów (5 adresów i 4 transakcje), a pasek u góry pokaże `Showing one trace path · 9 nodes`.

**Krok 9 — ścieżka do giełdy.** Wróć do listy **Paths** i przy ścieżce `exchange` (do `1KsKsVrJ…LtRmgx`, *Huobi.com-2*) kliknij **View**, a potem **Show only this path**. Ta ścieżka ma *No value estimate (mixed directions…)* — zmienia kierunek po drodze, więc pokazuje powiązanie między adresami, a nie jeden ciąg przelewów (patrz [5](#5-jak-czytać-wyniki--ważne-zastrzeżenia)).

**Krok 10 — powrót.** Kliknij **Show all** na pasku u góry grafu. Jeśli chcesz zachować wynik, zapisz go jako migawkę projektu ([4.12](#412-zapisywanie-pracy-sesja-projekty-i-migawki)) albo wyeksportuj do pliku ([4.13](#413-eksport-i-import)).

### 4.7 Szukanie ścieżki między dwoma adresami

Prawy przycisk na adresie → **Find path to another address…** → wybierz drugi adres z listy (można filtrować po adresie lub etykiecie) i kierunek (*Outgoing* / *Incoming*). Aplikacja podświetli łańcuch transakcji łączący oba adresy **w ramach tego, co już jest na grafie** — nie pobiera nowych danych. Jeśli chcesz szukać połączenia w całym blockchainie, użyj automatycznego śledzenia z adresem docelowym ([4.5](#45-automatyczne-śledzenie-przepływu-trace)).

### 4.8 Klastry portfeli

Klaster to grupa adresów, które prawdopodobnie należą do tego samego właściciela (heurystyka *common-input-ownership* — adresy użyte razem jako wejścia jednej transakcji).

* Przełącznik **CLUSTERS** w lewym panelu:
  * **Provider** — klastry z WalletExplorer,
  * **Inferred** — klastry wyliczone lokalnie z transakcji obecnych na grafie,
  * **None** — bez kolorowania.
* Adresy z jednego klastra mają ten sam kolor ramki i kropki. Lista klastrów pokazuje liczbę adresów na grafie; ikona **celownika** podświetla klaster, ikona **oka** go ukrywa.
* Zakładka **Cluster** dolnego panelu: członkowie klastra (z przyciskiem dodania do grafu), heurystyka, pewność, a dla klastrów lokalnych — **dowody** (transakcje, w których adresy wydały środki razem).
* **Show cluster addresses** (menu kontekstowe) otwiera tę zakładkę dla wybranego adresu.

> Klastry to **podpowiedź analityczna**, a nie potwierdzona tożsamość.

### 4.9 Podmioty (giełdy, miksery…) i filtr kategorii

![Lista rozpoznanych podmiotów](<./assets/entities.png>)

* Adresy rozpoznane jako podmioty (np. `Bitstamp.net`, `Huobi.com-2`) dostają ikonę kategorii i znacznik **`UNVERIFIED`**, dopóki analityk ich nie zweryfikuje.
* Sekcja **ENTITIES** w lewym panelu zbiera wszystkie podmioty z grafu: nazwa, kategoria, status weryfikacji, liczba adresów.
* **SHOW CATEGORIES** — kliknięcie kategorii (Exchange, Service, Mining pool, Known wallet, Mixer, Gambling, Marketplace, Other entity, Unlabelled) ukrywa lub pokazuje wszystkie adresy tej kategorii; liczba przy kategorii to liczba takich adresów na grafie.
* Jak podmiot wygląda na grafie — patrz węzeł `Huobi.com-2` w [3.1](#31-jak-czytać-graf).

### 4.10 Własne etykiety i weryfikacja

W zakładce **Address**, sekcja **Labels**:

1. Wpisz nazwę (np. *Case 42 – suspect wallet*), wybierz kategorię i opcjonalnie notatkę / dowód.
2. Zaznacz **I have evidence — mark verified**, jeśli masz dowód (np. odpowiedź giełdy na wezwanie) — etykieta zostanie oznaczona jako zweryfikowana.
3. Kliknij **Add label**. Etykieta pojawi się na węźle i w sekcji *ENTITIES*.

Etykiety dostawcy (np. z WalletExplorer) też można **zweryfikować** (z podaniem dowodu) i **cofnąć weryfikację**. Własną etykietę usuwasz ikoną kosza. Etykiety są zapisywane w bazie danych, więc zostają po restarcie.

### 4.11 Widok grafu, wyszukiwanie i układ

* **VIEW: Address ↔ Tx** — dokładna struktura: adres → transakcja → adres (wejścia i wyjścia).
* **VIEW: Address only** — uproszczony widok samych połączeń między adresami. Krawędź oznacza „był wejściem i wyjściem tej samej transakcji”, a **nie** „przesłał środki temu adresowi”.
* **SEARCH GRAPH** — wyszukuje na grafie adres, etykietę lub identyfikator transakcji i podświetla wynik.
* **Auto layout** — porządkuje graf od lewej do prawej według przepływu, bez nachodzących na siebie węzłów; z zaznaczonym **on change** układa się automatycznie po każdej zmianie.
* Węzły można przeciągać myszą, kółkiem myszy przybliżać, a minimapą przesuwać widok.

### 4.12 Zapisywanie pracy: sesja, projekty i migawki

**Sesja w przeglądarce:** praca jest na bieżąco zapisywana lokalnie (*Draft saved locally*). Po odświeżeniu strony lub ponownym otwarciu aplikacji graf wraca, a komunikat *Restored your previous session* ma przycisk **Start fresh**, który zaczyna od pustej planszy.

**Projekty** (menu w górnym pasku):

![Tworzenie nowego projektu](<./assets/tworzenie_projektu.png>)

* **New project…** — nazwa (np. *Case 42 – exchange theft*), opcjonalny opis i zaznaczenie *Save the current graph as the first snapshot*.
* **Autozapis** — podczas pracy w projekcie zmiany zapisują się automatycznie (*Autosaved to project*). Aplikacja pamięta otwarty projekt także po odświeżeniu.
* **Save snapshot…** — ręczne zapisanie nazwanej wersji analizy.
* **Open project…** — przełączenie na inny projekt i otwarcie dowolnej migawki. Otwarcie migawki zastępuje bieżący graf i pokazuje dane **dokładnie takie, jak w chwili zapisu**, bez ponownego odpytywania źródeł.
* Migawki można usuwać.

![Menu projektu i migawki](<./assets/snapshot.png>)

### 4.13 Eksport i import

![Menu eksportu](<./assets/export.png>)

**Eksport całego grafu**

W górnym pasku kliknij **Export**, a następnie wybierz jeden z formatów grafu:

![Menu eksportu grafu](<./assets/export_graph_file.png>)

* **Graph as SVG** — zalecany format dla wąskich i wysokich grafów. SVG jest formatem wektorowym:
  linie połączeń i tekst węzłów pozostają ostre przy każdym przybliżeniu i rozmiarze wydruku.
  Eksport SVG nie dodaje ciemnego tła planszy.
* **Graph as PNG** — format rastrowy do publikacji i udostępniania. Najdłuższy bok grafu jest
  ograniczony do 2400 pikseli, aby plik był praktyczny.
* **Graph as PDF** — format rastrowy dopasowany do strony A4. Jest wygodny do wydruku i przesłania
  jako dokument, ale przy bardzo dużym lub wąskim grafie szczegóły mogą być mniej czytelne niż w SVG.
* **Graph as JPEG** — format rastrowy z ciemnym tłem. Najdłuższy bok jest ograniczony do
  2400 pikseli.

Eksport obejmuje cały graf, a nie tylko fragment widoczny na ekranie. Przygotowywanie obrazu
tymczasowo dopasowuje widok do granic wszystkich węzłów, a po zakończeniu eksportu przywraca
dotychczasowe przybliżenie i położenie planszy.

**Dla wąskich grafów najlepszą rozdzielczość zapewnia SVG.** PNG i PDF mogą nie zachować najlepszej
czytelności dla grafów o dużej wysokości lub małej szerokości, ponieważ są ograniczone rozdzielczością
rastrową. Jeśli potrzebujesz obrazu do wstawienia do raportu lub prezentacji, najpierw użyj SVG.

![Przykład grafu wyeksportowanego do SVG](<./assets/export_graph_sample.svg>)

**Eksport danych i import**

* **Export → Investigation (JSON, re-importable)** — kompletne dochodzenie (graf, pozycje węzłów, transakcje, klastry, etykiety, historia eksploracji i śledzeń) w jednym pliku. Można go przesłać współpracownikowi.
* **Import** — wczytuje taki plik (**zastępuje** bieżący graf).
* **Eksport CSV** (do Excela): **Addresses**, **Transactions**, **Inputs & outputs** oraz **Trace paths** (aktywne po wykonaniu śledzenia).

### 4.14 Stan źródeł danych (Providers)

![Zakładka Providers](<./assets/providers.png>)

Zakładka **Providers** w dolnym panelu:

* **Probe providers** — test połączenia ze wszystkimi źródłami (wynik w kolumnie *Last probe*: `ok` lub `fail`, oraz `tip` — numer najnowszego bloku widzianego przez źródło).
* **Routing** — kolejność źródeł dla danych sieciowych (`chain`) i dla klastrów/etykiet (`attribution`). Gdy pierwsze źródło zawiedzie, aplikacja automatycznie przechodzi do następnego (w podpisie danych widać wtedy `fallback`).
* Tabela źródeł:

| Kolumna | Znaczenie |
| --- | --- |
| **Provider** / **Enabled** | nazwa źródła i czy jest włączone w `.env.local` |
| **Capabilities** | jakie dane dostarcza (`addressInfo` — dane adresu, `addressTransactions` — historia, `transaction` — szczegóły transakcji, `walletCluster` / `clusterAddresses` — klastry, `addressLabels` — etykiety) |
| **Circuit** | `closed` — działa normalnie; `open` — chwilowo pomijane po serii błędów; `half_open` — aplikacja sprawdza, czy źródło znów działa |
| **OK / Fail** | liczba udanych / nieudanych zapytań od uruchomienia |
| **Avg latency** | średni czas odpowiedzi |
| **Last error** | ostatni błąd |

Na zrzucie widać typowe sytuacje: **Tokenview** ma błąd `unauthorized: HTTP 401` (brak ważnego klucza API — dane idą wtedy z Esplory), **WalletExplorer** i **Esplora** pokazują pojedyncze błędy `timeout` / `rate_limited` (serwis chwilowo nie odpowiedział lub ograniczył liczbę zapytań — aplikacja ponawia zapytanie lub używa innego źródła). Pojedyncze błędy przy dużej liczbie `OK` są normalne. Wiersz **Mock (fixtures)** to wbudowane dane testowe — w normalnej pracy jest wyłączony (`Enabled: no`).

---

## 5. Jak czytać wyniki — ważne zastrzeżenia

* **Ścieżka to powiązanie, nie dowód.** Ścieżka oznacza łańcuch transakcji, w którym każdy adres był wejściem kolejnej transakcji. Bitcoin nie przypisuje konkretnych wejść do konkretnych wyjść, więc nie jest to dowód, że *te same* monety przeszły tą drogą.
* **Szacunek przepływu** (*Estimated … proportional (haircut)*) zakłada, że każde wyjście jest finansowane przez wszystkie wejścia proporcjonalnie do ich wartości. To heurystyka, nie fakt z blockchaina. Przy ścieżkach, które **zmieniają kierunek** (możliwe przy *Both*), lub przy niepełnych danych szacunek nie jest liczony (*No value estimate…*).
* **Kierunek Both:** ścieżka może łączyć kroki przychodzące i wychodzące — wtedy pokazuje powiązanie między adresami, a nie jeden ciąg przepływu. Sprawdzaj kolejne kroki w widoku **View path** (kolumny `in …` i `paid to next …`).
* **Min BTC przy krokach przychodzących** porównuje to, ile kontrahent **wniósł** do transakcji (suma jego wejść), a nie ile trafiło do śledzonego adresu. Ścieżka może więc przejść przez bardzo małe wyjście mimo filtra 0.01 BTC. Przykład z [4.6](#46-praca-ze-ścieżkami--pokazywanie-tylko-wybranych-ścieżek): w kroku `0` adres wniósł `75.00050000 BTC`, ale do następnego adresu trafiło tylko `0.00001693 BTC` — dlatego szacunek przepływu dla całej ścieżki wyszedł ≈ 0.00001436 BTC. Zawsze sprawdzaj kolumnę `paid to next` w *View path*.
* **Długa historia adresu:** dla jednego adresu aplikacja przegląda do około **200 najnowszych transakcji** (z kluczem Tokenview — ok. 400). Jeśli adres ma ich dużo więcej (np. późniejszy „spam” drobnymi kwotami), starsze zdarzenia mogą nie zostać znalezione, a śledzenie zwróci pusty wynik. Komunikat *limit reached — more history exists* w zakładce *Exploration* to sygnał, że historia jest dłuższa.
* **Kierunek Both szybko się rozrasta** — przy wielu adresach startowych lub kampaniach z wieloma ofiarami szybciej wyczerpie limity. Jeśli wynik jest ucięty na małej głębokości, zawęź daty, podnieś Min BTC albo użyj samego *Outgoing*.
* **Klastry i etykiety** pochodzą z heurystyk i zewnętrznych baz — do czasu weryfikacji są oznaczone jako `UNVERIFIED`.

---

## 6. Rozwiązywanie problemów

| Problem | Rozwiązanie |
| --- | --- |
| **`pnpm.ps1 cannot be loaded… not digitally signed`** (Windows) | używaj `pnpm.cmd …` albo ustaw `Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned` (patrz [1.1](#11-potrzebne-programy)) |
| **Terminal nie rozpoznaje `pnpm`** | zamknij i otwórz terminal; jeśli dalej nie działa — `npm install -g pnpm` |
| **`Internal server error (500)` lub `MaxRetriesPerRequestError`** przy ładowaniu strony | baza / Redis nie działa — dla Docker: uruchom Docker Desktop i `pnpm infra:up`; dla Podman: `podman machine start` i `pnpm infra:podman:up` |
| **`failed to connect to the container API`** przy uruchamianiu usług | Docker Desktop lub maszyna Podman nie jest uruchomiona — włącz odpowiednią usługę i poczekaj, aż wystartuje |
| **`persistence_disabled`** przy tworzeniu projektu | brak `DATABASE_URL` w `.env.local` lub nie wykonano `pnpm db:migrate`; pracę możesz zawsze zapisać przez **Export → Investigation (JSON)** |
| **`Another next dev server is already running`** | aplikacja już działa — wejdź na `http://localhost:3000` albo zamknij stary proces poleceniem `taskkill /PID <numer z komunikatu> /F` |
| **Tokenview pokazuje błąd `unauthorized: HTTP 401`** w zakładce *Providers* | klucz API jest nieprawidłowy lub wygasł; aplikacja działa dalej na Esplorze — popraw klucz albo ustaw `TOKENVIEW_ENABLED=false` |
| **Śledzenie zwraca 0 transakcji dla starego zdarzenia** | adres ma zbyt długą historię (patrz [5](#5-jak-czytać-wyniki--ważne-zastrzeżenia)) — zacznij od adresu położonego bliżej zdarzenia |
| **Komunikat, że nie udało się sprawdzić etykiet** w wyniku śledzenia | źródło etykiet ograniczyło liczbę zapytań — powtórz śledzenie za chwilę (dane z pamięci podręcznej przyspieszą je) |
| **Zmiany w `.env.local` nie działają** | po każdej zmianie zatrzymaj aplikację (`Ctrl + C`) i uruchom ponownie `pnpm dev` |
