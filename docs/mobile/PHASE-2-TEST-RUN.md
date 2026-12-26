# BandWagon for iPhone: Phase 2 Test Run

Sixteen bags. Open one bag at a time, finish its steps in order, then do the check before you open the next one. The last line of each bag says what it proves about the app that could not be proven without a real iPhone.

This run uses the staging server and made-up data. Nothing here touches bandwagon.club. If a check does not match what you see, write it down for Bag 16 and keep going.

Menu names on Expo, Apple and Coolify move around. If a name here does not match what you see, pick the closest one.

## What You Need

- Your Windows PC
- Your iPhone, with Face ID and a passcode set up
- All five bags of the [Setup Guide](SETUP-GUIDE.md), so the Mobile Build workflow can build and TestFlight is on your iPhone
- Access to Coolify
- An email address of your own for test sign-ins, and a second one to be the driver in Bag 1 and for Bag 13
- Your own mobile number, for a texted code
- The Phase 2 app code merged and running on staging

## Bag 1: Get Staging Ready

1. In Coolify, open BandWagon staging, then **Environment Variables**.
2. Set `APP_ATTEST_MODE` to `enforce`. Type it exactly, with no spaces and no capitals.
3. Set `APPLE_TEAM_ID` to your Apple Team ID, and `IOS_BUNDLE_ID` to `club.bandwagon.app`.
4. `REDIS_URL` is already set by the staging compose file. You do not need to add it.
5. Set `SANDBOX_ALLOWED_EMAILS` to your two test addresses, separated by a comma, and `SANDBOX_ALLOWED_PHONES` to your own mobile number, written like `+12145550100`. Staging sends codes to nobody else.
6. Deploy staging. The database migrations, including `064` and `065`, run by themselves before the server starts.
7. In the deploy log, look for the migration step and confirm it finished with no error.
8. In a private browser window, open `https://staging.bandwagon.club/.well-known/apple-app-site-association`
9. Open `https://staging.bandwagon.club` and sign in with your first test address. Create the account if it does not exist, and add your mobile number to it.
10. Make sure that account belongs to two test communities and can manage both. Create or join them on the staging website.
11. Give the two communities different colors. In each one's admin pages, open **Branding** and set the button color: `#5b1a8a` (purple) for the first and `#8fd694` (green) for the second.
12. In the first community's admin pages, open **Events**. Under **Create Manual Event**, make one for tomorrow with a title, a location name and a start time, leave ride requests allowed, and choose **Create Event**.
13. Open **Rides**. Under **Need a Ride?**, pick the first community and tomorrow's event, then choose **Request Ride**. This one becomes your ride.
14. In another browser, sign in with your second test address, so it has an account. Join the first community with it. Do not make it the owner of anything.
15. Still as the second address, open **Driver**, choose **I Am Willing To Drive Here**, then choose **Offer Ride** beside the request.
16. Back as the first address, open **Rides** and choose **Accept** on the offer. It should move to **Confirmed Rides**.
17. As the first address, make one more ride request, with **Other / No Event**. Leave it open.

**Check:** The address in step 8 shows one short line with your Team ID followed by `.club.bandwagon.app`, with no sign-in page first. Your first account shows two communities, one event, one confirmed ride and one request still open.

**What This Proves:** The server half is ready: Apple can read the site association file, and Home has something to show.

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

**What This Proves:** The exact package versions in the app are the ones this Expo release expects.

## Bag 3: Build and Install

The `staging` build talks to the staging server and installs from TestFlight.

1. On GitHub, open the BandWagon repo, then **Actions**, then **Mobile Build**.
2. Tap **Run Workflow**. Leave the branch on `main`, set the profile to **staging**, and tap **Run Workflow** again.
3. Open the run and check it did not say **iPhone build skipped**.
4. On expo.dev, wait for the build to show **Finished**. About 15 to 30 minutes is normal.
5. In App Store Connect, open BandWagon, then **TestFlight**, and wait for the build to finish processing.
6. On your iPhone, open **TestFlight** and tap **Install** or **Update** beside BandWagon. Note the build number.

This staging build shares the app record with production builds, so offer only one of them to outside testers at a time, and never pick a staging build for an App Store release.

**Check:** BandWagon opens and shows **Sign In**. There is no sign of a crash or a blank screen.

**What This Proves:** The app's settings, entitlements and native packages build into a real app that starts and talks to staging.

## Bag 4: Sign In With a Code

1. In BandWagon, type your first test address under **Email or Mobile Number**.
2. Tap **Send Me a Code**.
3. Leave the app, close it from the app switcher, then read the code in your email.
4. Open BandWagon again. It should still be on **Check Your Messages**.
5. Type a wrong code first and tap **Sign In**.
6. Clear the field and tap in it. If the keyboard offers the emailed code above the keys, tap it. If not, type it, and note that it was not offered.
7. Tap **Sign In**.
8. Leave the passkey question on screen for Bag 5.

**Check:** The wrong code said "That Didn't Work. Check It and Try Again." The right one signed you in and asked about a passkey.

**What This Proves:** A real iPhone's App Attest key and signatures match what the server checks, and a pending code outlives closing the app.

## Bag 5: Add a Passkey

Do this within 10 minutes of signing in.

1. Tap **Add a Passkey to This iPhone**.
2. Approve with Face ID and save the passkey where you keep them.
3. If the question is gone, open **Account**, **Passkeys**, then **Add a Passkey to This iPhone**.

**Check:** The app accepted the passkey without an error. From the question after sign-in, it closed and left you on **Home**. From **Account**, you are still on **Passkeys** and it says **Passkey Added**.

**What This Proves:** iOS accepts staging as a site this app may make passkeys for, and the server accepts what the iPhone sends back.

## Bag 6: Sign Out, Then Sign In With the Passkey

1. Open **Account** and tap **Sign Out**.
2. On **Sign In**, tap **Sign In With a Passkey**.
3. Tap away from the passkey sheet once to close it. Nothing should happen.
4. Tap **Sign In With a Passkey** again and approve with Face ID.

**Check:** Closing the sheet showed no error, and Face ID signed you in to **Home** with no code.

**What This Proves:** The app tells a closed passkey sheet from a real error, and the passkey from Bag 5 works.

## Bag 7: Home, Two Communities and VoiceOver

1. Open **Home** with your first community showing. Find the three cards: **Next Event**, **Your Next Ride** and **Ride Requests**.
2. Read the dates. They should look the way your iPhone writes dates and times, and match the times you set in Bag 1.
3. Tap the community name at the top and choose the other community. Look at the color behind the name, then switch back.
4. Open the iPhone's **Settings**, **Accessibility**, **VoiceOver**, and turn it on. To tap with VoiceOver on, touch once to select, then double-tap.
5. In BandWagon, on **Home**, swipe right through the screen.
6. Select the community name at the top and double-tap.
7. Choose the other community.
8. Swipe through all five tabs and each row under **Account**.
9. Select **Sign Out** and double-tap.
10. Swipe through everything on **Sign In**.
11. Type your mobile number this time, and choose **Send Me a Code**.
12. Swipe through everything on **Check Your Messages**. Select the code field and double-tap. When the text arrives, the keyboard should offer the code above the keys. Choose it, then **Sign In**.
13. Swipe through the passkey question, then choose **Not Now**.
14. Turn VoiceOver off.

If no text arrives, staging may not be set up to send texts. Note it, use **Use a Different Address** and sign in with your email address.

**Check:** The three cards showed your event, your ride with its driver and at least one open request. The color changed with the community, and the name was easy to read on both. VoiceOver read the community name as a button, the sheet listed your other community, Home changed to it, and every button, field, tab and switch was spoken with a name that makes sense. The texted code was offered by the keyboard and signed you in.

**What This Proves:** The dashboard's fields are the ones Home reads, dates follow the phone, the names VoiceOver speaks work on a real screen, and a texted code fills in by itself.

## Bag 8: Largest Text Size on Every Screen, Then Dark Mode

1. Open **Settings**, **Accessibility**, **Display & Text Size**, **Larger Text**. Turn on **Larger Accessibility Sizes** and drag the slider all the way right.
2. In BandWagon, look at **Home**, the community sheet, **Rides**, **Pass**, **Alerts** and **Account**.
3. Under **Account**, open **Your Phones**, **Passkeys**, **Privacy and Data**, **Delete My Account** and **About**. Do not delete anything.
4. Sign out, look at **Sign In**, ask for a code, look at **Check Your Messages**, then finish signing in.
5. On each screen, scroll to the bottom.
6. Set the text size back. Open **Settings**, **Display & Brightness**, and choose **Dark**.
7. Look at the same screens again, then set the iPhone back the way you like it.

**Check:** At the largest size every screen scrolled and nothing was cut off or on top of something else. In Dark Mode every word was easy to read.

**What This Proves:** Text that grows and screens that scroll behave on a real iPhone the way the tests assume.

## Bag 9: Airplane Mode

1. In BandWagon, open **Home**.
2. Turn on Airplane Mode, and make sure Wi-Fi is off.
3. Pull down on **Home**.
4. Close BandWagon from the app switcher and open it again.
5. Turn Airplane Mode off, wait a few seconds, then tap **Try Again**.

**Check:** You saw "You're Offline" with a **Try Again** button, never a blank screen. Try Again brought Home back without signing in again.

**What This Proves:** Having no network keeps the saved sign-in, and the app recovers without a restart.

## Bag 10: Face ID Lock

"Wait" in this bag means go to the Home Screen, wait more than one minute, then open BandWagon.

**The Basics**

1. Open **Account** and turn on **Face ID Lock**. Approve with Face ID.
2. Wait.
3. Fail Face ID once by looking away, then cancel. You should still see "BandWagon Is Locked".
4. Tap **Try Again** and unlock.
5. Swipe up and hold to open the app switcher. The BandWagon card should show only the name BandWagon.
6. Close BandWagon from the app switcher and open it again. Face ID should ask by itself, and nothing from your account should show first.

**With Something Open**

7. On **Home**, tap the community name so the sheet is open. Wait. The lock should cover the sheet. Unlock.
8. Open **Account**, **Privacy and Data**, **Delete My Account**, and tap in the phrase field so the keyboard is up. Type nothing. Wait. The lock should cover the screen, with no keyboard over it. Unlock.
9. Open **Account**, **Your Phones**, and tap **Remove**. Leave the alert up. Wait. Unlock. If the alert is still there, tap **Remove**.

**With One of the iPhone's Own Sheets Open**

The app does not draw its cover while its own share sheet, passkey sheet or Face ID prompt is up, because the cover would hide them. Write down what you see in these three steps. It decides whether more work is needed.

10. Open **Account**, **Privacy and Data**, **Download My Data**. When the share sheet appears, swipe up and hold to open the app switcher, and look at the BandWagon card. Seeing the **Privacy and Data** screen and the share sheet is expected. Seeing what is in your data, or any other account screen, is a fail.
11. Go to the Home Screen and wait more than one minute. Open the app switcher, look at the card again, then open BandWagon. Unlock, and close the share sheet if it is still there.
12. Open **Account**, **Passkeys**, and tap **Add a Passkey to This iPhone**. With the sheet up, look at the card in the app switcher, then close the sheet. If it says to sign in again, sign out, tap **Sign In With a Passkey** and do the same with that sheet, then sign in. Then wait, and look at the card once more while the Face ID prompt is up. Seeing the screen behind the sheet is expected here too, but behind the Face ID prompt there should be only the lock.

**With VoiceOver**

13. Turn VoiceOver on. Wait. Cancel Face ID, then swipe through the whole screen. Only "BandWagon Is Locked", **Try Again** and **Sign Out** should be spoken.
14. Turn VoiceOver off and unlock.

**Turning It Off**

15. Open **Account** and tap **Face ID Lock**. Cancel Face ID. The switch should stay on and the app should say so. Leave the lock on.

**Check:** The lock came up each time, over the sheet, the keyboard and the alert, and nothing from your account showed behind it or was spoken. Outside steps 10 to 12, the app switcher card showed only the name. Failing Face ID kept it locked. The **Remove** left over from before the lock did nothing, and you are still signed in.

**What This Proves:** The lock and the cover really sit above sheets, alerts and the keyboard, iOS tells the app when it leaves and comes back in the order the code expects, and VoiceOver cannot reach under the lock.

## Bag 11: Remove This Phone From the Website

1. On your PC, sign in to `https://staging.bandwagon.club` with your first test address.
2. Open **Settings**, **Security**, and find **Your Phones**.
3. Choose **Remove** beside your iPhone and confirm.
4. On your iPhone, open BandWagon from the Home Screen. If the lock is up, unlock. Wait a few seconds and touch nothing.
5. If you are still signed in, pull down on **Home**, and note that you had to.

**Check:** The app signs out by itself and shows **Sign In** once, with no flashing or looping.

**What This Proves:** Home asks the server again when the app comes back, and a refused sign-in ends the session once.

## Bag 12: Download My Data

1. Sign in again.
2. Open **Account**, **Privacy and Data**, then **Download My Data**.
3. In the share sheet, choose **Save to Files**.
4. Open the file in the Files app and look it over.
5. Delete the file in Files, and empty **Recently Deleted**.

**Check:** The file opened and held your test account's information. The server allows 5 downloads an hour, so a "Too Many Tries" message after several is expected.

**What This Proves:** Writing the file, sharing it and saving it work on a real iPhone.

## Bag 13: Start and Cancel an Account Deletion

1. On the staging website, sign in with your first test address, open **Rides** and choose **Cancel Ride** on the ride from Bag 1. Otherwise it blocks the deletion.
2. On your iPhone, sign out, then sign in with your **second** test address, using a code.
3. Open **Account**, **Privacy and Data**, then **Delete My Account**.
4. Type `DELETE MY ACCOUNT` and tap **Delete My Account**.
5. Read the date it shows.
6. Tap **Cancel Deletion**.
7. Sign out, then sign in with your first test address.

If you see **Sort These Out First** instead, that account still has something that blocks deletion, such as owning a community. That is correct. Use an account that owns nothing.

**Check:** A date appeared after step 4, and after **Cancel Deletion** the screen asked for the phrase again.

**What This Proves:** Scheduling and cancelling a deletion work from the app against the real server.

## Bag 14: Delete the App, Reinstall, Sign In Again

The iPhone keeps an app's saved sign-in after the app is deleted. BandWagon clears it the first time it opens after an install, and this bag proves it.

1. Open **Account** and check you are signed in. Make sure **Face ID Lock** is on. If it is already on from Bag 10, leave it alone, because tapping it would start turning it off. Do not sign out.
2. Delete BandWagon from your iPhone.
3. Open **TestFlight** and install BandWagon again.
4. Open BandWagon. Look at what it shows.
5. Sign in with a code, then open **Account**.
6. Under **Your Phones**, you may see the old install still listed. Tap **Remove** beside the one that does not say **This iPhone**.

**Check:** Step 4 showed **Sign In**, with no Face ID question and no lock. Sign-in worked the first time, with no "This Copy of BandWagon Can't Be Checked" message, and **Face ID Lock** was off.

**What This Proves:** The iPhone keeps the Keychain but not the app's own files when an app is deleted, which is how BandWagon spots a new install.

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

**What This Proves:** The server refuses anything that is not signed by the real app.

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
| 7. Home, Communities and VoiceOver | | |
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
2. The version and build number from **Account**, **About**, such as `1.0.0 (3)`. A staging build also says "Server: staging.bandwagon.club" there.
3. Your iPhone model and iOS version.
4. For each failure: the bag, the step, what you saw and what you expected. A screenshot helps.
5. What you saw on the app switcher card in Bag 10, steps 10 to 12, pass or fail.

Leave codes, your Team ID, your downloaded data and real email addresses out of the chat and out of screenshots.

**Check:** Claude has the table and the build number.

**What This Proves:** Nothing new about the code. It ties every result to one build, one iPhone and one iOS version.

## If Something Goes Sideways

- **No code arrives.** Check the address is in `SANDBOX_ALLOWED_EMAILS`, or the number in `SANDBOX_ALLOWED_PHONES` with its `+1`, redeploy staging and check your junk folder.
- **The app says BandWagon sign-in is not available yet.** Staging is not in `enforce` mode. Do Bag 1 again.
- **The app says it can't be checked.** Look in the staging server log for the short reason, such as `unknown_key` or `bad_signature`, and send it to Claude.
- **The passkey will not save or sign in.** Apple's servers fetch staging's site association file, so it has to open from the public internet with no login. Open the address in Bag 1 step 8 on your iPhone with Wi-Fi off, in a private tab. If a login page, a block page or an error shows, take that address out from behind the login. Then delete and reinstall the app.
- **The build fails.** Copy the build link from expo.dev into the Claude chat.

Built by Harrison Ward Technology
