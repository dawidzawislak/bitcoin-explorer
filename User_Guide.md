# Bitcoin Flow Explorer — Instrukcja instalacji i obsługi

**Bitcoin Flow Explorer** to aplikacja działająca w przeglądarce, która pozwala wizualizować przepływ Bitcoinów między adresami i transakcjami. Na grafie oddziela **twarde fakty z sieci Bitcoin** (transakcje, kwoty) od **podpowiedzi analitycznych** (grupowanie portfeli w klastry oraz etykiety giełd i mikserów).

---

## 1. Co musisz zainstalować przed startem

Zanim uruchomisz aplikację, zainstaluj na komputerze dwa darmowe narzędzia:

1. **Node.js (wersja 20 lub nowsza, najlepiej 24 LTS)**
   * Wejdź na stronę [nodejs.org](https://nodejs.org/) i pobierz wersję **LTS**.
   * Uruchom pobrany plik i klikaj **Dalej / Next** aż do zakończenia instalacji.
2. **pnpm (menedżer paczek)**
   * Otwórz **Terminal** (na macOS: naciśnij `Cmd + Spacja`, wpisz `Terminal` i kliknij Enter; na Windows: kliknij Start, wpisz `PowerShell` i otwórz).
   * Wklej poniższą komendę i naciśnij Enter:
     ```bash
     npm install -g pnpm
     ```
   * Po zakończeniu **zamknij i ponownie otwórz okno terminala**.

> **Sprawdzenie, czy wszystko działa:** wpisz w terminalu `node -v` oraz `pnpm -v`. Jeśli pojawią się numery wersji (np. `v24.x.x` i `10.x.x` lub nowsza), możesz przejść dalej.

---

## 2. Najszybsze uruchomienie (w 2 minuty, bez bazy danych)

Ten tryb działa **od razu i bez podawania żadnych kluczy API**. Aplikacja uruchomi się z wbudowanym zestawem danych testowych (w górnym pasku zobaczysz żółtą etykietę `MOCK DATA`), dzięki czemu możesz bezpiecznie ją przetestować.

1. **Wejdź w terminalu do folderu z projektem:**
   * Wpisz `cd ` (ze spacją na końcu), przeciągnij folder z projektem do okna terminala i naciśnij Enter.
2. **Zainstaluj składniki aplikacji** (robi się to raz, może potrwać 1–2 minuty):
   ```bash
   pnpm install
   ```
3. **Utwórz plik z ustawieniami** (skopiuj gotowy szablon):
   * **macOS / Linux:**
     ```bash
     cp .env.example .env.local
     ```
   * **Windows (PowerShell):**
     ```powershell
     Copy-Item .env.example .env.local
     ```
4. **Uruchom aplikację:**
   ```bash
   pnpm dev
   ```
   Gdy zobaczysz komunikat `Ready` oraz adres `http://localhost:3000`, aplikacja działa poprawnie. Podczas klikania w przeglądarce w terminalu będą pojawiać się zielone wpisy z kodem `200` — to normalny objaw poprawnej pracy (nie zamykaj tego okna!).

   ![Poprawnie działający terminal z logami aplikacji](<./assets/przykładowe_logi.png>)

5. **Otwórz przeglądarkę internetową** (Chrome, Safari, Firefox, Edge) i wpisz adres:
   **`http://localhost:3000`**

> **Jak wyłączyć aplikację?** Wróć do okna terminala i naciśnij jednocześnie klawisze **`Ctrl + C`**.

### Gotowe adresy do przetestowania (tryb `MOCK DATA`)

Skopiuj którykolwiek z poniższych adresów testowych i wklej go w lewym panelu aplikacji (pole `ADD ADDRESS`), aby zobaczyć jak działa graf:

| Rola w scenariuszu testowym | Adres testowy |
| --- | --- |
| Ofiara (nieopisany klaster) | `bc1qkx2tuf3vp7uguqtlw6arwzqsl9d8ff5lt6la65` |
| Giełda (hot wallet) | `bc1qgp6ch3zl2xacxnlj2jfk79mntdftu9naezkc77` |
| Mikser | `bc1qxlmlv2a4qh5dt962c5uyr3smrjpkpne45hs7x6` |
| Podejrzany (ma niepotwierdzoną transakcję) | `bc1p25x7p9w70w86k9n2c4csrtffw90vqcnzcklxs8w87qtwfhj8aznsl2ecwq` |

---

## 3. Przełączenie na prawdziwe dane z sieci Bitcoin (darmowe)

Gdy skończysz testy i zechcesz analizować prawdziwe adresy Bitcoin:

1. Otwórz plik **`.env.local`** (znajduje się w głównym folderze projektu) w dowolnym edytorze tekstu (np. Notatnik, TextEdit, VS Code).
2. Wklej (lub podmień) poniższe linijki — korzystają z darmowych źródeł (Esplora + WalletExplorer) i **nie wymagają rejestracji ani kluczy API**:

```env
USE_MOCK_PROVIDERS=false
ESPLORA_ENABLED=true
WALLETEXPLORER_ENABLED=true
PROVIDER_PRIORITY_CHAIN=esplora
PROVIDER_PRIORITY_ATTRIBUTION=walletexplorer
```

3. Zapisz plik.
4. Zrestartuj aplikację: w terminalu wciśnij **`Ctrl + C`**, a następnie ponownie wpisz **`pnpm dev`**.

*(Opcjonalnie: jeśli posiadasz płatny klucz API do serwisu **Tokenview**, dopisz `TOKENVIEW_ENABLED=true`, `TOKENVIEW_API_KEY=twoj_klucz` i ustaw `PROVIDER_PRIORITY_CHAIN=tokenview,esplora` — przyspieszy to pobieranie dużych historii transakcji.)*

---

## 4. Opcjonalnie: Zapisywanie projektów w bazie danych (PostgreSQL + Redis)

Aplikacja działa w pełni również **bez** tego kroku (twoja praca zapisuje się automatycznie jako szkic w przeglądarce i zawsze możesz ją zapisać do pliku przyciskiem **Export**).

Baza danych jest potrzebna dopiero wtedy, gdy chcesz korzystać z menu **Projektów i migawek (Snapshots)** oraz zachowywać własne etykiety po restarcie komputera.

1. **Zainstaluj i uruchom Docker Desktop** (ze strony [docker.com](https://www.docker.com/products/docker-desktop/)) — aplikacja musi działać w tle.
   * *Używasz **Podmana** zamiast Dockera na macOS?* Upewnij się, że masz uruchomioną maszynę (`podman machine start`) oraz zainstalowany dodatek Compose (`brew install docker-compose`), a komendy w `package.json` wskazują na `podman compose`.
2. **Uruchom bazę danych i pamięć podręczną (Redis):**
   ```bash
   pnpm infra:up
   ```
   *(Pierwsze uruchomienie pobierze obrazy bazy — poczekaj, aż terminal zakończy pracę.)*
3. **Dopisz adresy bazy do pliku `.env.local`:**
   ```env
   DATABASE_URL=postgres://bfe:bfe@localhost:5433/bfe
   REDIS_URL=redis://localhost:6380
   ```
4. **Przygotuj tabele w bazie danych** (wykonujesz tylko raz):
   ```bash
   pnpm db:migrate
   ```
5. **Uruchom aplikację ponownie:**
   ```bash
   pnpm dev
   ```

Gdy skończysz pracę, możesz wyłączyć bazę danych poleceniem `pnpm infra:down`.

---

## 5. Rozwiązywanie najczęstszych problemów

* **Po wklejeniu prawdziwego adresu Bitcoin pokazuje saldo `0.00000000 BTC` i `0` transakcji:**
  Spójrz w lewy górny róg ekranu — jeśli widzisz żółty napis **`MOCK DATA`**, aplikacja nadal działa w trybie testowym offline i nie łączy się z prawdziwym blockchainem.
  * **Rozwiązanie:** wykonaj **Krok 3** (włącz prawdziwych dostawców w `.env.local`) i zrestartuj serwer (`Ctrl + C`, potem `pnpm dev`).
* **Błąd `MaxRetriesPerRequestError` lub `Internal server error (500)` przy ładowaniu strony:**
  Masz wpisaną linijkę `REDIS_URL=...` w pliku `.env.local`, ale baza/Redis nie jest uruchomiona.
  * **Rozwiązanie:** uruchom bazę komendą `pnpm infra:up`, **albo** usuń (lub zakomentuj znakiem `#`) linijki `REDIS_URL` i `DATABASE_URL` z `.env.local` i uruchom ponownie `pnpm dev`.
* **Komunikat `persistence_disabled` przy próbie utworzenia projektu:**
  Nie podłączono bazy PostgreSQL. Możesz spokojnie zapisywać swoją pracę bez bazy używając przycisku **Export → Investigation (JSON)** w prawym górnym rogu.
* **Terminal nie rozpoznaje komendy `pnpm`:**
  Zamknij wszystkie okna terminala i otwórz nowe. Jeśli nadal nie działa, uruchom `npm install -g pnpm` ponownie.
* **Zmiany w pliku `.env.local` nie działają:**
  Zawsze po edycji `.env.local` zatrzymaj serwer (`Ctrl + C`) i wpisz ponownie `pnpm dev`.

---

## 6. Przewodnik po funkcjach aplikacji

### Pierwszy ekran i układ interfejsu (tryb `MOCK DATA`)

![Ekran startowy aplikacji w trybie danych testowych](<./assets/tryb_mock_data.png>)

Po wejściu na `http://localhost:3000` zobaczysz trzy główne obszary robocze:
* **Górny pasek:** pokazuje nazwę aplikacji, żółtą etykietę **`MOCK DATA`** (gdy aktywne są dane testowe), menu projektów oraz przyciski **Export** i **Import**.
* **Lewy panel (zakładka `View`):**
  * **ADD ADDRESS:** tu wklejasz adres Bitcoin (zaczynający się od `bc1...`, `1...` lub `3...`) i klikasz **`+`**, aby dodać go na planszę.
  * **SEARCH GRAPH:** szybkie wyszukiwanie adresów, etykiet lub ID transakcji już obecnych na grafie.
  * **VIEW (`Address ↔ Tx` / `Address only`):** przełącznik między dokładnym widokiem transakcji (adresy i bloki transakcji) a uproszczonym widokiem samych połączeń między adresami.
  * **CLUSTERS (`Provider` / `Inferred` / `None`):** decyduje, czy adresy mają być kolorowane według grup portfeli z bazy dostawcy, wyliczanych lokalnie, czy bez kolorowania.
* **Środkowe płótno (graf) oraz dolny panel szczegółów:** na środku budujesz mapę przepływów (z minimapą i przyciskami przybliżania po prawej), a na dole przeglądasz szczegóły zaznaczonego elementu.

### Dodawanie adresu: tryb testowy vs. prawdziwe dane (`LIVE`)

![Dodanie prawdziwego adresu w trybie danych testowych (brak historii)](<./assets/dodanie_adresu.png>)

Po wklejeniu adresu w pole **ADD ADDRESS** i kliknięciu **`+`** na planszy pojawia się pierwszy węzeł, a w dolnym panelu otwiera się zakładka **Address**. Zwróć uwagę na etykietę w lewym górnym rogu oraz podpis w lewym dolnym rogu:
* W trybie **`MOCK DATA`** (powyżej) prawdziwy adres spoza zestawu testowego pokaże `0.00000000 BTC`, `0` transakcji oraz źródło `mock · reported`.

![Ten sam adres po włączeniu prawdziwych źródeł danych (LIVE + MOCK FALLBACK)](<./assets/live_mock_fallback.png>)

* Po przełączeniu na prawdziwe źródła danych (etykieta **`LIVE + MOCK FALLBACK`** lub brak etykiety `MOCK DATA`) ten sam adres natychmiast pobiera rzeczywiste dane z sieci: aktualne saldo (`Balance`), łączne wpływy i wypływy (`Total received` / `Total sent`), liczbę transakcji (`Transactions`) oraz datę ostatniej aktywności (`Last seen`), wraz ze źródłem danych (np. `tokenview · reported`).
* **Klastry (`Clusters`):** jeśli dostawca (np. WalletExplorer) rozpoznał grupę portfeli, węzeł otrzymuje kolorowe obramowanie, poziom pewności heurystyki (np. `confidence 70%`) i pojawia się w lewym panelu pod `CLUSTERS` (gdzie ikoną celownika możesz go podświetlić, a ikoną oka ukryć).
* **Własne etykiety (`Labels`):** po prawej stronie dolnego panelu możesz dopisać własną nazwę adresu (np. *Case 42 – suspect wallet*), wybrać kategorię, dodać notatkę z dowodem i zaznaczyć **`I have evidence — mark verified`**, aby oznaczyć etykietę jako zweryfikowaną.
* **Układ automatyczny (`Auto layout`):** przycisk nad dolnym panelem porządkuje graf; zaznaczenie `on change` sprawia, że węzły układają się automatycznie przy każdym dodaniu nowych elementów.

### Menu kontekstowe adresu (prawy przycisk myszy)

![Menu kontekstowe po kliknięciu prawym przyciskiem na adres](<./assets/mozliwosci.png>)

Najwygodniejszy sposób pracy z aplikacją to kliknięcie **prawym przyciskiem myszy** na dowolny dodany adres. Otworzy się menu z pełną listą akcji:
* **Explore incoming / outgoing / both directions:** natychmiast pobiera i dorysowuje transakcje przychodzące, wychodzące lub w obu kierunkach.
* **Explore with filters...:** pozwala jednorazowo zawęzić wyszukiwanie (np. tylko konkretne daty lub kwoty).
* **Show cluster addresses:** wyświetla inne adresy należące do tego samego klastra (portfela).
* **Trace from this address...:** uruchamia automatyczne wieloetapowe śledzenie przepływu środków.
* **Find path to another address...:** szuka ścieżki połączeń między dwoma adresami obecnymi na grafie.
* **Show address details / List transactions:** otwiera szczegóły adresu lub jego listę transakcji w dolnym panelu.
* **Open external blockchain explorer:** otwiera dany adres w zewnętrznym eksploratorze blockchaina.
* **Remove from graph:** usuwa wybrany węzeł z planszy.

### Jak czytać gotowy graf i rozpoznane podmioty (`Entities`)

![Przykładowy graf przepływu Bitcoinów z klastrami i giełdami](<./assets/przykładowy_raport.png>)

Graf układa się automatycznie od lewej do prawej strony zgodnie z kierunkiem przepływu środków:
* **Czerwone linie (po lewej od transakcji)** pokazują wejścia — czyli skąd środki zostały wysłane i w jakiej kwocie (np. `6.66767832 BTC`).
* **Środkowe prostokąty z ikoną strzałek** to konkretne transakcje Bitcoin — pokazują skrócony identyfikator, liczbę wejść i wyjść (np. `1 in · 72 out`), liczbę potwierdzeń (`conf`) oraz informację o ukrytych adresach (np. `+70 not on graph`), by nie zaśmiecać widoku.
* **Zielone linie (po prawej od transakcji)** pokazują wyjścia — dokąd trafiły środki.
* **Kolorowe obramowania i kropki przy adresach** oznaczają przynależność do tego samego klastra portfela. Rozpoznane serwisy (np. `Bitstamp.net`, `Huobi.com-2`) dostają ikonę instytucji oraz znacznik **`UNVERIFIED`** (dopóki analityk ręcznie ich nie zweryfikuje).

![Lista rozpoznanych podmiotów (giełd i pul wydobywczych) w panelu bocznym](<./assets/entities.png>)

Wszystkie rozpoznane na grafie podmioty zbierane są również w lewym panelu w sekcji **ENTITIES** — wraz z ikoną kategorii (np. niebieski budynek dla giełd typu `Bitstamp.net`, `Huobi.com-2`, `Bittrex.com` lub żółty kilof dla pul wydobywczych takich jak `HaoBTC.com`), statusem weryfikacji (`UNVERIFIED`) i liczbą przypisanych adresów na grafie. Poniżej listy sekcja **SHOW CATEGORIES** pozwala jednym kliknięciem ukrywać lub pokazywać całe kategorie (np. giełdy, miksery, serwisy, nieoznaczone adresy).

### Eksploracja ręczna i automatyczne śledzenie (Panel boczny)

![Panel eksploracji ręcznej i automatycznego śledzenia](<./assets/exploration.png>)

W lewym panelu w zakładce **Exploration** kontrolujesz, jak głęboko i jakimi kryteriami rozszerzasz graf:
* **Manual Exploration (Eksploracja ręczna):** ustaw domyślne filtry — przedział czasu (*Time range*), minimalną i maksymalną kwotę (*Min/Max BTC*), minimalną liczbę potwierdzeń (*Min confirmations*) oraz limit transakcji (*Max transactions*). Możesz też włączyć niepotwierdzone transakcje z mempoola (*Include mempool*) lub pominąć znane giełdy i serwisy (*Don't add known entities*).
* **Szybkie rozwijanie:** dla aktualnie zaznaczonego adresu (*Focused*) kliknij **In** (wpływy), **Out** (wypływy) lub **Both** (oba kierunki).
* **Automatic Tracing (Automatyczne śledzenie):** przycisk **New trace...** uruchamia automatyczne przeszukiwanie przepływu środków z jednego lub wielu adresów startowych. Domyślnie algorytm zatrzymuje ścieżkę w momencie natrafienia na giełdę lub mikser.

### Lista transakcji adresu (Panel dolny)

![Lista transakcji wybranego adresu](<./assets/transactions.png>)

W dolnym panelu w zakładce **Transactions** widzisz tabelę z historią zaznaczonego adresu:
* czas transakcji (UTC), skrócony identyfikator (`Txid`), liczbę potwierdzeń (`Status`), zmianę salda dla tego adresu (`Net for address`) oraz liczbę wejść i wyjść (`In/Out`),
* w prawym górnym rogu wyświetlany jest znacznik pochodzenia danych (np. `tokenview · reported · cached`), dzięki czemu zawsze wiesz, skąd pochodzi informacja i kiedy ją pobrano,
* kliknięcie **`+ On graph`** przy wybranej transakcji od razu dodaje ją do aktualnego widoku grafu.

### Stan dostawców danych (Zakładka `Providers`)

![Zakładka Providers ze stanem i opóźnieniami dostawców danych](<./assets/providers.png>)

Jeśli chcesz sprawdzić, skąd aplikacja aktualnie pobiera dane lub czy jakiś zewnętrzny serwis nie ma awarii, otwórz w dolnym panelu zakładkę **Providers**:
* na górze widać kolejność źródeł (*Routing*), z których aplikacja korzysta dla danych sieciowych (`chain`) i etykiet/klastrów (`attribution`),
* tabela prezentuje listę wszystkich dostawców (`Tokenview`, `WalletExplorer`, `Esplora`, `Blockchair`, `Mock`), czy są włączeni (`Enabled`), ich stan (`Circuit: closed` oznacza brak blokady), liczbę udanych i nieudanych zapytań (`OK / Fail`) oraz średni czas odpowiedzi (`Avg latency`),
* przycisk **`Probe providers`** pozwala jednym kliknięciem przetestować połączenie ze wszystkimi aktywnymi źródłami.

### Zapisywanie pracy: Projekty i migawki (Snapshots)

![Tworzenie nowego projektu](<./assets/tworzenie_projektu.png>)

![Menu projektu i zapisywanie migawek](<./assets/snapshot.png>)

Jeśli korzystasz z bazy PostgreSQL (Krok 4), możesz organizować dochodzenia w **Projekty**:
* **New project:** nadajesz nazwę i opcjonalny opis; zaznaczenie opcji *Save the current graph as the first snapshot* od razu zapisuje obecny graf jako punkt wyjścia.
* **Autozapis i migawki:** podczas pracy nad projektem aplikacja automatycznie zapisuje postęp (*Autosaved to project*). W menu projektu w górnym pasku możesz w każdej chwili ręcznie zapisać osobną wersję analizy (**Save snapshot...**), przełączyć się na inny projekt (**Open project...**) lub utworzyć nowy (**New project...**). Otwarcie migawki odtwarza dokładnie zapisany stan grafu bez ponownego odpytywania zewnętrznych serwisów.

### Eksport i import dochodzenia

![Menu eksportu i importu grafu](<./assets/export.png>)

Nawet bez skonfigurowanej bazy danych aplikacja na bieżąco zapisuje lokalny szkic w przeglądarce (*Draft saved locally*). W prawym górnym rogu masz dodatkowo przyciski **Export** oraz **Import**:
* **Investigation (JSON, re-importable):** zapisuje kompletne dochodzenie (graf, pozycje węzłów, transakcje, klastry, etykiety i historię) do jednego pliku. Taki plik możesz przesłać współpracownikowi lub wczytać później przyciskiem **Import**.
* **Pliki CSV (do Excela / arkuszy kalkulacyjnych):** osobny eksport listy adresów (**Addresses**), transakcji (**Transactions**), dokładnych wejść i wyjść (**Inputs & outputs**) oraz ścieżek z automatycznego śledzenia (**Trace paths** — aktywne po uruchomieniu śledzenia).
