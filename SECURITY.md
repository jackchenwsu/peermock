# Reporting a security or privacy issue

Please report concerns about the latest `main` branch or the official PeerMock service privately. Use [GitHub private vulnerability reporting](https://github.com/jackchenwsu/peermock/security/advisories/new) if available. Otherwise, contact the maintainer directly through the community channel where you received your invitation. Ask for a private conversation before sharing details.

Do not post sensitive details in a public issue, PR, screenshot or log. Include the affected page, the expected and observed behavior, and steps to reproduce using synthetic accounts on a local installation. Omit credentials, real invite codes, member identities, LinkedIn profiles, private feedback and meeting URLs.

## Access boundaries to preserve

- Only the applicant and reviewing admins should see the applicant's LinkedIn link. Admins review work history manually.
- Booking requires an approved, active account. A confirmed partner can see the reviewed company and job title. Meeting links and private feedback belong to the booking participants. Canceling a booking must revoke access to its details. The session closes with its booking and cannot be booked again.
- Contributors and CI use isolated data. Keep production credentials out of local demos, PR builds and logs. Review changes to authentication, database grants, migrations, email delivery and workflows before release.
