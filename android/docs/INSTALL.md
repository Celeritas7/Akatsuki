# Install Akatsuki Location, step by step

Do the steps in this order. Steps 1 and 2 need a computer. You do them once.

## 1. Make the signing key (computer, once)

Android accepts an update only if it is signed with the same key as the old version. **If you lose this key, you must uninstall the app and lose the fixes and log on the phone.** Keep a copy of the file and the password in your password manager.

On Windows:

1. Open PowerShell and install Java: `winget install EclipseAdoptium.Temurin.21.JDK`
2. Close PowerShell and open it again. This puts you in your user folder.
3. Run this. Choose a password of at least 6 characters when asked. The name questions can stay empty; answer `yes` at the end.

   ```
   keytool -genkeypair -keystore akatsuki.jks -storetype PKCS12 -alias akatsuki -keyalg RSA -keysize 4096 -validity 10000
   ```

4. Copy the key as text to the clipboard:

   ```
   [Convert]::ToBase64String([IO.File]::ReadAllBytes("$pwd\akatsuki.jks")) | Set-Clipboard
   ```

5. On GitHub, open the Akatsuki repository → **Settings → Secrets and variables → Actions → New repository secret**. Add two secrets:

   | Name | Value |
   |---|---|
   | `AKATSUKI_KEYSTORE_B64` | paste the clipboard |
   | `AKATSUKI_KEYSTORE_PASSWORD` | the password you chose |

Never put `akatsuki.jks` in the repository.

## 2. Make the token for this phone (computer)

There is no button for this yet. The database function already exists, and this calls it as you.

1. Open the Akatsuki Hub in Chrome or Edge on the computer and sign in.
2. Press **F12** and open the **Console** tab. If the browser asks, type `allow pasting`.
3. Paste this and press Enter:

   ```js
   (async () => { const c = AKATSUKI_CONFIG; const s = supabase.createClient(c.SUPABASE_URL, c.SUPABASE_ANON_KEY); const r = await s.rpc('akatsuki_ingest_token_new', { p_label: 'oneplus', p_scope: 'owntracks' }); console.log(r.error || r.data) })()
   ```

4. It shows 48 letters and digits. That is the token. It cannot be shown again. Get it to the phone privately, for example with your password manager.

Do not change `oneplus` or `owntracks`. The label makes the device name `ot:oneplus`, and the scope is the only one the server accepts for locations. OwnTracks keeps its own token and is not affected.

If you run the command again, the old token stops working and you must enter the new one. The device name stays the same.

## 3. Get the app on the phone

1. Merge the pull request. If you added the secrets after merging, open **Actions → Android app → Run workflow** on `main`.
2. Wait until the run is green (10 to 20 minutes).
3. On the phone, open the repository's **Releases** page in Chrome and tap `akatsuki-location.apk`.
4. Open the downloaded file. Android says that Chrome may not install apps. Tap **Settings**, switch on **Allow from this source**, and go back.
5. Tap **Install**. If Play Protect does not know the app, tap **More details → Install anyway**.
6. Afterwards, switch **Allow from this source** off again.

## 4. Set up the app

Open **Akatsuki Location**. The **Today** tab shows what is missing, with a button. **Settings** has the full health check.

1. **Enter token:** paste it and tap **Check and save**. It should say that the server accepted it. Then clear your clipboard.
2. **Open timings:** enter your own commute times and tap **Save**. The app starts with example times.
3. **Allow location:** choose **Precise**, then **While using the app**.
4. **Open permission page:** choose **Allow all the time**. Android asks for this separately on purpose. Without it, nothing is recorded in the background.
5. **Allow notifications.**
6. **Battery optimisation → Switch it off**, then **Allow**.
7. **Manage app if unused:** on the app page, switch it off.
8. Switch on **Recording** on the **Today** tab. A quiet notification appears and stays.
9. At home, open **Places** and tap **Save this place**. Do the same at the office and other places where you stay long. **This matters:** only away from your saved places does the app check every minute. Do not save shops.

## 5. OnePlus settings

The app cannot read these settings, so check them by hand. OnePlus changes the names between versions, so yours may differ a little.

1. **Settings → Apps → Akatsuki Location → Battery usage:** allow **background activity**, and **auto launch** if it is there.
2. Look for **Auto launch** under **Settings → Apps** as well, and allow this app.
3. Look in **Settings → Battery** for **Sleep standby optimisation** or **Advanced optimisation**, and switch it off.
4. Open the app, go to the recent apps screen, tap the menu on the app's card and choose **Lock**.
5. In the app, open **Settings** and tap **Check them → I have done this**.

OnePlus phones have been reported to change the battery setting back by themselves, above all after a system update. The app warns you if it sees that. Check these settings again after each system update. Source: https://dontkillmyapp.com/oneplus

Do not tap **Stop** in Android's list of active apps, and do not use **Force stop**. After a force stop, the app cannot run again until you open it.

## 6. Check that it works

1. In **Settings**, tap **Check and send now**. **Last sent** should change within a minute.
2. Restart the phone and **unlock it once**. The quiet notification should come back without opening the app.
3. Leave the phone for an hour. The bar on the **Today** tab should have no red stripes for that hour.
4. Walk to a shop and stay there for 10 minutes. **Today** should say **Out**, and then show a **Stop**.

## Updates

Download the newer APK from the Releases page and install it over the old one. Do not uninstall first. The fixes, log, timings and token stay.
