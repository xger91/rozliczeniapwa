# Rozliczenia Domowe (PWA)

Lekka aplikacja webowa (PWA) do miesięcznych rozliczeń domowych między dwiema osobami — zaprojektowana pod iPhone (Safari) i hostowanie na GitHub Pages.

## Funkcje
- **Podział wg wypłat** (domyślnie proporcjonalny) z możliwością ręcznej zmiany przy każdej pozycji: wg wypłat, 50/50, 100% na jedną osobę lub własny %.
- **Rachunki stałe + zakupy bieżące** (może płacić Osoba 1, Osoba 2 lub oboje jednocześnie).
- **Intuicyjny bilans końcowy**: aplikacja od razu pokazuje, kto komu i ile przelewa (z przyciskiem kopiowania kwoty).
- **Historia miesięcy**: zapisywanie kolejnych miesięcy, kopiowanie stałych rachunków na nowy miesiąc, oznaczanie rachunków i miesiąca jako rozliczone.
- **Tryb offline + Kopia zapasowa**: Service Worker buforuje aplikację offline, a w Ustawieniach można wyeksportować/zaimportować plik JSON.

## Wrzucenie na GitHub Pages
1. Utwórz nowe repozytorium na GitHub (np. `rozliczenia-pwa`) i wrzuć do niego zawartość tego folderu (`index.html`, `styles.css`, `app.js`, `manifest.webmanifest`, `sw.js`, `icons/`).
2. Wejdź w **Settings → Pages** w repozytorium.
3. W sekcji **Build and deployment** wybierz `Deploy from a branch`, gałąź `main` i folder `/ (root)`, a następnie kliknij **Save**.
4. Po ok. minucie aplikacja będzie dostępna pod adresem `https://<twoj-login>.github.io/<nazwa-repo>/`.

## Instalacja na iPhone
1. Otwórz link z GitHub Pages w **Safari** na iPhone.
2. Kliknij ikonę **Udostępnij** (kwadrat ze strzałką w górę) na dolnym pasku.
3. Wybierz **Dodaj do ekranu początkowego** (*Add to Home Screen*).
4. Aplikacja pojawi się na pulpicie z ikoną domku z dolarem i będzie działać jak natywna apka (również offline).
