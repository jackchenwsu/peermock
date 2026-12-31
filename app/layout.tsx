import type { Metadata } from 'next'
import './styles.css'

export const metadata: Metadata = {
  title: 'PeerMock · Peer Mock Interviews',
  description: 'A peer mock interview community for software engineering candidates.',
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>
    {/* Hides a signed-in page the browser keeps for Back or Forward. MemberGuard shows it again. Here because a page can be left before its other scripts load. */}
    <script dangerouslySetInnerHTML={{ __html: "addEventListener('pagehide',()=>{document.documentElement.dataset.left=''})" }} />
    {children}
  </body></html>
}
