# BandWagon for iPhone: Phase 3 Test Run

Nineteen bags. Open one bag at a time, finish its steps in order, then do the check before you open the next one. The last line of each bag says what it proves about rides in the app that could not be proven without a real iPhone and a new build.

This run uses the staging server and made-up data. Nothing here touches bandwagon.club. If a check does not match what you see, write it down for Bag 19 and keep going.

Menu names on Expo, Apple and Coolify move around. If a name here does not match what you see, pick the closest one.

## What You Need

- Your Windows PC
- Your iPhone, with Face ID and a passcode set up. A second iPhone is helpful and not required.
- Your [Phase 2 Test Run](PHASE-2-TEST-RUN.md) setup: the two test addresses, the two test communities and access to Coolify
- The Google Maps app, installed partway through Bag 7
- About two sittings. Bags 1 to 10 are one, the rest are the other.
- The Phase 3 app and server code merged and running on staging

## Who Is Who

| Name in This Guide | Signs In With | Does |
| --- | --- | --- |
| **The Family** | Your first test address | Asks for rides. Manages both test communities. |
| **The Driver** | Your second test address | Offers and drives. A member of the first community only. |

- **With two iPhones,** sign the Family in on one and the Driver on the other.
- **With one iPhone,** the iPhone plays the side the bag names, and your PC plays the other side on `https://staging.bandwagon.club`. Where a bag needs the other side in the app, open **Account**, tap **Sign Out**, and sign in as that person.
- **On your PC,** keep two browser windows open: a normal one signed in as the Family, and an InPrivate one signed in as the Driver.

## Make a Quick Ride

Several bags need a fresh ride. When a bag says **make a quick ride**:

1. As the Family, open **Rides**, then tap **Ask for a Ride**.
2. Under **Who Is It For?**, choose **Sam Sample**. Under **Event**, choose **Another Trip**.
3. Under **Pickup Address**, type the address of a public place near you, such as a library. Then tap **Ask for a Ride**.
4. As the Driver, open **Rides**, then **Drive**. Tap **Offer a Ride** on that request (if two look the same, the new one is lower in the list), then **Offer a Ride** again at the bottom of the form.
5. As the Family, pull down on **Rides**, open the request and tap **Accept**.

## Bag 1: Get Staging Ready

1. In Coolify, open BandWagon staging and deploy the Phase 3 code. This phase of the app adds no database migrations.
2. Leave the sign-in settings from Bag 1 of the Phase 2 Test Run as they are: `APP_ATTEST_MODE`, `APPLE_TEAM_ID` and `IOS_BUNDLE_ID`.
3. Check that `SANDBOX_ALLOWED_EMAILS` still holds your two test addresses, separated by a comma. Staging emails nobody else.
4. In Coolify, open the environment variables for BandWagon staging and check that `GOOGLE_MAPS_SERVER_API_KEY` is listed and not blank. Staging needs it to look up every address you type. Do not copy its value, and keep it out of screenshots and chats. If it is not listed or is blank, add your staging Google Maps key there and deploy staging again.
5. Open `https://staging.bandwagon.club` and check the red **STAGING** banner shows.

**Check:** The deploy finished with no error, and both test addresses can sign in on the website.

**What This Proves:** Staging runs the server code the new screens ask.

## Bag 2: Check Package Versions on Your PC

This phase added the date and time picker, so check the versions again.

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

**What This Proves:** The picker is the version this Expo release expects.

## Bag 3: Build and Install the New App

Your old TestFlight build will not do. This phase added a native part, the date and time picker (`@react-native-community/datetimepicker`), and a new setting that lets the app ask whether Google Maps is installed (`LSApplicationQueriesSchemes`). Only a new build has them.

1. On GitHub, open the BandWagon repo, then **Actions**, then **Mobile Build**.
2. Tap **Run Workflow**. Leave the branch on `main`, set the profile to **staging**, and tap **Run Workflow** again.
3. Open the run and check it did not say **iPhone build skipped**.
4. On expo.dev, wait for the build to show **Finished**.
5. In App Store Connect, open BandWagon, then **TestFlight**, and wait for the build to finish processing.
6. On your iPhone, open **TestFlight** and tap **Update** beside BandWagon. Write down the build number. Do the same on the second iPhone if you use one.

**Check:** The build number is higher than the one from your Phase 2 run. In the app, **Account**, **About** says "Server: staging.bandwagon.club".

**What This Proves:** The new native part and setting build into an app that starts.

## Bag 4: Set Up the Test Families

All on your PC, in the Family's window unless a step says otherwise. Skip any student who is already there.

1. Open **Household**. Under **Add A Student**, type `Sam Sample` under **Student Name** and choose **Add Student**.
2. Do the same for `Riley Sample`, `Casey Sample` and `Jordan Sample`.
3. For each of the four, tick **Guardian Consent** and untick **Approve Every Ride Request**.
4. For **Riley Sample** only, tick **Require Verified Pickup**.
5. Under **Memberships**, beside the first community, choose **Add** for each of the four students.
6. In the first community's admin pages, open **Events**. Under **Create Manual Event**, make `Test Concert` for two weeks from today, with a start time and a location name. Leave **Enable Ride Coordination** ticked and choose **Create Event**.
7. Open `https://staging.bandwagon.club/admin/driver-requirements` and set **Organization** to the first community. Check that **Minimum Driver Age** is `18`, that **District-Approved Volunteer** is not **Required To Drive**, that **Driver License** and **Insurance** are not **Required**, and that **Require Organization Manual Driver Approval** is not ticked. Change any that differ and choose **Save Requirements**. Otherwise Bag 5's driver cannot become ready.
8. In the Driver's window, open **Driver**. Set **Organization** to the first community. If you see **Pause Driving Here**, choose it, so the next bag starts with a driver who is not set up.
9. Now check that staging can look up an address. In the Family's window, open **Rides**. Under **Need a Ride?**, set **Organization** to the first community, **Rider** to **Jordan Sample**, **Event** to **Other / No Event** and **Direction** to **From Event**. Under **Pickup Address**, type the address of a public place near you, then choose **Request Ride**. Leave the request there. No later bag uses it.

**Check:** Household lists four students, each with **Guardian Consent Active**, and **Test Concert** is on the Events page. After step 9 the page said **Done.** and Jordan's request is under **Your Ride Requests**. If the website shows any other message, stop here and see **If Something Goes Sideways**. The website words a failure its own way, so it will not match the app's words quoted there.

**What This Proves:** Staging can look up an address, and every later bag has someone to ride.

## Bag 5: A Driver Who Is Not Set Up

1. On the iPhone, sign in as the Driver. Open **Rides**, then tap **Drive**.
2. Look for **Finish Your Driver Setup**. There should be no list of requests.
3. Tap **Open Driver Setup**. The button only shows for a link to the same server the app talks to, which here is staging. It opens the website's driver page in Safari. Sign in there if it asks. The website sign-in is separate from the app's.
4. On that page, set **Organization** to the first community and choose **I Am Willing To Drive Here**.
5. Go back to BandWagon and pull down on **Rides**.

**Check:** The card showed, its button opened **Driver Profile** on `staging.bandwagon.club`, and after step 5 the card was replaced by **You're Driving** and **Open Requests**.

**What This Proves:** The app opens the website's driver page from a real iPhone and picks up the change when you come back.

If the card is still there after step 5, see **If Something Goes Sideways**.

## Bag 6: Ask and Offer, App to App

1. As the Family, open **Rides**. Under **Upcoming Events**, tap **Test Concert**.
2. Under **Who Is It For?**, choose **Sam Sample**. Leave **Direction** on **To the Event**.
3. Tap **Add a Pickup Time**. Choose a time about an hour before the concert.
4. Under **Pickup Address**, type the address of a public place near you, such as a library. Do not use your home or any family's address. Under **Drop-Off Address**, type a second public place.
5. Type `Side door` under **Pickup Note**, then tap **Ask for a Ride**.
6. As the Driver, open **Rides**, **Drive**, and pull down. Find the **Test Concert** request under **Open Requests**.
7. Tap **Offer a Ride**. Set **Seats to Offer** to **2**, then tap **Offer a Ride** at the bottom.
8. Look at the request again. It should say **You Offered 2 Seats**.
9. As the Family, pull down on **Rides**, open the request and tap **Accept**.
10. Pull down on both phones, or refresh the website.

**Check:** The Driver saw a general pickup area at most, never the address or the child's name before the offer was accepted. After step 9 the ride shows under **Rides** for the Family and under **You're Driving** for the Driver, at the time you picked.

**What This Proves:** A ride goes from asking to confirmed between two real people, and the picked time arrives as picked.

## Bag 7: The Exact Address and the Maps

Do this as the Driver, on the ride from Bag 6. If Google Maps is already on the iPhone, delete it first.

1. Open **Rides**, **Drive**, and tap the ride.
2. Tap **Show Pickup Address** once.
3. Tap **Open in Apple Maps**. Look at where it lands, then go back to BandWagon.
4. Look at the ride screen again.
5. Install **Google Maps** from the App Store and open it once. Go back to BandWagon.
6. Tap **Show Pickup Address**, then **Open in Google Maps**. Go back.
7. Tap **Show Drop-Off Address**. Then tap the back button at the top left, and open the ride again.
8. Tap **Show Pickup Address**. Go to the Home Screen, then straight back to BandWagon.
9. Tap **Show Pickup Address**. With the address showing, tap **Home** at the bottom, then tap **Rides**.

**Check:** One tap showed the address. Before step 5 there was no **Open in Google Maps** button, and after it there was. Both maps opened the place you typed. After going back to BandWagon from a map, after leaving the screen in step 7, after the Home Screen in step 8, and after changing tabs in step 9, the address was gone and its button was back.

**What This Proves:** iOS answers whether Google Maps is installed, both links open the right place, and the address is dropped when you stop looking.

## Bag 8: The App Switcher and the Lock, With an Address Showing

Still as the Driver, on the same ride screen.

1. Open **Account** and check **Face ID Lock** is off. Go back to the ride.
2. Tap **Show Pickup Address**. Swipe up and hold to open the app switcher, and look at the BandWagon card. Then open BandWagon again.
3. Open **Account** and turn on **Face ID Lock**. Go back to the ride.
4. Tap **Show Pickup Address**, open the app switcher and look at the card again. Open BandWagon again.
5. Tap **Show Pickup Address**. Go to the Home Screen and wait more than one minute.
6. Open BandWagon, and unlock.
7. Now see what happens to a question left on screen. Tap **Cancel Ride** and leave the question up. Open the app switcher, look at the BandWagon card and write down whether you can read the question. Open BandWagon again.
8. With the question still up (tap **Cancel Ride** again if it has gone), go to the Home Screen and wait more than one minute. Open BandWagon and, before you unlock, write down whether the question shows over the lock. Unlock. If the question is still there, tap **Keep the Ride**.
9. Turn **Face ID Lock** off.

**Check:** In steps 2 and 4 the card showed only the name BandWagon, with no address, and the address was gone when you came back. After step 6 the lock showed first, with nothing behind it, and after unlocking the address was gone and **Show Pickup Address** was back. Your notes say what you saw in steps 7 and 8. There is no pass or fail for those two, and Bag 18 does the same with a question that names someone.

**What This Proves:** The app switcher never pictures an address, with the lock on or off, and the lock leaves none behind. Your notes settle whether iOS hides a question too.

## Bag 9: Seats

As the Driver, on the same ride, before anyone taps **On My Way**.

1. Under **Seats in Your Car for Riders**, read the number. Read **Seats Still Open**.
2. Tap **+** once, then **Save Seats**.
3. In the Driver's window on your PC, open **Rides** and find **Seats In Car** on this ride.

**Check:** The number started at **2**, the total you offered, with **Seats Still Open: 1**. After saving, the app showed **3** and **Seats Still Open: 2**, and the website showed **3**.

**What This Proves:** The app starts from the ride's real total, and the change reaches the server.

## Bag 10: Ride Day, App to App

The Driver uses the ride from Bag 6. The Family keeps the same ride open, under **Rides**.

After each step the Driver's buttons are dimmed for about one second, so a second tap cannot press the next step by mistake. Wait for them to brighten.

1. Driver: tap **On My Way** twice, quickly. Watch the button that takes its place.
2. Family: pull down on the ride screen.
3. Driver: tap **I Have Arrived**. Family: pull down.
4. Driver: tap **Picked Up**. Family: pull down.
5. Driver: tap **Complete Ride**. Family: pull down.
6. Driver: stay on the ride screen, then go back to **Rides** and, under **My Rides**, open the finished ride.

**Check:** Two taps made one step: the ride said **On the Way**, not **Arrived**. **I Have Arrived** was dimmed at first and could be tapped about a second later. After each pull the Family saw, in turn, **Your Driver Is on the Way**, **Your Driver Has Arrived**, **Picked Up and on the Way** and **This Ride Is Complete**. Once the ride was complete the Driver had no **Show Pickup Address** or **Show Drop-Off Address** button, on either visit.

**What This Proves:** Ride day works on two real phones, a double tap sends one step and never the next one, and the driver's address access ends with the ride.

## Bag 11: The Same Ride, App to Web

The Family stays in the app. The Driver uses only the website, in the InPrivate window.

1. Family: tap **Ask for a Ride**. Choose **Sam Sample** and **Test Concert**, set **Direction** to **Home From the Event**, and tap **Ask for a Ride**.
2. Driver (website): open **Driver**. Under **Rides Needing Help**, choose **Offer Ride** on the **Test Concert** request.
3. Family: pull down, open the request and tap **Accept**.
4. Driver (website): open **Rides**. Under **Confirmed Rides**, choose **On My Way**, then **I Have Arrived**, then **Picked Up**, then **Complete Ride**. After each one, pull down on the Family's ride screen.
5. Make a quick ride, with the Driver offering on the website: under **Rides Needing Help**, choose **Offer Ride** on the **Ride request** whose second line starts with **other**. Jordan's request from Bag 4 is also called **Ride request**, but its second line starts with **from event**. Leave that one.
6. Family: open that ride, type `Plans changed` under **Reason for Cancelling (Optional)**, tap **Cancel Ride**, then **Cancel Ride** in the question.
7. Driver (website): refresh **Rides**.

**Check:** Each website step reached the iPhone after a pull, in the same plain words as Bag 10. The cancelled ride left the Family's list, and the website showed it cancelled.

**What This Proves:** The app and the website are working on the same ride.

## Bag 12: A Pickup That Must Be Checked First

1. Make a quick ride, but choose **Riley Sample** in step 2.
2. Driver (app): open the ride and read everything above the first button before you tap anything. Then tap **On My Way**, **I Have Arrived** and **Picked Up**, waiting about a second after each for the next button to brighten.
3. Read the words, then tap **Open Your Rides on the Website**. It opens in Safari. Sign in as the Driver if it asks.
4. On that ride, choose **Verify Pickup**.
5. On your PC, in the Family's window, open **Rides**, and choose **Verify Pickup** on the same ride.
6. Check both screens show the same color, word and picture, then choose **Yes - Confirm** on both. Do this within 10 minutes of step 4.
7. Go back to BandWagon on the Driver's iPhone.

**Check:** When the ride opened it already said "This Pickup Is Checked on the Website". After **Picked Up**, step 2 showed "This Pickup Needs to Be Checked First" and "Confirm the Pickup on the Website for Now". The website said **Pickup Verified**. Back in the app, within a few seconds and without pulling down, all of those words and the website button were gone and the ride said **Picked Up**. Tap **Complete Ride** to finish it.

**What This Proves:** The app tells the driver ahead of time, sends them to the website step and notices it was done when the driver comes back.

## Bag 13: A Lost Connection on Ride Day

Turn Airplane Mode on and off from Control Center, and make sure Wi-Fi goes off with it.

1. Make a quick ride. Driver (app): open it.
2. Turn Airplane Mode on. Tap **On My Way**.
3. Turn Airplane Mode off and wait a few seconds. Tap **On My Way** again.
4. Refresh the website's **Rides** page for the Driver.
5. Once **I Have Arrived** is no longer dimmed, tap it, and straight away turn Airplane Mode on. Wait ten seconds, turn it off, and if the button is still there, tap it again.
6. On the website's **Rides** page for the Family, count the requests under **Your Ride Requests**. Each has its own code on the right.
7. Family (app): tap **Ask for a Ride** and fill it in for **Sam Sample** and **Another Trip**, with no addresses. Tap **Ask for a Ride**, and straight away open Control Center and turn Airplane Mode on.
8. Go back to BandWagon and look:
   - **The form is still there.** The answer was lost, which is what this bag needs. Wait for **You're Offline**, which can take 30 seconds. Do not change anything on the form.
   - **The form has closed.** The answer beat you to it, and the request was made. Turn Airplane Mode off, wait for **Rides** to load, and do steps 6 and 7 again. Try three times at most.
9. Turn Airplane Mode off and wait a few seconds. Tap **Ask for a Ride** once more on the same form.
10. Refresh the website's **Rides** page for the Family and count again.

**Check:** Step 2 said **You're Offline** and the ride did not move. After step 4 the website showed the ride on the way, once. Step 5 ended with the ride arrived and no error that stayed. In step 10 there was exactly one more request than in your last count, not two. If the form closed all three times, write "answer never lost" in your notes and leave this part unmarked.

**What This Proves:** The app recovers when an answer is lost, and trying the same button again does not do it twice. You cannot tell from the iPhone whether the first tap reached the server before the connection dropped. One new request on the website is right either way.

## Bag 14: Switch Community in the Middle of a Ride

The Family uses the ride from Bag 13 as the watcher, because it has both communities.

1. Family: open the ride from Bag 13, so its screen is showing.
2. Open **Home**, tap the community name and choose the second community.
3. Open **Rides**. Look at everything on it.
4. Driver: tap **Picked Up**.
5. Family: switch back to the first community, open **Rides** and open the ride.

**Check:** With the second community chosen, nothing from the first showed: a ride screen left open said **This Ride Isn't Here Anymore**, and the lists were the second community's own. Back on the first, the ride said **Picked Up**.

**What This Proves:** One community's rides never show under another.

## Bag 15: VoiceOver Through Ride Day

1. Make a quick ride.
2. On the Driver's iPhone, open **Settings**, **Accessibility**, **VoiceOver**, and turn it on. To tap with VoiceOver on, touch once to select, then double-tap.
3. Open the ride and swipe right through the whole screen.
4. Double-tap **Show Pickup Address**. Listen to where VoiceOver goes, then swipe on.
5. Now hear a failure. Turn Airplane Mode on from Control Center and close it. With VoiceOver on, touch the clock at the top of the screen, then swipe up with three fingers to open Control Center. Asking Siri to turn it on works too. Do not use the Settings app, because leaving BandWagon makes it load the ride again. Double-tap **On My Way** and listen. Then turn Airplane Mode off the same way and wait a few seconds.
6. Double-tap **On My Way** again, and listen before you touch anything else. Do the same with **I Have Arrived**, **Picked Up** and **Complete Ride**, swiping through the screen after each.
7. Make one more quick ride with VoiceOver on, on the same iPhone if you have only one. On the ride screen, double-tap **Cancel Ride** and listen to the question, then choose **Keep the Ride**.
8. Turn VoiceOver off.

**Check:** Every button and card was spoken with words that make sense, and the buttons for seats were spoken as **One Fewer Seat** and **One More Seat**. After step 4 VoiceOver moved to **Pickup Address** and did not read the address until you swiped to it. In step 5 VoiceOver said "You're Offline" without you swiping to it. In step 6 it said "On the Way", "Arrived", "Picked Up" and "Completed" by itself, one after each step, with no name or address. Nothing you needed was skipped.

**What This Proves:** A driver who cannot see the screen can run a ride, and hears whether each step worked.

## Bag 16: A Full Carpool and a Seat Opening

1. In the Family's window, open the first community's **Waitlists** admin page at `https://staging.bandwagon.club/admin/waitlists`. Under **Settings**, set **Minutes To Accept An Open Seat** to `5`, leave **Allow Waitlists On Full Carpools** ticked, and choose **Save Waitlist Settings**.
2. As the Family, ask for a ride for **Sam Sample** to **Test Concert**, direction **To the Event**, without a pickup time.
3. As the Driver, offer **1** seat on it. As the Family, pull down, open the request and tap **Accept**.
4. As the Family, pull down on **Rides** and scroll to **Carpools With Room or a Waitlist**.
5. On the **Test Concert** carpool, choose **Jordan Sample** and tap **Join the Waitlist**. Other carpools may be listed from earlier bags. Leave them.
6. Look at **Your Places in Line** at the top. As the Driver, open that ride, pull down and look under **Waiting for a Seat**.
7. Free a seat: in the Driver's window, open **Rides**, set **Seats In Car** on that ride to `2`, and choose **Save Seats**.
8. Family: wait a minute, then pull down.
9. Tap **Take the Seat**.
10. Now let an offer end. As the Family, join the waitlist for the same carpool with **Casey Sample**. As the Driver, set **Seats In Car** to `3` on the website.
11. Family: pull down until **A Seat Opened Up** shows. Then leave it alone for six minutes.
12. Switch to **Home** and back to **Rides**, then pull down.

**Check:** The carpool said **This Carpool Is Full** and **Your Family Already Rides in This Carpool**. Jordan showed **Number 1 of 1 in Line**, and under **Waiting for a Seat** the Driver saw **Jordan Sample**, **1 Seat** and **Number 1 in Line**. After step 8 the card said **A Seat Opened Up**, with the time the offer ends. After step 9 Jordan had the seat. In step 12 Casey's offer had no **Take the Seat** button. It said **This Offer Has Ended**, or already **The Offer Ran Out of Time**, and after the pull it said **The Offer Ran Out of Time**.

**What This Proves:** Waiting, being offered, taking and missing a seat all work against the real server's clock.

## Bag 17: Pickers, Large Text, Dark Mode and Events

**The Pickers**

1. As the Family, open **Ask for a Ride**, choose **Test Concert** and tap **Add a Pickup Time**.
2. Pick another day and another time. Read the line above the picker.
3. Open **Settings**, **Accessibility**, **Display & Text Size**, **Larger Text**. Turn on **Larger Accessibility Sizes** and drag the slider all the way right. Go back and scroll through the whole form and picker.
4. Turn on VoiceOver and swipe through the picker. Choose a day and a time. Turn VoiceOver off.
5. Set the text size back. Open **Settings**, **Display & Brightness**, choose **Dark**, and look at the form and picker again.
6. Do steps 2 to 5 on the offer form (as the Driver, **Offer a Ride**, then **Add a Pickup Time**) and on the invite form (as the Family, **Account**, **Trusted Adults**, **Invite a Trusted Adult**, then **Add When Access Ends**). Send nothing.
7. With the largest text and Dark Mode both on, open each ride screen you can reach: **My Rides**, **Drive**, a request and a ride. Then set the iPhone back.

**Check:** The pickers looked right, the line above each matched what you picked, VoiceOver could choose a day and a time, and at the largest size everything scrolled with nothing cut off or on top of something else. In Dark Mode every word and number was easy to read, including inside the pickers.

**An All-Day Event**

8. In the Family's window, create `Test All Day` under **Create Manual Event**. Pick a day about two weeks from today and call it D. In **Starts**, choose the day before D at 6:00 PM (7:00 PM in summer), and tick **All-Day Event**. In US Central time that stores it the way a connected calendar stores an all-day event, so go by the app for what day it shows.
9. As the Family, open **Rides** and find it under **Upcoming Events**.
10. Ask for a ride to it for **Sam Sample**, without a pickup time.
11. As the Family, read the request. As the Driver, read it under **Open Requests**, then offer **1** seat without a pickup time. As the Family, accept it, then pull down and read the ride and the carpool card.
12. Open **Ask for a Ride** for the same event once more, tap **Add a Pickup Time**, read the day and time, then go back without sending.

**Check:** The event, the request, the ride and the carpool all showed day D, with no time, and never the evening before. The picker started at noon on day D.

**An Event Under Way, and Two With the Same Title**

13. In the Family's window, create two events under **Create Manual Event**, both titled `Test Practice`. For the first, set **Starts** to one hour ago. For the second, set it to three days from now. Leave **All-Day Event** unticked and **Enable Ride Coordination** ticked.
14. As the Family, open **Home** and pull down. Read **Next Event**. Then open **Rides** and find both under **Upcoming Events**.
15. Tap **Ask for a Ride**. Under **Event**, read both **Test Practice** buttons.
16. Choose the one that has started, **Sam Sample**, and **Home From the Event** under **Direction**. Tap **Ask for a Ride**, then open the request and read which one it is for.

**Check:** **Next Event** was never the practice that had started. On **Rides** and in the form, each **Test Practice** showed its own day and time. The one under way came after the events still to come and said **Started**. The request went through, for the practice under way.

**What This Proves:** The iPhone's own picker works with large text, VoiceOver and Dark Mode, an all-day event keeps its own day in your time zone, and a family can ask for a ride home from something that has already begun.

## Bag 18: Trusted Adults

The Driver's account plays the trusted adult here. With one iPhone, sign out and in as each bag step names.

**Invite and Accept**

1. Family (website): open **Household** and tick **Approve Every Ride Request** for **Sam Sample**.
2. Family (app): open **Account**, **Trusted Adults**, then **Invite a Trusted Adult**.
3. Type your second test address under **Their Email Address** and `Grandma` under **Relationship (Optional)**. Turn on **Ask for Rides** and **See Ride Details**. Choose **Chosen Children**, then **Sam Sample**. Tap **Send Invitation**, then **Done**.
4. Open the email on your PC. Open its link in the Driver's window and choose **Accept Invitation**.

**Ask and Approve**

5. Trusted adult (app): open **Rides**, pull down and tap **Ask for a Ride**. Choose **Sam Sample** and **Another Trip**, then tap **Ask for a Ride**.
6. Family (app): pull down, open the request and tap **Approve**.

**Pause, Resume and Remove**

7. Family: under **Account**, **Trusted Adults**, tap **Pause**.
8. Trusted adult: pull down on **Rides**, then open **Ask for a Ride** and read who is listed. Go back.
9. Family: tap **Resume**. Trusted adult: do step 8 again.
10. Family: turn on **Face ID Lock** under **Account**. Go back to **Trusted Adults**, tap **Remove**, and leave the question up. It names the trusted adult. Open the app switcher and write down whether you can read the name on the BandWagon card. Then go to the Home Screen, wait more than one minute, open BandWagon and write down whether the question shows over the lock. Unlock, choose **Keep It** if the question is still there, and turn **Face ID Lock** off.
11. Family: tap **Remove**, then **Remove** in the question. Trusted adult: do step 8 again.

**Cancel and Stop Helping**

12. Family: invite the same address again as in step 3. Under **Waiting Invitations**, tap **Cancel Invitation**, then **Cancel Invitation** in the question.
13. Family: invite it once more, and accept from the newest email as in step 4.
14. Trusted adult (app): open **Account**, **Trusted Adults**. Under **Families You Help**, tap **Stop Helping This Family**, then confirm.

**An Address Staging Will Not Email**

15. Family: invite `nobody.sample@example.com`, with any permission and child. This address is not on `SANDBOX_ALLOWED_EMAILS`.
16. Read the screen, then tap **Cancel Invitation** there and confirm.

**Put It Back**

17. Family (website): open **Household** and untick **Approve Every Ride Request** for **Sam Sample**, so a repeated bag does not wait for approval.

**Check:** The email arrived and the link accepted. The trusted adult was asked for no seats and no drop-off address. The request said **Waiting for Approval** until step 6. After **Pause** and after **Remove**, **Sam Sample** was not offered to the trusted adult, and after **Resume** was. Your notes say what you saw in step 10, which has no pass or fail. The cancelled invitation left the list. After step 14 the family was gone from the trusted adult's list. Step 15 said **The Email Could Not Be Sent**, and after step 16 the screen said **Invitation Cancelled**.

**What This Proves:** Inviting, accepting on the website and acting from the app work end to end, and a failed email is said plainly and can be cleared.

## Bag 19: Record the Results

Fill this in as you go.

| Bag | Pass or Fail | Notes |
| --- | --- | --- |
| 1. Get Staging Ready | | |
| 2. Check Package Versions | | |
| 3. Build and Install | | |
| 4. Set Up the Test Families | | |
| 5. Driver Not Set Up | | |
| 6. Ask and Offer, App to App | | |
| 7. Exact Address and Maps | | |
| 8. App Switcher and Lock | | Steps 7 and 8: |
| 9. Seats | | |
| 10. Ride Day, App to App | | |
| 11. App to Web | | |
| 12. Checked Pickup | | |
| 13. Lost Connection | | |
| 14. Switch Community | | |
| 15. VoiceOver | | |
| 16. Full Carpool | | |
| 17. Pickers and Events | | |
| 18. Trusted Adults | | Step 10: |

Then paste into the Claude chat:

1. The table.
2. The version and build number from **Account**, **About**.
3. Your iPhone model and iOS version.
4. For each failure: the bag, the step, what you saw and what you expected. A screenshot helps.

Leave codes, invitation links, your Team ID and real email addresses out of the chat and out of screenshots.

**Check:** Claude has the table and the build number.

**What This Proves:** Nothing new about the code. It ties every result to one build, one iPhone and one iOS version.

## If Something Goes Sideways

- **No code or invitation email arrives.** Check the address is in `SANDBOX_ALLOWED_EMAILS`, redeploy staging and check your junk folder.
- **Finish Your Driver Setup stays in Bag 5.** The community asks for more than the driver has. Check the settings in Bag 4 step 7, and that the Driver's account is an adult's. Then pull down on **Rides**.
- **A list looks old.** Pull down on the screen.
- **Asking for a ride with an address fails.** The app says "Something went wrong. Try again." In Bag 4 step 9 you are on the website, which shows its own message at the bottom right in place of **Done.** and not those words. Either way, check `GOOGLE_MAPS_SERVER_API_KEY` as in Bag 1 step 4. If it was not listed or was blank, add it and deploy staging again. If it is listed and staging has been deployed since it was added, the key itself may be wrong or not allowed to look up addresses. Stop and tell Claude.
- **Test Concert or Test All Day has passed.** For about a day it moves to the end of **Upcoming Events** and says **Started**. Then it leaves the list. Make a new one with the same settings (Bag 4 step 6, or Bag 17 step 8), then repeat the bag that set up the ride you need, such as Bag 6.
- **A student is not under Who Is It For?** Check **Guardian Consent** is ticked and the student was added to the first community.
- **"Too Many Tries" or "You've Sent a Lot of Invitations."** The server limits how often an address can be shown (30 an hour) and invitations sent (10 an hour). Wait, then carry on.
- **No seat is offered in Bag 16.** Check **Test Concert** is still more than an hour away, and the Driver has not tapped **On My Way** on that ride.
- **The build fails.** Copy the build link from expo.dev into the Claude chat.

Built by Harrison Ward Technology
