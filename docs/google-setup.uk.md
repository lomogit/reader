[English](google-setup.md) · **Українська**

# Вхід через Google: одноразове налаштування

Це робить лише автор застосунку, один раз. Користувачі нічого з цього не бачать:
вони обирають «Google Диск» і входять у свій обліковий запис.

> **Уже зроблено 5 грудня 2026:** проєкт `chytalka` в Google Cloud, статус
> «In production», клієнти «Читалка — сайт», «Читалка — Android (реліз)» і
> «Читалка — Android (debug)» (для debug-ключа комп’ютера, де збирався APK), змінна
> `GOOGLE_CLIENT_ID` на GitHub. Ця інструкція — на випадок, якщо доведеться повторити
> чи додати ще один комп’ютер для розробки.

Google мусить знати застосунок, інакше не пустить у ньому до Диска. Для цього в
Google Cloud створюється проєкт із двома «клієнтами»: для сайту і для Android-застосунку.
Це безкоштовно.

Застосунок просить лише доступ `drive.appdata`: окрему приховану папку на Диску
користувача. Решту файлів він не бачить. Google відносить цей доступ до
нечутливих, тож окрема перевірка застосунку від Google зазвичай не потрібна.

## 1. Проєкт

1. Відкрийте <https://console.cloud.google.com/> і створіть проєкт, наприклад «Читалка».
2. «APIs & Services» → «Library» → знайдіть **Google Drive API** → «Enable».

## 2. Опис застосунку (екран згоди)

Меню «Google Auth Platform» (у старішому вигляді консолі це «OAuth consent screen»).

1. **Branding**: назва «Читалка», ваша пошта для підтримки й для зв’язку.
   Для публікації Google вимагає ще:
   - Application home page: `https://lomogit.github.io/reader/`
   - Application privacy policy link: `https://lomogit.github.io/reader/privacy.html`
   - Authorized domains: `lomogit.github.io`

   Логотип не завантажуйте: з ним Google вимагатиме перевірку застосунку.
2. **Audience**: тип **External**.
   - Поки статус «Testing», увійти можуть лише облікові записи зі списку «Test users»,
     а вхід злітає щотижня. Для перевірки цього досить.
   - Щоб входити міг будь-хто, натисніть **Publish app** («In production»).
3. **Data Access** → «Add or remove scopes» → позначте
   `https://www.googleapis.com/auth/drive.appdata` → «Update» → «Save».

## 3. Клієнт для сайту

«Clients» (або «Credentials» → «Create credentials» → «OAuth client ID»):

1. Тип **Web application**.
2. «Authorized JavaScript origins»:
   - `https://lomogit.github.io`
   - `http://localhost:5183` (для розробки)
3. Скопіюйте **Client ID** (закінчується на `.apps.googleusercontent.com`).
4. На GitHub: репозиторій → Settings → Secrets and variables → Actions → вкладка
   **Variables** → «New repository variable»: назва `GOOGLE_CLIENT_ID`, значення
   цей Client ID. Наступна публікація сайту вже матиме вхід через Google.
5. Для розробки на комп’ютері: скопіюйте `.env.example` у `.env.local` і вставте
   той самий Client ID.

## 4. Клієнт для Android-застосунку

Тут жодного ключа в застосунок не вписується: Google впізнає його за назвою пакета
й відбитком ключа, яким підписано APK.

1. «Clients» → «Create client» → тип **Android**.
2. Package name: `io.github.lomogit.reader`
3. SHA-1 certificate fingerprint релізного ключа:

   ```
   2E:AA:D4:83:86:89:83:F3:65:14:65:61:B2:DD:86:79:74:55:58:FD
   ```

4. Щоб вхід працював і в debug-збірках з Android Studio, створіть ще одного
   Android-клієнта з тією самою назвою пакета й відбитком debug-ключа цього комп’ютера:

   ```powershell
   keytool -list -v -keystore "$env:USERPROFILE\.android\debug.keystore" -storepass android -alias androiddebugkey
   ```

   Потрібен рядок `SHA1:`.

Якщо застосунок пише «Google не впізнав цей застосунок», то назва пакета чи SHA-1
не збігаються з тими, що в Google Cloud. Нові записи там можуть почати діяти лише
за кілька хвилин.

## 5. Ключ підпису APK

Усі версії APK підписуються одним і тим самим ключем. Інакше Android не оновить
встановлений застосунок, а Google перестане його впізнавати.

- Локально ключ лежить у `android/release.jks`, паролі в `android/keystore.properties`.
  Обидва файли не потрапляють у git. **Збережіть їх копію в надійному місці:**
  загублений ключ не відновити, і тоді застосунок доведеться перевстановлювати
  з нуля під новим ключем.
- Для збірки на GitHub ключ лежить у секретах репозиторію (Settings → Secrets and
  variables → Actions → **Secrets**):

  | Секрет | Значення |
  | --- | --- |
  | `ANDROID_KEYSTORE_BASE64` | файл `release.jks`, закодований у base64 |
  | `ANDROID_STORE_PASSWORD` | `storePassword` з `keystore.properties` |
  | `ANDROID_KEY_ALIAS` | `keyAlias` з `keystore.properties` |
  | `ANDROID_KEY_PASSWORD` | `keyPassword` з `keystore.properties` |

  Після цього кожна нова версія в `package.json` дає реліз на GitHub з готовим APK.

## 6. Сервер входу для сайту

Сайт працює і без нього, але тоді щогодини просить знову увійти в Google: тихо
поновлювати доступ Google дозволяє лише серверу із секретним ключем клієнта, а
вебсторінка таємниць берегти не може. Сервер — це один невеликий файл
[server/worker.ts](../server/worker.ts), який працює на Cloudflare Workers;
безкоштовного тарифу досить. Книжки через нього не проходять, і він нічого не
зберігає. Android-застосунку він не потрібен.

1. Створіть безкоштовний акаунт: <https://dash.cloudflare.com/sign-up>.
2. Опублікуйте сервер. Перша команда відкриє браузер для входу в Cloudflare, друга
   може попросити вибрати назву для вашої адреси `workers.dev`.

   ```powershell
   cd server
   npx wrangler@4 login
   npx wrangler@4 deploy
   ```

   Наприкінці з’явиться адреса на кшталт `https://reader-google-auth.<назва>.workers.dev`.
3. Візьміть секретний ключ: <https://console.cloud.google.com/auth/clients> → клієнт
   «Читалка — сайт» → **Add secret** → скопіюйте. Повністю Google показує його лише раз.
4. Передайте його серверу: виконайте команду і вставте ключ, коли вона попросить.

   ```powershell
   npx wrangler@4 secret put GOOGLE_CLIENT_SECRET --name reader-google-auth
   ```

   Не записуйте ключ у репозиторій, у `.env.local` чи у змінні GitHub.
5. На GitHub: Settings → Secrets and variables → Actions → **Variables** → «New
   repository variable»: назва `GOOGLE_AUTH_SERVER`, значення — адреса з кроку 2.
6. Опублікуйте сайт ще раз: Actions → **Deploy** → «Run workflow».
7. На сайті ще раз увійдіть у Google. Далі доступ поновлюватиметься сам, доки ви його
   не відкличете або пів року не користуватиметеся синхронізацією.

Якщо вхід не вдається, а після повідомлення стоїть помилка англійською:

- `invalid_client` — ключ неправильний: повторіть кроки 3 і 4;
- `no-client-secret` — не виконано крок 4;
- `redirect_uri_mismatch` — додайте `https://lomogit.github.io` ще й до
  «Authorized redirect URIs» цього клієнта.

Сайти, яким сервер відповідає, перелічено в [server/wrangler.jsonc](../server/wrangler.jsonc);
після зміни там виконайте `npx wrangler@4 deploy` ще раз. Після заміни ключа всім
доведеться один раз увійти знову.
