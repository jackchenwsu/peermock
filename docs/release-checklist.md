# Check a release locally

For maintainers. Two demo members publish, book and cancel sessions on your own machine, then you check feedback and the admin page. Repeat it for each release candidate. It does not cover joining, which has its own [browser check](../CONTRIBUTING.md#check-joining-in-a-browser).

Work from a copy so the boxes here stay empty. Use only fictional data.

**If you find a problem that involves private details or access, follow [SECURITY.md](../SECURITY.md).** Do not put it in a public issue or in Discussions. Report other bugs as [issues](https://github.com/jackchenwsu/peermock/issues/new/choose).

## Set up

- [ ] Check out the release candidate and [start the local community](../CONTRIBUTING.md#start-a-local-community).
- [ ] Open two separate browser profiles. Two windows of the same profile share one sign-in. Two different browsers also work.
- [ ] Sign in as `alex@example.test` in one and `sam@example.test` in the other. Read the codes in Mailpit. Both open **Find a session**.

Pages do not update themselves. Reload a page before you check what the other member changed.

If the two open demo sessions are missing, they have [expired](#if-the-demo-sessions-have-expired). You can still do every step below.

## Publish

- [ ] **Alex:** select **Publish a session**. Publish a Behavioral session that starts in about three minutes, with the meeting link `https://meet.example.test/soon`. **My sessions** opens with "Session published."
- [ ] **Alex:** publish a Coding session three days from now, with the topic `Release check 1` and the meeting link `https://meet.example.test/release`. Use a new number each time you repeat the checklist, so you can tell its cards from older ones.
- [ ] **Alex:** both sessions are under **Upcoming**, soonest first, so the Behavioral session is before the Coding session. The Coding session says **Waiting for a partner** and has a **Remove session** button. The Behavioral session shows the same until it starts.
- [ ] **Sam:** the Coding session is in **Find a session** with Alex's name and the topic. The meeting link is not shown.

If you see "You already have a session or booking at this time.", choose a start time at least an hour away from that member's other sessions. If the Behavioral session from an earlier run started less than an hour ago, use it instead of publishing another. It says **In progress** and has no **Remove session** button.

## Book and view the details

- [ ] **Sam:** select **Book this session** on the `Release check 1` session. The session details open with "Session booked."
- [ ] **Sam:** the details show Alex's company and job title, the topic, **Open meeting** and **Download calendar invite**. There is no **Interview feedback** section yet. Keep this page open in a tab.
- [ ] **Alex:** in **My sessions**, select **Session details**. The page shows the same session with Sam's company and job title. Keep it open too.
- [ ] **Both:** **Open meeting** points to `https://meet.example.test/release`. The page itself cannot load, because the address is reserved for examples.

## Cancel as the guest

- [ ] **Both:** before the cancellation, **My sessions** matches the first row of the table below.
- [ ] **Sam:** select **Cancel booking**. The dialog asks "Cancel your booking?" and names Alex, the interview type and the time, and says the session will also close. Select **Keep booking**. Nothing changes.
- [ ] **Sam:** select **Cancel booking** again and confirm with **Cancel booking**. The page says "Canceled."
- [ ] **Both:** after the cancellation, **My sessions** matches the second row.
- [ ] **Both:** reload the session details you kept open. They now say "Session canceled", with no details of the session and a button that opens **Find a session**. Only Alex's page says the session is closed and that Alex can publish a new one with a new meeting link.

| The `Release check 1` session | Alex (host) | Sam (guest) |
| --- | --- | --- |
| Booked | **Upcoming**, `Partner · Sam`, with **Session details** and **Remove session** | **Upcoming**, `Partner · Alex`, with **Session details** and **Cancel booking** |
| Canceled | **Past and canceled**, **Canceled**, no buttons. A note says the session is closed and that Alex can publish a new one with a new meeting link | **Past and canceled**, **Canceled**, no buttons. The session is not in **Find a session** |

## Remove as the host

- [ ] **Alex:** publish another Coding session at the same time as `Release check 1`, with the topic `Release check 1 again` and the meeting link `https://meet.example.test/again`. The page says "Session published."
- [ ] **Alex:** select **Remove session** on it. The dialog asks "Remove this session?" and says members will no longer be able to book it. Leave it open.
- [ ] **Sam:** book `Release check 1 again`.
- [ ] **Alex:** confirm with **Remove session**. The page says "This session changed since you opened the page. Check the details and confirm again." The session is still there, with `Partner · Sam`.
- [ ] **Alex:** select **Remove session** again. The dialog now says Sam's booking will also be canceled. Select **Keep session**. Nothing changes.
- [ ] **Alex:** select **Remove session** and confirm. The page says "Canceled."
- [ ] **Both:** **My sessions** matches the last row of the table for this session too.

The dialogs say PeerMock will email both members. The local setup does not send these emails, so none arrive in Mailpit.

## Check the groups in My sessions

- [ ] **Alex:** once the Behavioral session has started, reload. It says **In progress**, has no **Remove session** button and is still under **Upcoming**. If it started 60 minutes ago or more, look under **Past and canceled** instead, where it says **Session ended**.
- [ ] **Alex:** **Past and canceled** lists the latest start time first, so the canceled `Release check 1` session is above the past `Teamwork` session.

## Remove as an admin

- [ ] **Sam:** publish a Coding session four days from now. **Alex:** book it.
- [ ] Sign out in one profile, or open a third, and sign in as `admin@example.test`. Open **Admin**.
- [ ] Under **Upcoming sessions**, find `Coding · Sam` at that time and select **Remove session**. The dialog names Sam, the interview type and the time, and says any booking will also be canceled. Select **Keep session**. Nothing changes.
- [ ] Select **Remove session** and confirm. The page says "Canceled." and the session is gone from the list.
- [ ] **Alex and Sam:** the session is **Canceled** under **Past and canceled**. If you signed a member out for this check, sign back in first.

Do not remove the demo sessions. Setup does not bring them back.

## Leave feedback for a past session

Use the demo session with the topic `Teamwork`. It has already ended, and both members can open it from **Past and canceled** in **My sessions**. Answers from an earlier run stay in the form, so write a new note each time.

- [ ] **Sam:** select **Session details**. Under **Interview feedback**, choose **Completed**, enter a fictional note such as `Clear examples 1`, and select **Save feedback**. The page says "Feedback saved."
- [ ] **Alex:** open the same session. Sam's note is under **Feedback from your partner**.
- [ ] **Alex:** choose **Completed**, enter a different note and save. The page says "Both partners marked this session complete".
- [ ] **Sam:** reload. Alex's note is there, and Sam's own answers are still in the form.

## Suspend a member and restore access

Suspending cancels all of Sam's upcoming sessions and bookings, including the demo session `URL shortener`. Setup does not bring them back, so do this last if you still need them. The steps use three sign-ins. Open a third browser profile for `admin@example.test`, or switch accounts in one profile.

- [ ] **Sam:** publish a session a few days from now.
- [ ] **Alex:** open the past `Teamwork` session and report it with a fictional reason.
- [ ] **Admin:** under **Open reports**, select **Suspend reported account** on that report. The dialog names Sam and says that upcoming sessions and bookings will be canceled. Select **Keep account active**. Nothing changes.
- [ ] **Admin:** select **Suspend reported account** again and confirm with **Suspend account**. The page says "Account suspended.", the report says that Sam's account is suspended, and Sam is under **Suspended members** with a company and job title.
- [ ] **Sam:** reload. The page says "Account suspended".
- [ ] **Admin:** select **Restore access**. The page says "Access restored." and Sam is no longer under **Suspended members**.
- [ ] **Sam:** reload. The member pages are back, and the session you published is still **Canceled** under **Past and canceled**.
- [ ] **Admin:** open **Admin** in a second tab. In the first tab, suspend Sam from the same report and restore access again. In the second tab, suspend Sam without reloading. The page says "That page was out of date, so nothing was changed. Check what this page shows now before you try again." and Sam is not under **Suspended members**.
- [ ] **Admin:** select **Mark as resolved** on the report.

## Check the Send feedback link

This link in the page footer is for public comments about PeerMock. It is not the private feedback above.

- [ ] The footer of **My sessions**, the session details, **Admin** and the signed-out home page has **Send feedback**, with a note that it is public on GitHub.
- [ ] **Send feedback** opens [Discussions](https://github.com/jackchenwsu/peermock/discussions) in a new tab. Close it without posting.
- [ ] A page that does not exist, such as `/no-such-page`, has no **Send feedback** link. This is intended for the built-in "not found" and error pages.

## Finish

- [ ] Note the commit, the browsers and versions you used, and any step you skipped or could not check.
- [ ] Stop Next.js with Ctrl+C and run `npm run stop:local`. Your local data stays for next time.

## If the demo sessions have expired

Setup creates `Trees` one day ahead and `URL shortener` two days ahead. Once they start, nobody can book them and they leave **Find a session**. Running setup again does not renew them.

- To book a session, publish a new one, as in [Publish](#publish).
- To check feedback, keep using `Teamwork`. It is always in the past, so it does not expire.
