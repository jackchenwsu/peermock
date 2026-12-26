# Add a PeerMock session to your calendar

You can download a calendar file for any session you have booked, or that someone has booked with you.

**The file is a copy made when you download it. It does not update itself.** If a session is canceled, the event stays in your calendar until you delete it. PeerMock always has the current status.

## Download the file

1. Sign in to PeerMock and open **My sessions**.
2. Find the booked session and select **Session details**.
3. Select **Download calendar invite**. Your browser saves a file called `peermock.ics`.

Both partners can download it. The button appears only once a session is booked, and only the two partners can open the session details.

## What you get

| In the event | What to expect |
| --- | --- |
| Title | `PeerMock - Coding`, `PeerMock - System Design` or `PeerMock - Behavioral` |
| Time | The session's start time, shown in your calendar's time zone |
| Length | Always 60 minutes |
| Link | The session details page on PeerMock |

The file does not include the meeting link, your partner's name, the practice topic or a reminder. Set your own reminder if you want one.

### Time zones

The file stores one exact moment, and your calendar converts it to local time. PeerMock does the same, using your browser's time zone.

For example, a session at 10:00 AM on January 5 in Los Angeles appears as 3:00 AM on January 6 in Tokyo. It is the same session. If your calendar and PeerMock show different times, compare the time zone settings of your calendar and your device.

## Import it

### Thunderbird

Tested with Thunderbird 162.0 on macOS 26.6.

1. Open the calendar. If your calendar in the list shows **Enable**, select it first.
2. In the menu bar, choose **Events and Tasks > Import…**.
3. Select **Continue** and choose `peermock.ics`.
4. Check the event, then select **Continue**.
5. Choose a calendar and select **Continue**.
6. Select **Start Import**. When you see "Complete.", select **Finish**.

Use **Import…**, not **File > Open > Calendar File…**. The second option adds the file as a separate calendar.

### Other calendar apps

We have not tested other apps. Look for "import" in your app's help. After importing, check the title, start time and length against PeerMock.

## Join the session

The calendar event does not contain the meeting link. To join:

1. Sign in to PeerMock.
2. Open the link in the calendar event, or go to **My sessions** and select **Session details**.
3. Select **Open meeting**.

If you open the link while signed out, PeerMock asks you to sign in. After that, open the link again or use **My sessions**. If the link leads to a "Session canceled" or "This page could not be found" page while you are signed in, see [Refresh an event](#refresh-an-event).

## If the session is canceled

Canceling on PeerMock does not change your calendar, and deleting the calendar event does not cancel the session. Do both.

After a cancellation:

- **My sessions** shows the booking as **Canceled** under **Past and canceled**. If your partner cancels a session you published, it returns to **Upcoming** as **Waiting for a partner**, because someone else can book it. If they do, that is a new booking and your old event does not match it. See [Refresh an event](#refresh-an-event).
- The link in your calendar event leads to a "Session canceled" page.
- You can no longer download the calendar file for that booking.

Delete the event yourself. In Thunderbird 162.0:

1. Find the event in the calendar.
2. Right-click it and select **Delete Event**.
3. Confirm when Thunderbird asks "Do you really want to delete this event?".

## Refresh an event

There is no automatic refresh. **My sessions** shows your current sessions, but the same time there does not always mean the same booking.

To check, sign in to PeerMock and open the link in your calendar event. If the session details open, it is the same booking. If you see "Session canceled", that booking was canceled, even if the session has been booked again since. Look in **My sessions** for a newer one. If you see "This page could not be found", check that you signed in with the account that made or received the booking.

- **The same booking is still there:** the time is still right. A session's time cannot be changed after it is published.
- **The booking is canceled:** delete the event.
- **A new booking replaced it:** you booked the session again, or someone else booked a session you published. This is a new booking, even at the same time. Delete the old event first, then download and import the new file.
- **You deleted the event by mistake:** download the file again and import it.

You do not need to import the same booking twice. In Thunderbird 162.0, a second import showed an error and left the first event as it was. Other apps may behave differently, so delete the old event before you import again.
