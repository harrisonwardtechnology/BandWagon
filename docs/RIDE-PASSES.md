# Ride Passes

The rider shows a pass. The driver scans it. Both screens turn green.

| Ride Pass | Driver Scan | Checked In |
| --- | --- | --- |
| ![Ride pass with a QR code](assets/screenshots/ride-pass-phone-light.png) | ![Driver's rider list](assets/screenshots/ride-scan-phone-light.png) | ![Rider checked in](assets/screenshots/ride-pass-in-phone-light.png) |

## For Riders and Parents

1. Open **Rides**.
2. Tap **Show Ride Pass**.
3. Hold the QR code up to your driver.
4. Wait for **You're Checked In**.
5. Get in.

Each rider in a carpool has their own pass. A parent can open the pass for their child on the parent's phone.

## For Drivers

1. Tap **On My Way** when you leave.
2. At pickup, tap **Scan Riders**.
3. Tap **Start Scanning**.
4. Point the camera at the rider's pass.
5. Green means they're in. Red means stop.
6. Tap **Scan Next Rider** for the next one.

The normal phone camera works too. No pass to scan? Tap **Check Off** next to the name.

## For Kids Without a Phone

1. Open **Household**.
2. Find your child. Tap **Open Badge**.
3. Tap **Make Badge**.
4. Tap **Print Badge**.
5. Clip it inside a backpack.

The badge has no name, school or phone number on it. Lost it? Tap **Replace Badge**. The old one stops working right away.

## Rules

| Rule | Why |
| --- | --- |
| Only the ride's assigned driver can check a rider in | Someone else scanning gets a red Stop screen that shows no names |
| The driver can't open a rider's pass | Holding the pass is what proves the rider is there. A driver who is the child's own guardian is the exception |
| A pass works once, for one ride | A screenshot is useless after check-in |
| A pass works from 6 hours before pickup to 12 hours after, once the driver is on the way | Without a pickup time, the event's times are used. A ride with no times at all is limited only by its status |
| Badges and **Check Off** don't count when Verified Pickup is required | A badge can be photographed. A name can be tapped by mistake |
| The ride moves to Picked Up when every rider is in | Carpool riders check in one at a time. The driver can still tap **Picked Up** |
| Passes follow the organization's pickup verification setting | **Off** hides them, unless a guardian requires verified pickup |

The older two-sided check (color, word and icon) still works. It's the backup when a child has no phone and the family requires Verified Pickup. The iPhone app can run it too (`docs/API-V1.md`).

As before, the Verified Pickup requirement is enforced for the ride's primary rider. Other carpool riders with the setting can only be checked in by pass, but the driver's **Picked Up** button isn't blocked by them.

## Privacy and Security

- Codes are 256-bit and random looking. No name, address or ride detail is inside.
- The database stores only a hash of each code.
- The code sits after the `#` in the link. Browsers don't send that part to servers, so it stays out of logs and analytics.
- Camera frames are read on the phone. Nothing is uploaded.
- Only `/app/rides/scan` may use the camera. Every other page still blocks it.
- Family alerts say "Your rider is checked in with their driver." No names, since alerts show on locked screens.
- Check-ins and refused scans are saved in `ride_status_events`. Badge changes are saved in `audit_events`.
- Support View can't open or use passes or badges.
- Location is never read.

## How It's Built

| Piece | Where |
| --- | --- |
| Rules, no database | `apps/web/src/lib/ride-pass-policy.ts` |
| Database work and permissions | `apps/web/src/lib/ride-passes.ts` |
| API | `/api/ride-pass`, `/api/rider-badge`, and [four routes for the iPhone app](API-V1.md#ride-passes) |
| Screens | `/app/rides/pass`, `/app/rides/scan`, `/app/household/badge` |
| Tables | `ride_passes`, `rider_badges` (migration `063_ride_passes.sql`) |
| Tests | `tests/ride-pass-policy.test.ts`, `e2e/ride-pass.spec.ts`, and for the iPhone app's routes `tests/api-v1-ride-pass.test.ts`, `e2e/api-v1-ride-pass.spec.ts` |

Changing `AUTH_SECRET` redraws open passes with a new code. Printed badges keep working, but the page can't reprint one until it's replaced.

## Approaches Considered

- **Rider shows, driver scans (picked).** One scan by the signed-in driver proves they're together. Works on any phone.
- **Keep driver shows, rider scans.** Needs a phone in every rider's hand. The old check also covers only one rider per ride.
- **Phone-to-phone NFC.** Needs a native app, a certified payment company and Apple's approval.

## What's Next

**Apple Wallet.** The server can put the same code in a Wallet pass, through [a route for the iPhone app](API-V1.md#a-pass-in-apple-wallet). It's off until a Pass Type ID certificate from the Apple Developer account is set, and the app has no button for it yet.

NFC car tags were considered and dropped (December 2026). QR covers every phone.
