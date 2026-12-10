import type { Metadata } from 'next'
import './styles.css'

export const metadata: Metadata = {
  title: 'PeerMock · Peer Mock Interviews',
  description: 'A peer mock interview community for software engineering candidates.',
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>
}
