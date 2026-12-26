# BandWagon for iPhone: Phase 2 Test Run

Sixteen bags. Open one bag at a time, finish its steps in order, then do the check before you open the next one.

This run uses the staging server and made-up data. Nothing here touches bandwagon.club. If a check does not match what you see, write it down for Bag 16 and keep going.

Menu names on Expo, Apple and Coolify move around. If a name here does not match what you see, pick the closest one.

## What You Need

- Your Windows PC
- Your iPhone, with Face ID and a passcode set up
- Bags 1 to 3 of the [Setup Guide](SETUP-GUIDE.md), and steps 1 to 4 of its Bag 4, so the Expo project ID is in the repo
- Access to Coolify
- An email address of your own for test sign-ins, and a second one for Bag 13
- The Phase 2 app code merged and running on staging

## Bag 1: Get Staging Ready

1. In Coolify, open BandWagon staging, then **Environment Variables**.
2. Set `APP_ATTEST_MODE` to `enforce`. Type it exactly, with no spaces and no capitals.
3. Set `APPLE_TEAM_ID` to your Apple Team ID, and `IOS_BUNDLE_ID` to `club.bandwagon.app`.
4. `REDIS_URL` is already set by the staging compose file. You do not need to add it.
5. Set `SANDBOX_ALLOWED_EMAILS` to your two test addresses, separated by a comma. Staging sends codes to nobody else.
6. Deploy staging. The database migrations, including `064` and `065`, run by themselves before the server starts.
7. In the deploy log, look for the migration step and confirm it finished with no error.
8. In a browser, open `https://staging.bandwagon.club/.well-known/apple-app-site-association`
9. Open `https://staging.bandwagon.club` and sign in with your first test address. Create the account if it does not exist.
10. Make sure that account belongs to two test communities. Create or join them on the staging website.
11. Sign in once with your second test address too, so it has an account. Do not make it the owner of anything.

**Check:** The address in step 8 shows one short line with your Team ID followed by `.club.bandwagon.app`, and your first account shows two communities.

## Bag 2: Check Package Versions on Your PC

This could not be run where the app was built, so it is run here.

1. Open **PowerShell** and go to the folder where you cloned BandWagon.
2. Type these, pressing Enter after each:

   ```powershell
   git pull
   cd apps\mobile
   npm ci
   npx expo install --check
   ```

3. If it asks to fix any versions, answer **No**. Copy the list into your notes.

**Check:** It says the dependencies are up to date. If it lists packages instead, mark this bag as failed and paste the list to Claude before building.

## Bag 3: Build and Install

This bag installs straight from Expo, not through TestFlight. A `preview` build is the one that talks to staging, and Apple's TestFlight does not take that kind of build. The **Mobile Build** workflow makes `production` builds, which talk to bandwagon.club, so do not use it for this run.

1. In PowerShell, in `apps\mobile`, register your iPhone:

   ```powershell
   eas device:create
   ```

2. Choose the website option. Open the link it gives you on your iPhone and install the profile it offers. The iPhone may ask you to finish in **Settings**.
3. Back in PowerShell, start the build:

   ```powershell
   eas build --platform ios --profile preview
   ```

4. Sign in to Apple when it asks, and let Expo create the certificate and profile. Pick your iPhone if it asks which devices to include.
5. Wait for the build to finish. About 15 to 30 minutes is normal. A newly registered iPhone on a new Apple membership can take a day or more before a build will include it.
6. On your iPhone, open the build's install link and tap **Install**.
7. If the iPhone asks for Developer Mode, open **Settings**, **Privacy & Security**, **Developer Mode**, turn it on and restart.

**Check:** BandWagon opens and shows **Sign In**. There is no sign of a crash or a blank screen.

## Bag 4: Sign In With a Code

1. In BandWagon, type your first test address under **Email or Mobile Number**.
2. Tap **Send Me a Code**.
3. Leave the app, close it from the app switcher, then read the code in your email.
4. Open BandWagon again. It should still be on **Check Your Messages**.
5. Type a wrong code first and tap **Sign In**.
6. Type the right code and tap **Sign In**.
7. Leave the passkey question on screen for Bag 5.

**Check:** The wrong code said "That Didn't Work. Check It and Try Again." The right one signed you in and asked about a passkey.

## Bag 5: Add a Passkey

Do this within 10 minutes of signing in.

1. Tap **Add a Passkey to This iPhone**.
2. Approve with Face ID and save the passkey where you keep them.
3. If the question is gone, open **Account**, **Passkeys**, then **Add a Passkey to This iPhone**.

**Check:** The app accepted the passkey without an error, and you are on **Home**.

## Bag 6: Sign Out, Then Sign In With the Passkey

1. Open **Account** and tap **Sign Out**.
2. On **Sign In**, tap **Sign In With a Passkey**.
3. Tap away from the passkey sheet once to close it. Nothing should happen.
4. Tap **Sign In With a Passkey** again and approve with Face ID.

**Check:** Closing the sheet showed no error, and Face ID signed you in to **Home** with no code.

## Bag 7: Switch Communities With VoiceOver On

1. Open the iPhone's **Settings**, **Accessibility**, **VoiceOver**, and turn it on. To tap with VoiceOver on, touch once to select, then double-tap.
2. In BandWagon, on **Home**, swipe right through the screen.
3. Select the community name at the top and double-tap.
4. Choose the other community.
5. Swipe through all five tabs and each row under **Account**.
6. Turn VoiceOver off.

**Check:** VoiceOver read the community name as a button, the sheet listed your other community, Home changed to it, and every button, tab and switch was spoken with a name that makes sense.

## Bag 8: Largest Text Size on Every Screen, Then Dark Mode

1. Open **Settings**, **Accessibility**, **Display & Text Size**, **Larger Text**. Turn on **Larger Accessibility Sizes** and drag the slider all the way right.
2. In BandWagon, look at **Home**, the community sheet, **Rides**, **Pass**, **Alerts** and **Account**.
3. Under **Account**, open **Your Phones**, **Passkeys**, **Privacy and Data**, **Delete My Account** and **About**. Do not delete anything.
4. Sign out, look at **Sign In**, ask for a code, look at **Check Your Messages**, then finish signing in.
5. On each screen, scroll to the bottom.
6. Set the text size back. Open **Settings**, **Display & Brightness**, and choose **Dark**.
7. Look at the same screens again, then set the iPhone back the way you like it.

**Check:** At the largest size every screen scrolled and nothing was cut off or on top of something else. In Dark Mode every word was easy to read.

## Bag 9: Airplane Mode

1. In BandWagon, open **Home**.
2. Turn on Airplane Mode, and make sure Wi-Fi is off.
3. Pull down on **Home**.
4. Close BandWagon from the app switcher and open it again.
5. Turn Airplane Mode off, wait a few seconds, then tap **Try Again**.

**Check:** You saw "You're Offline" with a **Try Again** button, never a blank screen. Try Again brought Home back without signing in again.

## Bag 10: Face ID Lock

1. Open **Account** and turn on **Face ID Lock**. Approve with Face ID.
2. Go to the Home Screen, wait more than one minute, then open BandWagon.
3. Fail Face ID once by looking away, then cancel. You should still see "BandWagon Is Locked".
4. Tap **Try Again** and unlock.
5. Swipe up and hold to open the app switcher. Look at the BandWagon card.
6. **With the share sheet open:** open **Account**, **Privacy and Data**, **Download My Data**. When the share sheet appears, go to the Home Screen. Look at the card in the app switcher. Wait more than one minute, then open BandWagon.
7. Unlock, and close the share sheet if it is still there.
8. **With a Remove alert open:** open **Account**, **Your Phones**, and tap **Remove**. Leave the alert up, go to the Home Screen, wait more than one minute, then open BandWagon.
9. Unlock. If the alert is still there, tap **Remove**.

**Check:** The lock came up each time and nothing from your account showed behind it or on the app switcher card. Failing Face ID kept it locked. The **Remove** left over from before the lock did nothing, and you are still signed in.

## Bag 11: Remove This Phone From the Website

1. On your PC, sign in to `https://staging.bandwagon.club` with your first test address.
2. Open **Settings**, **Security**, and find **Your Phones**.
3. Choose **Remove** beside your iPhone and confirm.
4. On your iPhone, open **Home** and pull down. If the lock is up, unlock first.

**Check:** The app signs out and shows **Sign In** once, with no flashing or looping.

## Bag 12: Download My Data

1. Sign in again.
2. Open **Account**, **Privacy and Data**, then **Download My Data**.
3. In the share sheet, choose **Save to Files**.
4. Open the file in the Files app and look it over.
5. Delete the file in Files, and empty **Recently Deleted**.

**Check:** The file opened and held your test account's information. The server allows 5 downloads an hour, so a "Too Many Tries" message after several is expected.

## Bag 13: Start and Cancel an Account Deletion

1. Sign out, then sign in with your **second** test address, using a code.
2. Open **Account**, **Privacy and Data**, then **Delete My Account**.
3. Type `DELETE MY ACCOUNT` and tap **Delete My Account**.
4. Read the date it shows.
5. Tap **Cancel Deletion**.
6. Sign out, then sign in with your first test address.

If you see **Sort These Out First** instead, that account still has something that blocks deletion, such as owning a community. That is correct. Use an account that owns nothing.

**Check:** A date appeared after step 3, and after **Cancel Deletion** the screen asked for the phrase again.

## Bag 14: Delete the App, Reinstall, Sign In Again

The iPhone can keep an app's saved sign-in even after the app is deleted, so sign out first. Deleting the app does destroy its security key, and this bag proves the app makes a new one.

1. Open **Account** and tap **Sign Out**.
2. Delete BandWagon from your iPhone.
3. Open the install link from Bag 3 again and install it.
4. Open BandWagon and sign in with a code.

**Check:** Sign-in worked the first time you tried, with no "This Copy of BandWagon Can't Be Checked" message. If **Face ID Lock** was on, it may still be on.

## Bag 15: Try to Get a Code Without an iPhone

This shows that only the real app can ask for a code.

1. On your PC, open PowerShell.
2. Paste all of this and press Enter:

   ```powershell
   $body = @{ identifier = "nobody@example.com" } | ConvertTo-Json
   try {
     Invoke-RestMethod -Method Post -Uri "https://staging.bandwagon.club/api/v1/auth/code/request" -ContentType "application/json" -Body $body
   } catch {
     "Status: $([int]$_.Exception.Response.StatusCode)"
     $_.ErrorDetails.Message
   }
   ```

**Check:** Refusal looks like this: `Status: 403`, then a line holding `"code":"not_allowed"` and "This copy of BandWagon can't be checked. Update the app and try again." A `challengeId` in the answer is a failure: tell Claude right away. `Status: 503` means staging is not in `enforce` mode, so go back to Bag 1.

## Bag 16: Record the Results

Fill this in as you go.

| Bag | Pass or Fail | Notes |
| --- | --- | --- |
| 1. Get Staging Ready | | |
| 2. Check Package Versions | | |
| 3. Build and Install | | |
| 4. Sign In With a Code | | |
| 5. Add a Passkey | | |
| 6. Sign In With the Passkey | | |
| 7. VoiceOver | | |
| 8. Largest Text and Dark Mode | | |
| 9. Airplane Mode | | |
| 10. Face ID Lock | | |
| 11. Remove This Phone | | |
| 12. Download My Data | | |
| 13. Account Deletion | | |
| 14. Reinstall | | |
| 15. No iPhone, No Code | | |

Then paste into the Claude chat:

1. The table.
2. The version and build number from **Account**, **About**, such as `1.0.0 (3)`.
3. Your iPhone model and iOS version.
4. For each failure: the bag, the step, what you saw and what you expected. A screenshot helps.

Leave codes, your Team ID, your downloaded data and real email addresses out of the chat and out of screenshots.

**Check:** Claude has the table and the build number.

## If Something Goes Sideways

- **No code arrives.** Check the address is in `SANDBOX_ALLOWED_EMAILS`, redeploy staging and check your junk folder.
- **The app says BandWagon sign-in is not available yet.** Staging is not in `enforce` mode. Do Bag 1 again.
- **The app says it can't be checked.** Look in the staging server log for the short reason, such as `unknown_key` or `bad_signature`, and send it to Claude.
- **The passkey will not save or sign in.** Do Bag 1 step 8 again, then delete and reinstall the app.
- **The build fails.** Copy the build link from expo.dev into the Claude chat.

Built by Harrison Ward Technology
