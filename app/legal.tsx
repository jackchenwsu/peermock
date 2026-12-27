export function LastUpdated() {
  return <p>Last updated: December 27, 2026</p>
}

export function Contact({ about }: {about: string}) {
  return <>
    <h2>Contact</h2>
    <p>For {about}, <a href="https://github.com/jackchenwsu/peermock/security/advisories/new">send a private report on GitHub</a>. You need a GitHub account. If you don’t have one, these pages offer no other way to contact us.</p>
    <p>GitHub’s form is written for security problems. To ask a question, write it under the summary and details. If the form asks for something that doesn’t apply, such as a proof of concept, say so there.</p>
    <p>Please don’t put personal information in public GitHub issues or in “Send feedback”, which opens public GitHub Discussions.</p>
  </>
}
