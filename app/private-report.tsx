export function PrivateReport({ about }: {about: string}) {
  return <>
    For {about}, <a href="https://github.com/jackchenwsu/peermock/security/advisories/new" target="_blank" rel="noreferrer">send a private report on GitHub</a>.
    {' '}You need a GitHub account. The form is written for security problems, but you can ask a question there. Please don’t put personal information in public GitHub issues.
  </>
}
