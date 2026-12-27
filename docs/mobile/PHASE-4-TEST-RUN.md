# BandWagon for iPhone: Phase 4 Test Run

Twenty-three bags. Open one bag at a time, finish its steps in order, then do the check before you open the next one. The last line of each bag says what it proves about alerts that could not be proven without a real iPhone, a real Apple push key and a new build.

This run uses the staging server and made-up data. Nothing here touches bandwagon.club. If a check does not match what you see, write it down for Bag 23 and keep going.

Menu names on Apple, Expo, Coolify and iOS move around. If a name here does not match what you see, pick the closest one.

This guide follows the server's own checklist, [Before Apple Push Is Turned On](../API-V1.md#before-apple-push-is-turned-on). [Alerts](../API-V1.md#alerts) says how the server decides what to send.

## What You Need

- Your Windows PC
- Your iPhone, with Face ID and a passcode set up. A second iPhone is helpful. Only Bag 18 cannot be done without it.
- Your Apple Developer sign-in, with the **Account Holder** or **Admin** role
- Bitwarden, for the new key file
- For the text in Bag 12 only: a verified mobile number that is already on the Family account. The website cannot add a mobile number to an account that already exists. If the account has none, mark Bag 12 **Not Tested**.
- All five bags of the [Setup Guide](SETUP-GUIDE.md)
- Your [Phase 3 Test Run](PHASE-3-TEST-RUN.md) setup: the two test addresses, the two test communities, **Sam Sample** and a driver who is set up
- Access to Coolify, and a platform administrator sign-in on staging
- The Phase 4 app and server code merged
- About two sittings, plus one next morning. Bag 22 is optional and takes a few days.

## Who Is Who

| Name in This Guide | Signs In With | Does |
| --- | --- | --- |
| **The Family** | Your first test address | Asks for rides and gets alerts. In both test communities. |
| **The Driver** | Your second test address | Offers and drives. A member of the first community only. |

- **The Family iPhone** is your own iPhone, signed in as the Family.
- **With a second iPhone,** sign the Driver in on it.
- **On your PC,** keep two browser windows open on `https://staging.bandwagon.club`: a normal one signed in as the Family, and an InPrivate one signed in as the Driver.
- **First community** and **second community** mean the same two as in Phase 3.

## Before You Start

Some bags also check that an email or a text takes over from an alert. Find out now which of those staging can do.

1. Sign in to staging as a platform administrator and open `https://staging.bandwagon.club/admin/health`.
2. Read **Email Delivery**. "Configuration present" means staging is set up to email. "Email provider is not configured" means it is not.
3. Read **Twilio Messaging**. A **failed** label means staging is not set up to text. **healthy** or **degraded** means it is.
4. Write both down.

If staging cannot email or text, that is a staging setup gap, not an app fault. Without texting, mark Bag 12 **Not Tested**. Without email, mark Bag 22 **Not Tested**, and in the other bags do the alert steps and write "email not tested".

## Cause an Alert From Your PC

Several bags need an alert on the Family iPhone. The PC can do all of it, so the iPhone can stay locked.

**Send an offer** (the Family gets **Ride Offer**):

1. Family window: open **Rides**. Under **Need a Ride?**, set **Organization** to the first community, **Rider** to **Sam Sample** and **Event** to **Other / No Event**. Choose **Request Ride**.
2. Driver window: open **Driver**. Under **Rides Needing Help**, choose **Offer Ride** on the new request. If two look the same, the new one is lower in the list.

**Accept it** (the Family and the Driver each get **Ride Matched**):

1. Family window: open **Rides** and choose **Accept** on the newest offer.

## Bag 1: Create the Apple Push Key

Apple's screen may word this differently.

1. On your PC, sign in at developer.apple.com/account.
2. Open **Certificates, Identifiers & Profiles**, then **Keys**, then the plus button.
3. Name the key `BandWagon Push`.
4. Tick **Apple Push Notifications service (APNs)**, then click **Configure** beside it.
5. For the key type, pick **Team Scoped**.
6. For the environment, if one choice covers both **Sandbox** and **Production**, pick it. If Apple makes you pick one, pick **Production**. TestFlight and App Store builds use Apple's Production service.
7. Save, continue and register the key.
8. Download the key file. It ends in `.p8`. **You can download it once only.**
9. In Bitwarden, make one item for it: attach the `.p8` file and write down the **Key ID**.

**Check:** Bitwarden holds the `.p8` file and its Key ID.

**What This Proves:** You have the key that lets BandWagon send alerts straight to Apple.

Never put the key file, the key, the Key ID or the Team ID in git, in an issue or in a chat. Do not screenshot the Apple key page or the Coolify variables. Bitwarden keeps the downloaded file as the safe copy, and Coolify is the only place the key is used.

## Bag 2: Turn Apple Push On in Staging

1. In Coolify, open BandWagon staging, then **Environment Variables**.
2. Set `APNS_MODE` to `on`, in small letters.
3. Add `APNS_KEY_ID`. Its value is the Key ID from Bag 1.
4. Open the `.p8` file in Notepad. Select all of it, including the first and last lines, and copy it.
5. Add `APNS_PRIVATE_KEY` and paste. Close Notepad without saving.
6. For both `APNS_KEY_ID` and `APNS_PRIVATE_KEY`, make them **run time only**: turn off the option that makes a variable available while the app is being built.
7. Set `APNS_PRIVATE_KEY` to be a **multiline** value. If there is no such option, or the line breaks are lost, put the key on one line with `\n` where each break was.
8. Check that `APPLE_TEAM_ID` and `IOS_BUNDLE_ID` are listed and not blank. Leave their values as they are.
9. The staging setup sets `NOTIFICATION_DELIVERY` to `queue` by itself. If you see it listed with another value, change it to `queue`.
10. On your PC, clear the clipboard: **Settings**, **System**, **Clipboard**, **Clear**. Delete the `.p8` file from **Downloads**, and empty the Recycle Bin. Bitwarden keeps the copy.
11. Deploy staging with the Phase 4 code. The database changes run by themselves.
12. Sign in to staging as a platform administrator and open `https://staging.bandwagon.club/admin/health`.
13. Find **Apple Push (iPhone Alerts)**.

**Check:** The deploy finished with no error. The Apple Push line is healthy and says **Settings are in place.**

**What This Proves:** Staging can read the key and will send to Apple. Platform Health names a wrong setting and never shows its value.

If the Apple Push line names a problem, or there is no such line, see **If Something Goes Sideways**. No line means `APNS_MODE` is not set.

## Bag 3: Build and Install the New App

Your old TestFlight build will not do. This phase added a native part (`expo-notifications`). This first build is run from your PC, because Apple has to add **Push Notifications** to the app, and that can need your Apple sign-in.

Do this once first, if you have not already: [Bag 4: First Build](SETUP-GUIDE.md#bag-4-first-build) in the Setup Guide. It gives the app its Expo project and its App Store Connect Apple ID.

1. Open **PowerShell** and go to the folder where you cloned BandWagon.
2. Type these, pressing Enter after each:

   ```powershell
   git pull
   cd apps\mobile
   npm ci
   npx expo install --check
   ```

3. If it asks to fix any versions, answer **No**. Copy the list into your notes and ask Claude before you go on.
4. Start the staging build:

   ```powershell
   eas build --platform ios --profile staging --auto-submit
   ```

5. Sign in with your Apple Developer account when it asks. If it asks whether to update the provisioning profile, answer yes.
6. If it asks whether to set up push notifications or a push key, answer **No**. BandWagon sends its own alerts, and its key stays in Coolify.
7. Wait for the build to finish. 15 to 30 minutes is normal.
8. In App Store Connect, open BandWagon, then **TestFlight**, and wait for the build to finish processing.
9. On your iPhone, open **TestFlight** and tap **Update** beside BandWagon. Write down the build number. Do the same on the second iPhone if you use one.

**Check:** The build number is higher than the one from your Phase 3 run. In the app, **Account**, **About** says "Server: staging.bandwagon.club".

**What This Proves:** The new native part and Apple's push permission build into an app that starts.

## Bag 4: Get the Test Accounts Ready

Alerts in a web browser also hold back emails, so turn them off for both test accounts.

1. Family window: open `https://staging.bandwagon.club/notifications`. If you see **Disable Push Notifications**, choose it.
2. Do the same in the Driver window, and in any other browser or Home Screen web app where you turned staging notifications on.
3. Family window: open **Settings**, then **Notifications**. Set **Organization** to the first community. Check that **Push Notifications** and **Email Fallback** are ticked.
4. Under **Household**, check that **Sam Sample** still has **Guardian Consent Active**, and that **Approve Every Ride Request** is not ticked.
5. Driver window: open **Driver** and check the Driver is still willing to drive in the first community.
6. On the Family iPhone, sign in as the Family and choose the first community. Open **Account** and turn on **Face ID Lock**.
7. If you use a second iPhone, sign it in as the Driver.

**Check:** Both test accounts have browser notifications off, and the Family iPhone has Face ID Lock on.

**What This Proves:** Nothing new about the code. It makes sure that a missing alert or email later means something.

## Bag 5: Turn Alerts On

1. On the Family iPhone, open the app. iOS should not have asked about notifications yet.
2. Tap **Alerts**. Read the screen. It says **Know When Your Driver Is on the Way**. Below **Turn On Alerts** are the switches for alerts, email and texts, then **Recent Alerts**.
3. Turn on VoiceOver (**Settings**, **Accessibility**, **VoiceOver**), swipe through this screen, then turn VoiceOver off. **Turn On Alerts** is there only until you use it, so do it now.
4. Tap **Turn On Alerts**, then **Allow** when iOS asks.
5. Watch the title. It may say **Checking Alerts on This iPhone** for a moment.
6. If you use a second iPhone, do steps 1, 2, 4 and 5 on it too.

**Check:** iOS asked only after **Turn On Alerts**. The title ends at **Alerts Are On for This iPhone**, the switch **Alerts on This iPhone** is on, and there is a **Send a Test Alert** button. In step 3 VoiceOver spoke the heading, the words under it, **Turn On Alerts** as a button, and each switch with its name and whether it is on.

**What This Proves:** A TestFlight build gets a token from Apple's Production service, and the server takes it.

If it says **This iPhone Is Not Getting Alerts Yet**, see **If Something Goes Sideways**.

## Bag 6: A Test Alert on a Locked Phone

You can send 3 test alerts an hour.

1. On the Family iPhone, open **Alerts**.
2. Tap **Send a Test Alert**, then press the side button at once to lock the phone.
3. Look at the Lock Screen. If the alert came as a banner before the phone locked, swipe up on the Lock Screen to find it.
4. Wait a little over a minute, so BandWagon locks too.
5. Tap the alert. Unlock the iPhone, then use Face ID for BandWagon.

**Check:** The alert said **BandWagon** and "This Is a Test Alert. Alerts Are Working on This iPhone." BandWagon asked for Face ID first, then opened **Alerts**.

**What This Proves:** Apple delivers our alert to this iPhone, and a tap waits for Face ID.

## Bag 7: Your Driver Is on the Way

1. Lock the Family iPhone and leave it on the table.
2. On your PC, **send an offer**, then **accept it**.
3. Look at the Family iPhone. **Ride Offer** and then **Ride Matched** should be there. Clear them.
4. As the Driver, on that ride, tap **On My Way**. Use the second iPhone (**Rides**, **Drive**, the ride), or the Driver window (**Rides**, **Confirmed Rides**).
5. Look at the Family iPhone. Do not unlock it yet.

You may also get a text. Critical ride news is texted to people who agreed to texts.

**Check:** The locked iPhone shows **Driver Update** and "Your driver is on the way." There is no name, address, event or time of the ride in it.

**What This Proves:** The alert that matters most reaches a locked phone from a real ride, and says nothing about anyone.

## Bag 8: Tap It

1. Wait a little over a minute. Tap the alert from Bag 7 and use Face ID.
2. Note which tab and community opened.
3. Now try it with the app closed. Swipe up and hold, then swipe BandWagon away. Lock the iPhone.
4. On your PC, **send an offer**.
5. Tap **Ride Offer** on the Lock Screen. Unlock, and use Face ID for BandWagon.

**Check:** Both taps asked for Face ID, then opened **Rides** in the first community. The second one worked although the app was closed.

**What This Proves:** A tap lands on the right screen from a locked app and from a cold start.

## Bag 9: Two Communities

1. On the Family iPhone, open **Home**, tap the community name and choose the second community.
2. Lock the iPhone.
3. On your PC, **send an offer**. It is in the first community.
4. Tap the alert and use Face ID if asked.

**Check:** The app switched to the first community and opened **Rides**.

**What This Proves:** An alert takes you to the community it is about.

## Bag 10: An Alert While the App Is Open

1. On your PC, do only step 1 of **send an offer**, so there is a request with no offer yet.
2. On the Family iPhone, open **Rides** in the first community and pull down. Leave the screen on.
3. On your PC, do step 2 of **send an offer**. Watch the iPhone without touching it.
4. Now open **Account** on the iPhone and, on your PC, **accept it**.

**Check:** After step 3 a banner showed, and the request gained an **Offer From** line with no pull. The app stayed where it was. After step 4 a banner showed and you were still on **Account**.

**What This Proves:** An alert you get while using the app refreshes your rides and never moves you.

## Bag 11: Switched Off on This iPhone

1. On the Family iPhone, open **Alerts** and turn off **Alerts on This iPhone**. The title should say **Alerts Are Off for This iPhone**.
2. On your PC, **send an offer**. Watch the iPhone and your first test address for two minutes.
3. Swipe BandWagon away, open it again and go to **Alerts**.
4. Turn **Alerts on This iPhone** back on.

An offer is emailed and never texted.

**Check:** No alert arrived while it was off. The email "A driver offered a ride" came. After step 3 the switch was still off. After step 4 the title said **Alerts Are On for This iPhone** again.

**What This Proves:** Turning alerts off here keeps your email coming, and the choice lasts.

## Bag 12: A Text When Alerts Are Off

The server's checklist asks for this. A text needs a verified mobile number on the Family account and your yes to texts. If staging cannot send texts, mark this bag **Not Tested** and carry on.

1. In the Family window, open `https://staging.bandwagon.club/notifications` and find **Text Messages**.
2. If it says "Add and verify a mobile number on your account to get ride texts.", stop here and mark this bag **Not Tested**. The website has no screen that adds a number to an account you already have. Tell Claude.
3. Tick the box beside the words about texts, then choose **Save Text Message Setting**. It should say "Text messages are on." If the box is already ticked, leave it.
4. In Coolify, check your mobile number is in `SANDBOX_ALLOWED_PHONES`. It must start with `+` and the country code, written like `+12145550100`. If you add or change it, deploy staging again.
5. Back in the Family window, open **Settings**, then **Notifications**. Set **Organization** to the first community. Check **SMS / RCS** is ticked, and untick **SMS Only For Critical Events**. It saves by itself.
6. On the Family iPhone, turn off **Alerts on This iPhone**.
7. On your PC, **send an offer**, then **accept it**. Watch your phone's messages for two minutes.
8. Tick **SMS Only For Critical Events** again, and turn **Alerts on This iPhone** back on.

**Check:** A text arrived that starts "BandWagon:" and says your ride is confirmed.

**What This Proves:** Someone who switches alerts off on their iPhone can still be texted.

## Bag 13: Turned Off in iOS Settings

1. On the Family iPhone, open **Settings**, **Notifications**, **BandWagon**, and turn off **Allow Notifications**.
2. **Open BandWagon** and go to **Alerts**. Do this before the next step, because opening the app is how the server finds out.
3. Read the screen.
4. On your PC, **send an offer**.
5. On the iPhone, tap **Open Settings**. Turn **Allow Notifications** back on.
6. Go back to BandWagon. It may ask for Face ID when you come back from Settings.

**Check:** The tab said **Alerts Are Turned Off in Settings** with an **Open Settings** button, and the email and text switches were still below it. No alert arrived, and the offer email did. After step 6 it said **Alerts Are On for This iPhone** without asking you again.

**What This Proves:** The app notices what you did in Settings and tells the server.

## Bag 14: Sign Out

1. On your PC, **send an offer**. Leave the alert in Notification Center. Do not tap it.
2. On the Family iPhone, open BandWagon, then **Account**, and tap **Sign Out**.
3. Swipe down from the top of the screen and look for BandWagon alerts.
4. On your PC, **send an offer** again. Wait two minutes.

**Check:** After step 3 no BandWagon alert was left. After step 4 no alert arrived, and the email did.

**What This Proves:** Signing out stops alerts for that account and takes the old ones off the iPhone.

## Bag 15: Sign Out With No Connection

1. On the Family iPhone, sign in as the Family. Open **Alerts** and check it says **Alerts Are On for This iPhone**.
2. Turn on Airplane Mode from Control Center, and make sure Wi-Fi goes off too.
3. Open **Account** and tap **Sign Out**. It can take a few seconds. Above **Sign In**, expect a notice titled **Signed Out on This iPhone**. Read it.
4. Turn Airplane Mode off. Wait a minute.
5. On your PC, **send an offer**. Wait two minutes.
6. In the Family window, open **Settings**, **Security**, and look at **Your Phones**. Write down what this iPhone says. Then choose **Remove** beside it and confirm.

The server never heard this sign-out, so it may not send the email either. It can count the iPhone as reachable for up to 3 days. Write down whether the email came. Step 6 puts it right.

The clean way out when it matters: sign in again on that iPhone with a connection, then sign out again.

**Check:** The app showed **Sign In** with the notice **Signed Out on This iPhone**, and no alert arrived on the iPhone.

**What This Proves:** The iPhone itself stops taking alerts, with no help from the network, and tells you what is left to do.

## Bag 16: A Second Person on the Same iPhone

1. On the Family iPhone, sign in as the Driver. Open **Alerts**.
2. On your PC, **send an offer**. Wait one minute.
3. Then **accept it** and watch the iPhone.
4. On the iPhone, sign out, then sign in as the Family again.

If the tab says **This iPhone Is Not Getting Alerts Yet**, swipe the app away, open it again, and write it down in the results.

**Check:** The tab said **Alerts Are On for This iPhone** without asking. No **Ride Offer** arrived, because that is the Family's. Exactly one **Ride Matched** arrived, the Driver's.

**What This Proves:** One iPhone only ever gets the alerts of the person signed in on it.

## Bag 17: Remove the Phone From the Website

1. Check the Family iPhone is signed in as the Family with alerts on, then press the side button to lock it.
2. In the Family window, open **Settings**, **Security**. Under **Your Phones**, choose **Remove** beside this iPhone and confirm. **Last used** tells two phones apart.
3. On your PC, **send an offer**. Wait two minutes.
4. Unlock the iPhone and open BandWagon. Use Face ID if it asks. If **Home** shows, pull down.

**Check:** No alert arrived, and the email did. The app showed **Sign In** as soon as it asked the server for anything.

**What This Proves:** A lost phone can be cut off from the website, alerts and all.

Sign in as the Family again before the next bag.

## Bag 18: Two iPhones Right After a Deploy

Skip this bag with only one iPhone, and write "one iPhone" in your notes.

1. On the second iPhone, sign out, then sign in as the Family. Open **Alerts** on both and check both say **Alerts Are On for This iPhone**.
2. In Coolify, deploy BandWagon staging again. Wait for it to finish.
3. Lock both iPhones.
4. Straight away, on your PC, **send an offer**.
5. Afterwards, sign the second iPhone out and back in as the Driver.

**Check:** Both iPhones showed **Ride Offer**.

**What This Proves:** The first alert after a restart reaches every phone a person has.

## Bag 19: The Next Morning

1. Before you stop for the day, check the Family iPhone is signed in with alerts on. Lock it.
2. Do not use staging overnight.
3. First thing the next morning, before you open the app, **send an offer** on your PC.

**Check:** **Ride Offer** arrived on the iPhone.

**What This Proves:** After hours of quiet the server's connection to Apple still works, or is replaced in time.

## Bag 20: Your Phones Says On or Off

1. On the Family iPhone, open **Account**, **Your Phones**. Read the line under this iPhone.
2. In the Family window, open **Settings**, **Security**, **Your Phones**. Read the same phone.
3. On the iPhone, turn off **Alerts on This iPhone** on the **Alerts** tab.
4. Open **Your Phones** in the app again, and reload the website page. Read both.
5. Turn the switch on again and read both once more.
6. With a second iPhone, read its line too.

**Check:** Every phone said **Alerts On** or **Alerts Off** in both places, and it matched that phone's switch each time. A signed-out phone, if listed, said **Alerts Off**.

**What This Proves:** You can see from anywhere which of your phones will buzz.

## Bag 21: VoiceOver, Large Text and Dark Mode

1. On the Family iPhone, turn on VoiceOver. Open **Alerts** and swipe through the whole screen.
2. Double-tap **Alerts on This iPhone** off, listen, then on again.
3. Double-tap **Send a Test Alert** and listen. If you have used your 3 for the hour, wait for the next hour. If you cannot wait, write "test alert not tested".
4. Turn VoiceOver off. Open **Settings**, **Accessibility**, **Display & Text Size**, **Larger Text**. Turn on **Larger Accessibility Sizes** and drag the slider all the way right.
5. Scroll through the whole **Alerts** tab, in Light and then in Dark (**Settings**, **Display & Brightness**).
6. Turn off **Allow Notifications** for BandWagon, and look at the tab once more with large text. Turn it back on, open the app, and set your text size and appearance back.

**Check:** Every control was spoken with its name and, for switches, whether it is on. If you sent a test, VoiceOver said "Sent. It Should Arrive in a Moment." by itself. At the largest size everything scrolled, nothing was cut off or on top of something else, and every word was easy to read in both.

**What This Proves:** The Alerts tab works for someone who cannot see it, or needs big text.

## Bag 22: Delete the App (Optional, Takes Days)

Do this only if you have a few days. It waits because the server counts an iPhone as reachable until its app has gone 3 days unused, and Apple goes on accepting alerts for a while after an app is deleted.

1. Use a test phone whose person has no other iPhone with alerts on. Check alerts are on, then note the day and time.
2. Without signing out, delete BandWagon from that phone.
3. Cause an alert for that person. For the Family, **send an offer**. No email should come.
4. Leave it alone for more than 3 days.
5. **Send an offer** again and check the email.
6. Install BandWagon again from TestFlight and sign in. In **Your Phones** on the website, remove any old entry for this phone.

**Check:** No email in step 3, and an email in step 5. If the email came in step 3, Apple had already told the server the app was gone. Write that down.

**What This Proves:** A deleted app only holds back your emails for a few days.

## Bag 23: Record the Results

Fill this in as you go.

| Bag | Pass, Fail or Not Tested | Notes |
| --- | --- | --- |
| 1. Create the Key | | |
| 2. Turn Apple Push On | | |
| 3. Build and Install | | |
| 4. Test Accounts | | |
| 5. Turn Alerts On | | |
| 6. Test Alert | | |
| 7. On the Way | | |
| 8. Tap It | | |
| 9. Two Communities | | |
| 10. App Open | | |
| 11. Switched Off | | |
| 12. Text When Off | | |
| 13. Off in Settings | | |
| 14. Sign Out | | |
| 15. Sign Out Offline | | Phones list and email: |
| 16. Second Person | | |
| 17. Removed Phone | | |
| 18. Two iPhones | | |
| 19. Next Morning | | |
| 20. Your Phones | | |
| 21. VoiceOver and Text | | |
| 22. Delete the App (Optional) | | |

Write down anything that did not match, even in a bag that passed. Then paste into the Claude chat:

1. The table.
2. The version and build number from **Account**, **About**.
3. Your iPhone model and iOS version.
4. For each failure: the bag, the step, what you saw and what you expected. A screenshot helps.

Leave the key, the key file, the Key ID, your Team ID, codes, real email addresses and phone numbers out of the chat and out of screenshots. Do not screenshot the Coolify variables or the Apple key page.

**Check:** Claude has the table and the build number.

**What This Proves:** Nothing new about the code. It ties every result to one build, one iPhone and one iOS version.

## How to Turn Apple Push Off Again

1. In Coolify, open BandWagon staging, then **Environment Variables**.
2. Set `APNS_MODE` to `off`, or remove it.
3. Deploy staging.

Nothing is sent to Apple after that, and texts and emails go as they did before. Nothing else changes.

## If Something Goes Sideways

**No Alert at All**

- Check Do Not Disturb and other Focus modes are off, and that **Settings**, **Notifications**, **BandWagon** allows alerts.
- On **Alerts**, check the title says **Alerts Are On for This iPhone** and **Push Alerts** is on for that community.
- Check the Apple Push line in Platform Health, as in Bag 2.
- Look at **Recent Alerts**. **Alert, Not Delivered** means Apple refused it or could not be reached. A key made for Sandbox only cannot reach a TestFlight build: make a new one as in Bag 1.

**This iPhone Is Not Getting Alerts Yet**

- Check the iPhone is online, then tap **Try Again**. You may also see "Alerts Could Not Be Turned On. Try Again."
- If it stays, swipe BandWagon away, open it and try once more. Then tell Claude.

**"This iPhone May Still Get Alerts. Try Again."**

- Alerts are off on the iPhone, but the server has not heard it. Check the iPhone is online, then tap **Try Again**.

**"Push alerts are not turned on for this community's server yet."**

- There is no test button with this. Apple push is off or a setting is wrong. Check Platform Health.

**A Test Alert Says Something Else**

- "Turn On Alerts on This iPhone First": turn on **Alerts on This iPhone**.
- "This iPhone Needs to Turn Alerts On Again": switch it off and on.
- "Apple Did Not Accept the Test Alert. Try Again in a Minute.": wait, then check the Key ID and key in Coolify.
- "You've sent a few test alerts already. Try again later.": wait for the next hour.

**An Alert Arrives but a Tap Opens Home**

- That is right for a safety alert, community news and any kind the app has no screen for.
- It is also right for a community you have left.
- If you took more than 5 minutes to unlock, the tap is dropped. Tap a newer alert.
- Otherwise write down the alert's words and tell Claude.

**Platform Health Shows a Problem**

It names the setting and never shows its value. Fix that one in Coolify and deploy again.

- `APNS_MODE` is not on: it must be `on`, in small letters.
- `APNS_KEY_ID`: 10 capital letters and numbers, copied from Apple.
- `APNS_PRIVATE_KEY`: the whole text of the `.p8` file, with its line breaks. See Bag 2 step 7.
- `APPLE_TEAM_ID` or `IOS_BUNDLE_ID`: see Bag 2 of the [Setup Guide](SETUP-GUIDE.md).
- `NOTIFICATION_DELIVERY` is not queue: set it to `queue`.

**No Email When a Bag Expects One**

- Check junk mail, and that your address is on `SANDBOX_ALLOWED_EMAILS`.
- Check no other iPhone or browser still has alerts on for that account.
- Read **Recent Alerts**. If there is no sent email there, staging may not be able to send email. Check **Email Delivery** in Platform Health and tell Claude.

**The Build Fails**

- If it names **Push Notifications** or the provisioning profile, run Bag 3 step 4 again and let Expo update the profile.
- Otherwise copy the build link from expo.dev into the Claude chat.

Built by Harrison Ward Technology
