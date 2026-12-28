# BandWagon for iPhone: Setup Guide

Five bags. Open one bag at a time, finish its steps in order, then do the check before you open the next one.

Menu names on Expo and Apple move around. If a name here does not match what you see, pick the closest one.

## What You Need

- Your Windows PC
- Your iPhone
- Your Apple Developer sign-in (the paid membership)
- Bitwarden, for saving two keys
- Admin access to the BandWagon repo on GitHub
- Access to Coolify

Bags 1, 2 and 3 can be done any time. Bags 4 and 5 come after the Phase 0 pull request is merged.

## Bag 1: Expo Account

Expo is the service that builds the iPhone app in the cloud, since there is no Mac here.

1. Go to expo.dev and create an account. Save the sign-in in Bitwarden.
2. Turn on two-factor sign-in for the account.
3. Create an organization named `harrisonwardtechnology`. If that name is taken, pick another and tell Claude the name.
4. In the organization, open **Access Tokens**.
5. Add a robot user named `github-actions`.
6. Create a token for that robot. Copy it. You will not see it again.
7. On GitHub, open the BandWagon repo, then **Settings**, **Secrets and Variables**, **Actions**.
8. Add a new repository secret. Name: `EXPO_TOKEN`. Value: the token you copied.

**Check:** The repo's Actions secrets list shows `EXPO_TOKEN`.

## Bag 2: Apple Keys

1. Go to developer.apple.com/account and sign in.
2. Open **Membership Details**. Copy the **Team ID**. It is 10 letters and numbers.
3. In Coolify, open BandWagon production. Add the variable `APPLE_TEAM_ID` with the Team ID as its value.
4. Add the variable `IOS_BUNDLE_ID` with the value `club.bandwagon.app`.
5. Do steps 3 and 4 again for BandWagon staging.
6. Go to appstoreconnect.apple.com. Open **Users and Access**, then **Integrations**, then **App Store Connect API**.
7. Create a team key named `Expo Submit` with the **App Manager** role.
8. Download the key file. It ends in `.p8`. Apple only lets you download it once. Keep it in Downloads, outside the BandWagon folder.
9. Save three things in one Bitwarden item: the `.p8` file, the **Key ID** and the **Issuer ID**.

**Check:** Coolify shows `APPLE_TEAM_ID` and `IOS_BUNDLE_ID` on production and staging, and Bitwarden holds the `.p8` file with its two IDs.

Never put the `.p8` file, the Team ID or the token in the repo, in an issue or in a chat.

## Bag 3: Tools on Your PC

1. Install **Node.js** from nodejs.org. Pick the **LTS** download, version 22 or newer. Keep every default.
2. Install **Git for Windows** from git-scm.com, if it is not already there.
3. Open **PowerShell**.
4. Type this, then press Enter:

   ```powershell
   npm install -g eas-cli
   ```

5. Type this, then press Enter. Sign in with the Expo account from Bag 1:

   ```powershell
   eas login
   ```

**Check:** Typing `eas whoami` in PowerShell prints your Expo user name.

## Bag 4: First Build

Do this bag after the Phase 0 pull request is merged.

1. In PowerShell, get the code and go to the app folder:

   ```powershell
   git clone https://github.com/HarrisonWardTechnology/BandWagon.git
   cd BandWagon\apps\mobile
   npm ci
   ```

2. Link the folder to your Expo organization:

   ```powershell
   eas init
   ```

3. It prints a **Project ID**. It may also say it could not save the ID to the config file. That is expected. Copy the ID and paste it into the Claude chat. The ID is not a secret.
4. Wait for Claude to say the ID is in the repo. Then type:

   ```powershell
   git pull
   ```

5. Start the build:

   ```powershell
   eas build --platform ios --auto-submit
   ```

6. When it asks, sign in with your Apple Developer account and enter the code Apple sends you.
7. When it asks about a certificate and a provisioning profile, let Expo create them.
8. When it asks for an App Store Connect API key, give it the `.p8` file, the Key ID and the Issuer ID from Bag 2.
9. Wait. The build runs on Expo's computers. About 15 to 30 minutes is normal. You can close PowerShell.
10. In App Store Connect, open BandWagon, then **App Information**. Copy the **Apple ID**. It is a number. Paste it into the Claude chat. It is not a secret.
11. Delete the `.p8` file from Downloads. Bitwarden keeps the only copy.
12. In Coolify, redeploy BandWagon production so the two variables from Bag 2 take effect.
13. In a browser, open https://bandwagon.club/.well-known/apple-app-site-association

**Check:** expo.dev shows the build as **Finished**, App Store Connect shows BandWagon with a build under **TestFlight**, and the address in step 13 shows one short line with your Team ID in it.

## Bag 5: TestFlight on Your iPhone

1. On your iPhone, install **TestFlight** from the App Store.
2. In App Store Connect, open BandWagon, then **TestFlight**. Add yourself to **Internal Testing**.
3. Open the invite email on your iPhone. Tap **View in TestFlight**.
4. Tap **Install**.
5. Open BandWagon.

**Check:** The app opens and shows "Hop on the BandWagon."

## After the First Build

Once Claude says the Apple ID from Bag 4 is in the repo, later builds do not need your PC. On GitHub, open **Actions**, pick **Mobile Build**, and tap **Run Workflow**.

## The Camera and a New Build

Ride Pass uses the camera, and only a build made from the Phase 5 code has it. An older TestFlight build has no scanner, so run **Mobile Build** again and update the app.

The first time a driver taps **Start Scanning**, iOS asks once: "BandWagon Uses the Camera to Scan a Rider's Pass at Pickup." Tap **Allow**. If you tapped **Don't Allow**, open **Settings**, **Privacy & Security**, **Camera** and turn on **BandWagon**. The app never asks for the microphone.

The [Phase 5 Test Run](PHASE-5-TEST-RUN.md) tries it on two iPhones.

## Things Only Harrison Can Do Later

- **The Apple Push Key.** Alerts need one more Apple key, made once by the Account Holder or an Admin. Do [Bag 1 of the Phase 4 Test Run](PHASE-4-TEST-RUN.md#bag-1-create-the-apple-push-key) to create it and save it in Bitwarden.
- **Its Settings in Coolify.** Do [Bag 2 of the Phase 4 Test Run](PHASE-4-TEST-RUN.md#bag-2-turn-apple-push-on-in-staging). Bitwarden holds the downloaded file as the safe copy, and Coolify is the only place the key is used. Besides Bitwarden, it goes nowhere else. Never put it in the repo, in an issue or in a chat.
- **The Apple Wallet Certificate.** **Add to Apple Wallet** needs its own certificate from Apple, made on your PC and renewed each year. Do [Bag 1 of the Phase 5 Test Run](PHASE-5-TEST-RUN.md#bag-1-turn-wallet-passes-on-in-staging). Its key goes in Bitwarden and Coolify and nowhere else. Everything but that button works without it.

## If Something Goes Sideways

- **PowerShell says running scripts is disabled.** Type `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, press Enter, answer `Y`, then try the step again.
- **A step asks something this guide does not cover.** Stop and paste the question into the Claude chat.
- **The build fails.** Copy the build link from expo.dev into the Claude chat.
- **You lost the `.p8` file.** Delete that key in App Store Connect and do Bag 2 steps 6 to 9 again.

Built by Harrison Ward Technology
