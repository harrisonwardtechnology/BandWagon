# BandWagon for iPhone: Phase 5 Test Run

Thirty-one bags. Open one bag at a time, finish its steps in order, then do the check before you open the next one. The last line of each bag says what it proves about Ride Pass that could not be proven without two real iPhones, a real camera, a real Wallet certificate and a new build.

This run uses the staging server and made-up data. Nothing here touches bandwagon.club. If a check does not match what you see, write it down for Bag 31 and keep going.

Menu names on Apple, Expo, Coolify, Windows and iOS move around. If a name here does not match what you see, pick the closest one.

[Ride Passes](../RIDE-PASSES.md) has the rules a pass follows. [Ride Passes](../API-V1.md#ride-passes) and [Pickup Check](../API-V1.md#pickup-check) in the API guide say what the server answers.

## What You Need

- Your Windows PC and a printer
- Two iPhones, each with Face ID and a passcode set up
- Your Apple Developer sign-in, with the **Account Holder** or **Admin** role, and Bitwarden. Both are for Bag 1.
- All five bags of the [Setup Guide](SETUP-GUIDE.md)
- Your [Phase 3 Test Run](PHASE-3-TEST-RUN.md) setup: the two test addresses, the first test community, the four students and a driver who is set up
- Access to Coolify, and a platform administrator sign-in on staging
- The Phase 5 app and server code merged
- About three sittings. Bag 15 starts in one and ends the next day.

No Wallet certificate yet? Do every bag but 1, 25 and 26, and mark those **Not Tested**. Still deploy staging with the Phase 5 code first.

## Who Is Who

| Name in This Guide | Signs In With | Does |
| --- | --- | --- |
| **The Family** | Your first test address | Asks for rides and shows passes for the students |
| **The Driver** | Your second test address | Offers, drives and scans |

- **The Family iPhone** is signed in as the Family. **The Driver iPhone** is signed in as the Driver.
- **On your PC,** keep two browser windows open on `https://staging.bandwagon.club`: a normal one signed in as the Family, and an InPrivate one signed in as the Driver.
- **First community** means the same one as in Phase 3. Keep both iPhones in it.

A pass is a secret until it is used. Everything here is made up, but keep passes and badges out of chats and screenshots anyway.

## Make a Quick Ride

When a bag says **make a quick ride for** someone:

1. Family iPhone: open **Rides**, then tap **Ask for a Ride**.
2. Under **Who Is It For?**, choose the student the bag names. Under **Event**, choose **Another Trip**. Leave the time and the addresses out, unless the bag gives a time.
3. Tap **Ask for a Ride**.
4. Driver iPhone: open **Rides**, then **Drive**, and pull down. Tap **Offer a Ride** on that request (the new one is the lowest one called **Ride** that says **Another Trip**), then **Offer a Ride** again at the bottom of the form.
5. Family iPhone: pull down on **Rides**. Under **Ride Requests**, tap the card that has the student's name, then tap **Accept**.

**If Rides or Pass opens on an old screen,** such as a finished ride, a pass or a finished check, tap the back button at the top left until you see the tab's own list. Do this first, every time a bag says to open **Rides** or **Pass**.

**Find a ride** means picking the right card. The cards on **Rides** all say **Ride** and do not name the rider, so check the name before you tap anything else:

1. Driver iPhone: open **Rides**, tap **Drive** and pull down. Look under **You're Driving**. Family iPhone: open **Rides**, tap **My Rides** and pull down. Look under the **Rides** heading, below **Ride Requests**.
2. Rides with no pickup time are at the top, with the newest one first. Rides with a pickup time come after them, the soonest first, and show the time. So a quick ride you just made with no time is the top card.
3. Tap the card and read the line that starts **Riding:**.
4. If it is not the student the bag names, tap the back button and try the next card. Do not tap any other button on the wrong ride.

**Open the pass** means: Family iPhone, **Pass**, then under **Ride Passes** tap the card that says **Riding:** and that student's name. These cards do show the name.

**Tap On My Way** for a student means: on the Driver iPhone, find that student's ride, check **Riding:**, then tap **On My Way**. **I Have Arrived** is on the same screen.

**Scan** means: Driver iPhone, **Pass**, **Scan Riders**, **Start Scanning**, then point the camera at the pass.

**Finish** a student's ride means: on the Driver iPhone, find that student's ride and check **Riding:**. Tap **Complete Ride** if it is there. If not, tap **Cancel Ride**, then **Cancel Ride** in the question. Do this whenever a bag says so, so old rides do not pile up.

**The rides you leave alone.** From Bag 3 until Bags 15, 16 and 25 are all done, Jordan Sample's spare ride stays open. The last of those three you do tells you to finish it. A bag you mark **Not Tested** counts as done. From Bag 15 step 2 until the next day, Casey Sample's ride stays open too. Never finish or tap **On My Way** on a ride whose **Riding:** line says Jordan Sample or Casey Sample, unless the bag names that student. If you do it by mistake to Jordan's, make a new quick ride for Jordan Sample.

**On the website,** each row under **Confirmed Rides** starts with **Ride** and says who drives, how far along it is and the pickup time if it has one. It does not name the rider. The bag says which row to pick. After you choose **Show Ride Pass**, check the name in large letters on the pass page. If it is the wrong one, go back and pick another row.

## Bag 1: Turn Wallet Passes On in Staging

This bag has no key steps of its own. They are in one place, so they cannot drift apart.

1. On your PC, open [Before Wallet Passes Are Turned On](../API-V1.md#before-wallet-passes-are-turned-on).
2. Do its steps in order, from **Register a Pass Type ID** through **Put the key away**. They make the certificate on your PC with the `openssl` that comes with Git for Windows, put the settings in Coolify staging and deploy. Deploy the Phase 5 code. Stop before **Try it on a real iPhone**. Bag 25 does that step.
3. Come back here and go down this list. There are six Wallet settings, and the last one is optional. All of this must be true:
   - `WALLET_MODE` is `on`, in small letters.
   - `WALLET_PASS_TYPE_ID` is set.
   - `WALLET_PASS_CERT`, `WALLET_PASS_KEY` and `WALLET_WWDR_CERT` are set as **multiline** values.
   - `WALLET_PASS_KEY` is **run time only**.
   - `WALLET_SIGNATURE_DIGEST` is left out. Set it to `sha1` only if an iPhone refuses to open a pass that Platform Health says is ready.
   - `APPLE_TEAM_ID` was already there. Leave it as it is.
   - `REDIS_URL` is set. Staging normally has it already. If it is not set, the **Wallet Passes** line says so.
   - Bitwarden holds the key and the certificate, and the working folder on your PC is deleted.
4. Sign in to staging as a platform administrator and open `https://staging.bandwagon.club/admin/health`. Find **Wallet Passes**.

**Check:** The deploy finished with no error. The Wallet Passes line is healthy and says **Settings are in place.**

**What This Proves:** Staging can read the certificate and the key, and they belong together. Platform Health names a wrong setting and never shows its value.

Never put the key, a certificate or your Team ID in git, in an issue, in a chat or in a screenshot. Do not screenshot the Coolify variables or Apple's certificate pages.

## Bag 2: Build and Install the New App

Your old TestFlight build will not do. This phase added a native part, the camera (`expo-camera`), and only a new build has it.

1. Open **PowerShell** and go to the folder where you cloned BandWagon.
2. Type these, pressing Enter after each:

   ```powershell
   git pull
   cd apps\mobile
   npm ci
   npx expo install --check
   ```

3. If it asks to fix any versions, answer **No**. Copy the list into your notes and ask Claude before you go on.
4. On GitHub, open the BandWagon repo, then **Actions**, then **Mobile Build**.
5. Click **Run Workflow**. Leave the branch on `main`, set the profile to **staging**, and click **Run Workflow** again.
6. Open the run and check it did not say **iPhone build skipped**. Then, on expo.dev, wait for the build to show **Finished**.
7. In App Store Connect, open BandWagon, then **TestFlight**, and wait for the build to finish processing. Check your email for a message from Apple about this build. The app never uses the microphone, so if Apple asks about one, paste its words into the Claude chat.
8. On the Driver iPhone, **delete BandWagon** first. Then open **TestFlight** and tap **Install**. Bag 4 needs a fresh copy.
9. On the Family iPhone, open **TestFlight** and tap **Update**. Write down the build number.

**Check:** The build number is higher than the one from your Phase 4 run. In the app, **Account**, **About** says "Server: staging.bandwagon.club".

**What This Proves:** The camera builds into an app that Apple takes and that starts.

## Bag 3: Get the Test Accounts Ready

1. Sign in on both iPhones, and choose the first community on each. On the Driver iPhone, do not open **Scan Riders** yet.
2. On both, open **Account** and check **Face ID Lock** is off. Bag 28 turns it on.
3. On both, open **Settings**, **Display & Brightness**, **Auto-Lock** and choose **Never**. Write down what it was. Then no screen goes to sleep in the middle of a bag.
4. Family window: open **Household**. Check that **Sam Sample**, **Riley Sample**, **Casey Sample** and **Jordan Sample** each say **Guardian Consent Active**, and that **Approve Every Ride Request** is not ticked for any of them.
5. Check that **Require Verified Pickup** is ticked for **Riley Sample** and for nobody else.
6. Finish any old ride for these four students. On the Driver iPhone, that is every ride under **You're Driving**. Leave none there.
7. Make a quick ride for **Jordan Sample**. This is the **spare ride**. Do not touch it again until Bags 15, 16 and 25 are all done: no **On My Way**, no **Cancel Ride**. If Bag 25 will be **Not Tested**, the spare ride is needed only until Bags 15 and 16 are done. **Scan Riders** shows only while the Driver has a ride to check riders in for, and some bags test a ride that is not one of them.
8. Driver iPhone: open **Pass**.

**Check:** **Your Riders** shows Jordan Sample, "Not Checked In Yet", and "Tap On My Way on the Rides tab before you check anyone in." There is no **Check Off** button yet.

**What This Proves:** The driver's list comes from the real server, and nobody can be checked in before the driver leaves.

## Bag 4: The First Start Scanning

1. Driver iPhone: think back. iOS should not have asked about the camera at any time since you installed the app.
2. On **Pass**, tap **Scan Riders**. Read the screen. iOS should still not ask.
3. Tap **Start Scanning**. Read the question iOS asks, then tap **Allow**.
4. Look at the picture from the camera. Then tap the back button.
5. Tap **Scan Riders**, then **Start Scanning** again. Go back.

**Check:** iOS asked once, only after the first **Start Scanning**, with the words "BandWagon Uses the Camera to Scan a Rider's Pass at Pickup." It never asked about a microphone. In step 5 the camera came on with no question. The green camera dot at the top of the iPhone went out each time you went back.

**What This Proves:** One button asks for the camera, once, and the camera is on only while you scan.

## Bag 5: Show a Pass

1. Make a quick ride for **Sam Sample**.
2. Open Sam's pass on the Family iPhone.
3. Leave that screen open. On the Driver iPhone, tap **On My Way** for Sam. Check **Riding: Sam Sample** first. Jordan's ride looks the same in the list.
4. Watch the Family iPhone for ten seconds without touching it.

**Check:** The pass showed Sam Sample and a square code on white. Before step 3 it said "This pass will work once your driver is on the way." After step 3 it changed by itself to "Let your driver scan this. Get in after this screen says You're Checked In."

**What This Proves:** A pass opens on a real iPhone and follows the ride with no pull.

## Bag 6: Scan It

Use Sam's ride from Bag 5, with the pass still open on the Family iPhone.

1. Driver iPhone: scan the pass. Hold the phones about a hand's width apart.
2. Look at both screens.
3. Driver: tap the back button, and read **Your Riders**.
4. Finish Sam's ride.

You may also get an alert that a rider was checked in. It names nobody.

**Check:** The Driver's screen turned green and said "Checked In", Sam Sample and "Everyone Is In. Have a Safe Drive." Within a few seconds the Family's screen turned green too and said "You're Checked In", and the code was gone. **Your Riders** said "Checked In" beside Sam Sample.

**What This Proves:** A real camera reads the pass, and both phones hear it from the server.

## Bag 7: Two Riders Waiting

1. Make a quick ride for **Sam Sample**, then one for **Casey Sample**. They are two rides, and one driver has both.
2. Tap **On My Way** for Casey, then for Sam. Casey's is the top card and Sam's is under it. Jordan's is below both.
3. Open Sam's pass and scan it.
4. Leave the Driver iPhone on the green screen. On the Family iPhone, go back and open Casey's pass.
5. Hold the Driver iPhone's camera at Casey's pass for five seconds without tapping anything.
6. Tap **Scan Next Rider**, and scan Casey's pass.
7. Finish Sam's ride, then Casey's.

**Check:** In step 5 nothing happened: the green screen still said Sam Sample. After step 6 it said Casey Sample.

**What This Proves:** One scan checks in one rider, and the camera waits for you before the next one.

## Bag 8: An Interruption With No Signal

1. Make a quick ride for **Sam Sample**. Tap **On My Way** for Sam and open Sam's pass.
2. Family iPhone: with the pass showing, open Control Center and turn on Airplane Mode. Make sure Wi-Fi goes off too. Close Control Center.
3. Read the screen. If it does not say you are offline yet, wait up to a minute.
4. Pull down Control Center again and let go. Look at the pass.
5. Go to the Home Screen, count to ten and open BandWagon again. Look at the pass.
6. Leave the Family iPhone like this and go straight to Bag 9.

**Check:** After steps 2, 4 and 5 the same pass was on the screen, with its code. It said "You're Offline", "Your driver can still scan this pass." and "This screen won't turn to You're Checked In until you're back online."

**What This Proves:** A rider with no signal does not lose their pass by touching the wrong thing.

## Bag 9: The Rider's Phone in Airplane Mode

Carry straight on from Bag 8. The Family iPhone is in Airplane Mode with the pass showing.

1. Driver iPhone: scan the pass.
2. Look at both screens. Then go straight to Bag 10.

**Check:** The Driver's screen turned green with Sam Sample. The Family's screen still showed the code and still said it won't turn until it is back online.

**What This Proves:** A rider with no signal can still be checked in, and their screen tells them why it does not turn.

## Bag 10: Scan It Again

Carry straight on from Bag 9. The Family iPhone still shows the used pass, because it has not heard.

1. Driver iPhone: tap **Scan Next Rider** and scan the same pass again.
2. Family iPhone: turn Airplane Mode off from Control Center. Go back to the pass and wait up to a minute.
3. Finish Sam's ride.

**Check:** The Driver's screen said "Already Checked In" and Sam Sample. It was not green and not red. Once online, the Family's screen said "You're Checked In", with no code.

**What This Proves:** A pass scanned twice says so and checks nobody in twice.

## Bag 11: The Driver's Phone Offline

1. Make a quick ride for **Sam Sample**. Tap **On My Way** for Sam and open Sam's pass.
2. Driver iPhone: turn on Airplane Mode from Control Center, and make sure Wi-Fi goes off too.
3. Open **Pass**, then **Scan Riders**. It is there even though the riders cannot load. While the phone is offline, do not pull down to refresh and do not leave the app: **Scan Riders** shows offline only while the app still holds the ride list. Tap **Start Scanning** and scan the pass.
4. Read the screen. Then turn Airplane Mode off and wait a few seconds.
5. Tap **Try Again** if it is there, or **Start Scanning** if the screen started over. Scan the pass once more.
6. Finish Sam's ride.

**Check:** Step 3 said "Check-In Not Confirmed", "You're Offline" and "This rider may not be checked in yet. Try again before you leave." It was not green or red and named nobody. Step 5 turned green.

**What This Proves:** When the driver's phone cannot reach the server, the app never says a rider is in.

## Bag 12: A Second Driver Scans It

The Family plays another driver here, with a ride of their own.

1. Family window: open **Driver**. Set **Organization** to the first community and choose **I Am Willing To Drive Here**.
2. Driver iPhone: open **Rides**, tap **Ask for a Ride** and choose the Driver's own name under **Who Is It For?**. Choose **Another Trip**, then tap **Ask for a Ride**.
3. Family iPhone: open **Rides**, then **Drive**, and offer a ride on the lowest request called **Ride** that says **Another Trip**. Driver iPhone: open **Rides**, tap **My Rides**, tap the card under **Ride Requests** that has the Driver's own name, and tap **Accept**. Call this **the Family's ride**. The Family drives it and the Driver rides.
4. Make a quick ride for **Sam Sample**, with the Driver driving as usual. Tap **On My Way** for Sam.
5. Family window: open **Rides**, or reload it. Under **Confirmed Rides**, find the row that says **driver en route** and has a **Show Ride Pass** link. Jordan's says **confirmed**. Choose **Show Ride Pass**, and check the page says **Sam Sample** in large letters. The pass is now on your PC screen.
6. Family iPhone: open **Pass**, **Scan Riders**, **Start Scanning**. Allow the camera if iOS asks. Scan the pass on the PC screen.
7. Leave Sam's ride and the Family's ride open for Bag 13. Leave Sam's pass on your PC screen too.

**Check:** The Family iPhone turned red and said "Stop" and "This rider isn't on your ride. Please don't leave with them." There was no name on it. The pass on your PC stayed as it was.

**What This Proves:** Only the ride's own driver can check a rider in, and a wrong driver learns nothing about who it was.

## Bag 13: A Pass for Another Ride

1. Driver window: open **Rides**. Under **Confirmed Rides**, find the row that says **with** and the Family's name. Of the open rides in this window, it is the only one with a **Show Ride Pass** link, because the Driver drives the others. Choose it, and check the page has the Driver's own name in large letters. This is the Driver's own pass, for a ride that somebody else drives.
2. Driver iPhone: scan the pass on the PC screen.
3. Driver iPhone: tap **Scan Next Rider**. Now scan Sam's pass, in the Family window.
4. Finish Sam's ride. On the Family iPhone, open **Rides**, then **Drive**, and tap the only ride there. Check **Riding:** has the Driver's name, then cancel it.
5. Family window: open **Driver** and choose **Pause Driving Here**.

**Check:** Step 2 was red, with "Stop", the same words as Bag 12 and no name. Step 3 was green with Sam Sample.

**What This Proves:** A pass works only for the ride it belongs to, and a red screen does not stop the next scan.

## Bag 14: Too Soon

**Before On My Way**

1. Make a quick ride for **Sam Sample**. Do not tap **On My Way**. Open Sam's pass.
2. Driver iPhone: scan it. Read the words. Then finish Sam's ride.

**More Than 6 Hours Early**

3. Make a quick ride for **Sam Sample** again. This time tap **Add a Pickup Time** and choose tomorrow at the time it is now.
4. Tap **On My Way** for Sam, a day early. This ride has a pickup time, so its card is below Jordan's and shows tomorrow's date. Open Sam's pass and read it.
5. Driver iPhone: open **Pass** and look for Sam under **Your Riders**. Then scan the pass.
6. Finish Sam's ride. It is the one with tomorrow's date.

**Check:** Step 2 was red and said "Tap On My Way for this ride first, then scan again." In step 4 the pass said when it turns on, such as "Your Pass Turns On at Tue, Jan 5, 9:00 AM." It was 6 hours before the pickup time you chose. In step 5 Sam was not listed, and the scan was red and said "This pass is for a different day or time." Neither red screen had a name.

**What This Proves:** A pass turns on for its own ride only, and both phones say why it is too soon.

## Bag 15: The Day After

Steps 1 and 2 take a minute. Do them now, then carry on with the next bags and come back.

1. Make a quick ride for **Casey Sample**. Tap **Add a Pickup Time** and choose about 15 minutes from now. Write the time down.
2. Tap **On My Way** for Casey. The card is below Jordan's and shows the pickup time. Do not scan Casey's pass, and do not finish Casey's ride. Until tomorrow, Jordan's and Casey's rides are both open.
3. The next day, more than 12 hours after that pickup time, open Casey's pass.
4. Driver iPhone: scan Casey's pass. **Scan Riders** is there because of the spare ride.
5. Finish Casey's ride, the one with yesterday's pickup time. If Bags 16 and 25 are done too, or you marked them **Not Tested**, finish the spare ride, **Riding: Jordan Sample**. If not, leave it until Bags 15, 16 and 25 are all done.

**Check:** The scan was red and said "This pass is for a different day or time.", with no name.

**What This Proves:** A pass nobody used stops working by itself.

## Bag 16: A Code That Is Not a Pass

1. Find a QR code that has nothing to do with BandWagon, such as one on a cereal box or a poster. Do not use a payment, Wi-Fi or sign-in code.
2. Driver iPhone: scan it.
3. Look at the top left of the screen, and at Safari's tabs.
4. If Bags 15 and 25 are done too, or you marked them **Not Tested**, finish the spare ride, **Riding: Jordan Sample**. If not, leave it until Bags 15, 16 and 25 are all done.

**Check:** The screen was red and said "Stop" and "This isn't a BandWagon pass we recognize." No web page opened, and the app did not show what the code said.

**What This Proves:** The scanner does nothing with a stranger's code but send it to be refused.

## Bag 17: Check Off

1. Make a quick ride for **Sam Sample** and tap **On My Way** for Sam. Do not open the pass.
2. Driver iPhone: open **Pass**. Tap **Check Off** under Sam Sample.
3. Read the question in Sam's row, then tap **Not Now**. Check the row is back as it was.
4. Tap **Check Off** again, then **Yes, Check Off**. That button wakes up after a moment.
5. Tap **Back to Your Riders**. Then finish Sam's ride.

**Check:** The question was in Sam's row, not in a box over the screen. It said "Check Off Sam Sample?" and "Use this only when there is no pass to scan and this rider is with you." After step 4 the screen was green, and **Your Riders** said "Checked In" with no **Check Off** button.

**What This Proves:** A rider with no phone gets checked in, and only after you say yes.

## Bag 18: A Rider Who Needs a Pass

1. Make a quick ride for **Riley Sample**. Riley needs a verified pickup. Tap **On My Way** for Riley.
2. Driver iPhone: open **Pass** and read what is under Riley Sample.
3. Family window: open **Household**. Under Riley Sample, choose **Open Badge**, then **Make Badge**. Leave it on the screen.
4. Driver iPhone: scan the badge on your PC screen. Read the words.
5. Tap **Scan Next Rider**. Open Riley's pass on the Family iPhone and scan that.
6. On both phones, open Riley's ride under **Rides** and check **Riding: Riley Sample**. Write down in the results whether **Verify Pickup** is still offered there, now that the pass was scanned.
7. Family window: on Riley's badge page, choose **Turn Off** and confirm.
8. Finish Riley's ride.

**Check:** Riley's row said "Ride Pass Needed", with **Verify Pickup** and no **Check Off**. The badge was red and said "This rider needs Verified Pickup. Scan their ride pass, or use Verify Pickup on the Rides page." The pass was green.

**What This Proves:** When a family asks for a verified pickup, a name or a badge is not enough.

## Bag 19: The Two-Sided Check

1. Make a quick ride for **Riley Sample**. Tap **On My Way** for Riley, then **I Have Arrived**.
2. Driver iPhone: open **Pass** and tap **Verify Pickup** under Riley. Read the screen, then tap **Start Pickup Check**.
3. Family iPhone: find Riley's ride under **My Rides**. Check **Riding: Riley Sample**, then tap **Verify Pickup**.
4. Hold the phones side by side. Compare the color, the word and the picture.
5. Driver: tap **Yes, It Matches**. Read both screens.
6. Family: tap **Yes, It Matches**. Watch both screens without touching them.
7. Driver: read the words under **Pickup Verified**, then tap **Back to the Ride**.
8. You are on Riley's ride now. Check **Riding: Riley Sample** and tap **Complete Ride**.

**Check:** Both phones showed the same color, word and picture. After step 5 the Driver's said "Waiting for the Rider", and neither phone said it was verified. After step 6 both said "Pickup Verified" within a few seconds, with no red or offline line above it. The Driver's also said "This check covers one rider. Any other rider still needs their own Ride Pass or Check Off." The ride said **Picked Up**.

**What This Proves:** Two phones can verify a pickup with no pass to scan, and it takes both.

## Bag 20: Verify Pickup Only Where It Is Needed

1. Make a quick ride for **Sam Sample**, who does not need a verified pickup. Tap **On My Way** for Sam.
2. Look for **Verify Pickup** in three places, and pull down on each:
   - Driver iPhone, **Pass**, under Sam Sample. If it opens on the finished check from Bag 19, tap the back button first.
   - Driver iPhone, Sam's ride. Find it and check **Riding: Sam Sample**.
   - Family iPhone, Sam's ride under **My Rides**. Check **Riding: Sam Sample**.
3. Finish Sam's ride.

**Check:** There was no **Verify Pickup** in any of them.

**What This Proves:** The app offers the check only when the server says the ride needs one.

## Bag 21: A New Check on the Other Phone

A check lasts 10 minutes. This bag has a 10 minute wait.

1. Make a quick ride for **Riley Sample**. Tap **On My Way** for Riley, then **I Have Arrived**.
2. Open **Verify Pickup** on both phones, as in Bag 19, steps 2 and 3. Driver: tap **Start Pickup Check**. When both show it, write down the color and word.
3. Family iPhone: turn on Airplane Mode from Control Center, with Wi-Fi off too, and close Control Center. It says "You're Offline" and keeps the old color and word.
4. Leave the Driver iPhone on its screen for 10 minutes, until it says "That Pickup Check Ran Out". Then tap **Start Again**. If the new color and word happen to be the same as the old ones, wait and start again once more.
5. Family iPhone: tap **Yes, It Matches** under the old color and word. Read both screens.
6. Turn Airplane Mode off from Control Center, go back to BandWagon and wait a few seconds.
7. Compare the phones. Now confirm on both.
8. Finish Riley's ride.

**Check:** After step 5 the Family's screen said "You're Offline" and not "Waiting for the Driver", and the Driver's phone did not change. After step 6 the Family's screen showed the new color, word and picture, the same as the Driver's, and the old ones were gone. Nothing said offline anymore. Only step 7 ended in "Pickup Verified".

If you tapped just as the network came back, you may have seen "This Pickup Check Has Changed. Look at the new color, word and icon, then confirm again." That is right too.

**What This Proves:** Nobody can confirm a color and word that the other phone no longer shows.

## Bag 22: A Carpool Where One Rider Needs a Pass

1. Make a quick ride for **Riley Sample**, but in step 4 the Driver sets **Seats to Offer** to **1**.
2. Family iPhone: pull down on **Rides** and scroll to **Carpools With Room or a Waitlist**. On the carpool that says **This Carpool Is Full**, choose **Sam Sample** and tap **Join the Waitlist**.
3. Driver iPhone: find Riley's ride and check **Riding: Riley Sample**. Under **Seats in Your Car for Riders**, tap **+** once, then **Save Seats**.
4. Family iPhone: wait a minute, pull down and tap **Take the Seat**.
5. Tap **On My Way** for Riley, then **I Have Arrived**. This is the ride both of them are on. On the Driver iPhone, **Riding:** names Riley only.
6. Driver iPhone: open **Pass** and read both riders.
7. Do the two-sided check for Riley, as in Bag 19, steps 2 to 6.
8. Driver iPhone: tap the back button until you see **Your Riders**. Read both riders. The ride may already say **Picked Up**.
9. Tap **Check Off** under Sam, then **Yes, Check Off** once it wakes up. Then finish Riley's ride.

**One Pass at a Time**

10. Do steps 1 to 5 again, for a new ride with both of them on it. Do not do the two-sided check this time.
11. Family iPhone: open **Pass** and tap the card that names both Riley Sample and Sam Sample. Count the square codes. Tap the button that shows the other rider's pass, and count again. Read whose name is over the code.
12. Driver iPhone: scan the pass that is open. Read the name on the green screen.
13. Family iPhone: watch the screen for ten seconds without touching it.
14. Driver iPhone: tap **Scan Next Rider** and scan the pass that is open now. Then finish Riley's ride.

**Check:** In step 6 **Verify Pickup** was beside Riley only, and **Check Off** beside Sam only. After step 7 Riley said "Checked In" and Sam still said "Not Checked In Yet". Step 9 ended with "Everyone Is In. Have a Safe Drive." In step 11 there was one code at a time, and a button such as "Show Sam Sample's Pass" for the other rider. In step 12 the green screen named the rider whose pass was open. In step 13 that rider said "You're Checked In" and the other rider's pass opened by itself. Step 14 was green with the other name.

**What This Proves:** The two-sided check covers one rider, and never makes another look checked in. A family with two riders shows one pass at a time, so the driver scans the one they mean to.

## Bag 23: A Printed Badge

1. Family window: open **Household**. Under **Sam Sample**, choose **Open Badge**, then **Make Badge**, then **Print Badge**.
2. Read the printed badge.
3. Make a quick ride for **Sam Sample** and tap **On My Way** for Sam.
4. Driver iPhone: scan the printed badge.
5. Family window: choose **Replace Badge** and confirm. Then scan the old printed badge again.
6. Choose **Turn Off** and confirm. Tear up the badge. Finish Sam's ride.

**Check:** The badge had no name, school or phone number on it. Step 4 was green with Sam Sample. Step 5 was red and said "This isn't a BandWagon pass we recognize."

**What This Proves:** A child with no phone can be scanned in from paper, and a lost badge can be turned off.

## Bag 24: The Website and the App Scan Each Other

**The Website Scans the App's Pass**

1. Make a quick ride for **Sam Sample**. Tap **On My Way** for Sam and open Sam's pass on the Family iPhone.
2. Driver iPhone: open Safari and go to `https://staging.bandwagon.club/app/rides/scan`. Sign in as the Driver if it asks.
3. Tap **Start Scanning** on the page, allow the camera for Safari, and scan the pass.
4. Look at the Family iPhone. Then finish Sam's ride.

**The App Scans the Website's Pass**

5. Make another quick ride for **Sam Sample** and tap **On My Way** for Sam.
6. Family window: open **Rides**, or reload it. Under **Confirmed Rides**, find the row that says **driver en route** and shows no time. Casey's ride from Bag 15 shows a time, and Jordan's says **confirmed**. Choose **Show Ride Pass**, and check the page says **Sam Sample** in large letters.
7. Driver iPhone: go back to the BandWagon app and scan the pass on the PC screen.
8. Look at your PC. Then finish Sam's ride.

**Check:** In step 3 the page said "Checked In", and the Family iPhone turned green. In step 7 the app turned green, and the page on your PC said "You're Checked In".

**What This Proves:** It does not matter which side uses the app and which uses the website.

## Bag 25: Add a Pass to Apple Wallet

1. Make a quick ride for **Sam Sample**. Tap **Add a Pickup Time** and choose about an hour from now.
2. Open Sam's pass. Tap **Add to Apple Wallet**.
3. Safari opens, and iOS shows the pass. Read every word on it, then tap **Add**.
4. Open the **Wallet** app and tap the pass. Tap the three dots and read the details too.
5. Tap **On My Way** for Sam. This ride has a pickup time, so its card is below any with no time. Casey's from Bag 15 may show a time too, so check **Riding:**.
6. Driver iPhone: scan the pass from the Wallet app.
7. Tap **Scan Next Rider** and scan it again. Then finish Sam's ride, and scan it a third time. **Scan Riders** is there because of the spare ride.
8. If Bags 15 and 16 are done too, finish the spare ride, **Riding: Jordan Sample**. If not, leave it until Bags 15, 16 and 25 are all done.

If you mark this bag **Not Tested**, still do step 8.

If the button says "Something went wrong. Try again." while Platform Health says **Settings are in place.**, the staging server's public site address does not match the address the app uses. Write that in the results.

If iOS says the pass cannot be added, set `WALLET_SIGNATURE_DIGEST` to `sha1` in Coolify, deploy staging and start this bag again. Write down which one worked.

**Check:** The pass said BandWagon, "Show This to Your Driver" and the pickup time. It had no name, community, event, place, driver or car on it. Step 6 was green with Sam Sample, on the Driver's phone only. The second scan said "Already Checked In". The third was red and said "This ride is already finished or cancelled."

**What This Proves:** A real iPhone accepts a pass the server signed itself, and it is the same pass as the one in the app.

## Bag 26: The Wallet Pass on the Lock Screen

1. Make a quick ride for **Sam Sample** with a pickup time about 30 minutes from now. Open Sam's pass and add it to Wallet, as in Bag 25.
2. Lock the Family iPhone. Wake the screen, but do not unlock it.
3. Look for the pass on the Lock Screen. iOS decides when to suggest one, so it may not be there. Look again every few minutes until the pickup time, and write down whether it ever came by itself.
4. Either way, double-click the side button on the Lock Screen and look for the pass there.
5. Finish Sam's ride. Its card shows the pickup time. In Wallet, remove both test passes: open each one, tap the three dots, then **Remove Pass**.

**Check:** Wherever the pass showed on the locked iPhone, there was no name, community, event or place on it.

**What This Proves:** Someone who picks up the phone cannot read who the pass is for.

If the pass never showed on a locked iPhone at all, mark this bag **Not Tested**.

## Bag 27: The Camera Turned Off in Settings

1. Make a quick ride for **Sam Sample** and tap **On My Way** for Sam.
2. Driver iPhone: open **Settings**, **Privacy & Security**, **Camera**, and turn off **BandWagon**. iOS may close BandWagon when you do. That is normal.
3. Open BandWagon, then **Pass**, then **Scan Riders**. If you see **Start Scanning**, tap it.
4. Read the screen. Go back, and use **Check Off** for Sam.
5. Tap **Scan Riders** again, then **Open Settings**. Turn **Camera** on.
6. Go back to BandWagon, open **Scan Riders** and tap **Start Scanning**.
7. Finish Sam's ride.

**Check:** The screen said "The Camera Is Turned Off for BandWagon", with **Open Settings**. **Check Off** still worked. After step 6 the camera came on.

**What This Proves:** A driver with the camera off is told what to do, and is not stuck.

## Bag 28: The App Switcher, the Lock and Another Community

1. Make a quick ride for **Sam Sample**. Tap **On My Way** for Sam and open Sam's pass.
2. Family iPhone: swipe up from the bottom, stop halfway and hold, so the app switcher shows. Look hard at the BandWagon card. Then open BandWagon again.
3. Open **Account** and turn on **Face ID Lock**. Open Sam's pass and do step 2 again.
4. With the pass showing, go to the Home Screen and wait more than one minute. Open BandWagon. Look at the screen before Face ID finishes, then unlock.
5. Open **Home**, tap the community name and choose the second community. Open **Pass** and look at everything on it. Then switch back to the first and open Sam's pass.
6. Driver iPhone: scan the pass. While the green screen shows Sam's name, open the app switcher and look at the card.
7. Finish Sam's ride. Make another quick ride for **Sam Sample** and tap **On My Way** for Sam. Driver iPhone: open **Pass** and tap **Check Off** under Sam Sample. With the question "Check Off Sam Sample?" showing, swipe up from the bottom, stop halfway and hold. Look at the card. Then open BandWagon again and read Sam's row.
8. Family iPhone: open **Account** and turn **Face ID Lock** off. Finish Sam's ride.

**Check:** In steps 2, 3, 6 and 7 the card showed only the name BandWagon. You could not read or scan a pass on it, and no student's name was readable anywhere in the app switcher. After step 7 the question was gone and Sam still said "Not Checked In Yet". In step 4 the lock showed first with nothing behind it. In step 5 there was no pass and no ride from the first community. The pass was there again each time you came back to it.

**What This Proves:** The app switcher and the lock never show a pass, and one community's pass never shows in another.

## Bag 29: VoiceOver

VoiceOver is under **Settings**, **Accessibility**, **VoiceOver**. To tap with it on, touch once to select, then double-tap.

1. Make a quick ride for **Sam Sample** and one for **Riley Sample**. Tap **On My Way** and **I Have Arrived** for Riley, whose card is on top. Then tap **On My Way** for Sam, whose card is under it.
2. Turn VoiceOver on, on both iPhones.
3. Family iPhone: open **Pass** and swipe through it. Open Sam's pass and swipe through that.
4. Driver iPhone: open **Pass** and swipe through **Your Riders**. Open **Scan Riders**, double-tap **Start Scanning** and scan Sam's pass. Listen to both phones before you touch either.
5. Do the two-sided check for Riley, as in Bag 19. Listen for the color and word on both phones, and for what each one says at the end.
6. Turn VoiceOver off on both, and finish Sam's ride and Riley's ride.

**Check:** The code was spoken as "Ride Pass for Sam Sample". The buttons under each rider were spoken with that rider's name, such as "Verify Pickup for Riley Sample". In step 4 the Driver's phone said "Checked In", the name and that everyone is in, and the Family's said "Sam Sample. You're Checked In", both by themselves. In step 5 both phones spoke the color and word by themselves, and then "Pickup Verified".

**What This Proves:** Someone who cannot see the screen can show a pass, scan one and verify a pickup.

## Bag 30: The Largest Text and Dark Mode

1. Make a quick ride for **Sam Sample** and one for **Riley Sample**. Tap **On My Way** and **I Have Arrived** for Riley, whose card is on top. Then tap **On My Way** for Sam, whose card is under it.
2. On both iPhones, open **Settings**, **Accessibility**, **Display & Text Size**, **Larger Text**. Turn on **Larger Accessibility Sizes** and drag the slider all the way right.
3. Family iPhone: open Sam's pass and scroll through it.
4. Driver iPhone: scroll through **Your Riders**. Scan the code from Bag 16 for a red screen, then Sam's pass for a green one.
5. Start the two-sided check for Riley, look at the color and word on both phones, and confirm on both.
6. Switch both iPhones to Dark (**Settings**, **Display & Brightness**), and look at a pass, **Your Riders** and **Scan Riders** once more.
7. Set the text size, the appearance and **Auto-Lock** back on both. Finish Sam's ride and Riley's ride.

**Check:** Everything scrolled, nothing was cut off or on top of something else, and every word was easy to read in both. The whole code fit on the screen, and it scanned. Your notes list any word that broke across two lines in the middle of the word, and on which screen.

**What This Proves:** Ride Pass works for someone who needs big text.

## Bag 31: Record the Results

Fill this in as you go.

| Bag | Pass, Fail or Not Tested | Notes |
| --- | --- | --- |
| 1. Turn Wallet Passes On | | |
| 2. Build and Install | | Any email from Apple: |
| 3. Test Accounts | | |
| 4. First Start Scanning | | |
| 5. Show a Pass | | |
| 6. Scan It | | |
| 7. Two Riders Waiting | | |
| 8. Interruption, No Signal | | |
| 9. Rider in Airplane Mode | | |
| 10. Scan It Again | | |
| 11. Driver Offline | | |
| 12. Second Driver | | |
| 13. Another Ride | | |
| 14. Too Soon | | |
| 15. The Day After | | |
| 16. Not a Pass | | |
| 17. Check Off | | |
| 18. Needs a Pass | | **Verify Pickup** still there after the scan, yes or no: |
| 19. Two-Sided Check | | |
| 20. Only Where Needed | | |
| 21. New Check, Other Phone | | |
| 22. Carpool | | |
| 23. Printed Badge | | |
| 24. Website and App | | |
| 25. Apple Wallet | | `sha1` needed, yes or no: |
| 26. Wallet on the Lock Screen | | Suggested by itself, yes or no: |
| 27. Camera Off | | |
| 28. Switcher and Lock | | |
| 29. VoiceOver | | |
| 30. Largest Text | | Words that broke: |

Write down anything that did not match, even in a bag that passed. Then paste into the Claude chat:

1. The table.
2. The version and build number from **Account**, **About**.
3. Both iPhone models and iOS versions.
4. For each failure: the bag, the step, what you saw and what you expected. A screenshot helps, but not one with a pass or a badge in it.

Leave the key, the certificates, your Team ID, passes, badges, codes and real email addresses out of the chat and out of screenshots. Do not screenshot the Coolify variables or Apple's certificate pages.

**Check:** Claude has the table and the build number.

**What This Proves:** Nothing new about the code. It ties every result to one build, two iPhones and their iOS versions.

## How to Turn Wallet Passes Off Again

1. In Coolify, open BandWagon staging, then **Environment Variables**.
2. Set `WALLET_MODE` to `off`, or remove it.
3. Deploy staging.

**Add to Apple Wallet** is gone the next time a pass is opened. Passes on the screen, scanning, **Check Off** and the two-sided check work as before. A pass already in Wallet still scans for its own ride, because it is the same code as the pass in the app.

## If Something Goes Sideways

**There Is No Scan Riders Button**

- It shows only while the Driver has a ride to check riders in for, in the community on the screen. Check the community, then pull down on **Pass**.
- The spare ride from Bag 3 keeps it there. If that ride is finished, make another quick ride for Jordan Sample.

**The Wrong Ride Moved or Was Cancelled**

- Make a new quick ride for that student and start the bag again. Read **Riding:** before you tap.
- Lost track? On the Driver iPhone, open each card under **You're Driving** and finish every ride but Jordan's, and Casey's if Bag 15 is under way.

**"This Community Does Not Use Ride Passes"**

- Ride Passes are switched off for the first community. There is no switch for it on the website, so tell Claude.

**The Camera Is On but Nothing Happens**

- Turn up the brightness on the phone or PC that shows the pass, and move the camera a little farther away.
- "The Camera Stopped. Tap Start Scanning to Try Again.": do that. If it happens twice, write it down.

**A Good Pass Turns Red**

- Read the words. "Tap On My Way for this ride first, then scan again." means the ride has not started.
- "This rider isn't on your ride. Please don't leave with them.": check the right person is signed in on the Driver iPhone.

**"Check-In Not Confirmed"**

- This is not a refusal, so it is not red or green. Read the line under it.
- "You're Offline" or "BandWagon Isn't Answering Right Now": wait for a signal, then tap **Try Again**.
- "You're going a little fast. Wait a moment and try again.": the server takes 60 scans a minute. Wait a minute.

**The Pass Disappeared**

- A quick look at Control Center or another app brings the same pass back, even with no signal.
- Going back to the list, opening another tab, or a lock drops it, and it has to load again. With no connection it cannot load, and the screen says **You're Offline** with **Try Again**.

**There Is No Verify Pickup Button**

- It shows only while the ride is **On the Way** or **Arrived**, and only when the ride's first rider needs a verified pickup. Check **Require Verified Pickup** in **Household**.
- If you ticked it after the ride was already on its way, tap the ride's next step.

**No Seat Is Offered in Bag 22**

- Check the Driver has not tapped **On My Way** on that ride yet. Wait another minute and pull down.

**There Is No Add to Apple Wallet Button**

- Check the **Wallet Passes** line in Platform Health. It must say **Settings are in place.**
- The button goes once the rider is checked in or the ride is over.

**Safari Opens an Empty Page Instead of a Pass**

- Each link works once, for a minute. Go back to BandWagon and tap **Add to Apple Wallet** again.
- "You've made a lot of Wallet passes. Try again later.": the server makes 20 links an hour. Wait for the next hour.

**Platform Health Shows a Problem**

It names the setting and never shows its value. Fix that one in Coolify and deploy again.

- No **Wallet Passes** line at all: `WALLET_MODE` is not set.
- A certificate or key is not in PEM form: paste the whole file again as a multiline value, as in [Before Wallet Passes Are Turned On](../API-V1.md#before-wallet-passes-are-turned-on).
- `REDIS_URL` is not set: a Wallet link needs it. Tell Claude.
- A certificate expires soon or has expired: follow **Each Year** in that same section.

**The Build Fails**

- Copy the build link from expo.dev into the Claude chat.

Built by Harrison Ward Technology
